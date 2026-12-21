const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');
const fs = require('node:fs');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/zcash-tx-parser.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: exportsObject, require: id => { assert.equal(id, './config'); return { isTestnet: false }; }, Uint8Array, BigInt });
const { parseZcashTransaction } = exportsObject;
const fixtures = require('./fixtures/browser-transactions.json');
for (const fixture of fixtures) test(`browser decodes historical ${fixture.key} at ${fixture.height}`, () => {
  const decoded = parseZcashTransaction(fixture.hex);
  for (const [key, value] of Object.entries(fixture.expected)) assert.equal(decoded[key], value, key);
});
test('NU7 branch ID preserves v5/v6 structural decoding; historical v4 remains readable', () => {
  // Synthetic branch-byte mutations are structural checks, not valid signed
  // NU7 activation transactions. Replace/supplement with real fixtures later.
  for (const fixture of fixtures.filter(f => f.expected.version >= 5)) {
    const decoded = parseZcashTransaction(fixture.hex.slice(0, 16) + 'd90a1977' + fixture.hex.slice(24));
    assert.equal(decoded.consensusBranchName, 'NU7');
    for (const [key, value] of Object.entries(fixture.expected)) assert.equal(decoded[key], value, key);
  }
  assert.equal(parseZcashTransaction(fixtures[0].hex).version, 4);
});
test('truncated, odd-length, and trailing modern transaction data are rejected', () => {
  for (const fixture of fixtures.filter(f => f.expected.version >= 5)) {
    assert.throws(() => parseZcashTransaction(fixture.hex.slice(0, -2)));
    assert.throws(() => parseZcashTransaction(fixture.hex + '00'));
    assert.throws(() => parseZcashTransaction(fixture.hex + '0'));
  }
});
for (const fixture of require('./fixtures/nu7-staging-transactions.json')) {
  test(`browser decodes real ${fixture.key}`, () => {
    const decoded = parseZcashTransaction(fixture.hex);
    for (const [key, value] of Object.entries(fixture.expected)) assert.equal(decoded[key], value, key);
    assert.equal(decoded.vout.length, fixture.outputsZat.length);
    decoded.vout.forEach((out, i) => assert.equal(Math.round(out.value * 1e8), fixture.outputsZat[i]));
  });
}

// ZIP 248 v7 (NU8). Vectors are Zakura's copy of the zcash_primitives v7 vectors;
// their signatures and proofs do not verify, but their encodings and balances are real.
// The parser runs in a vm context, so compare its arrays/objects by value.
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));
const v7 = require('./fixtures/zip248-v7-vectors.json');
const BUNDLE_NAMES = { transparent: 'Transparent', coinbase: 'Coinbase', Sapling: 'Sapling', Orchard: 'Orchard', Ironwood: 'Ironwood', fee: 'Fee' };
const labelled = (label, map) => {
  const list = label.split(';').map(s => s.trim()).find(s => s.startsWith(map + ':')).slice(map.length + 1).trim();
  return list === 'none' ? [] : list.split(',').map(s => BUNDLE_NAMES[s.trim()]);
};
for (const vector of v7.vectors) {
  test(`browser decodes ZIP 248 v7 vector: ${vector.bundles}`, () => {
    const decoded = parseZcashTransaction(vector.hex);
    assert.equal(decoded.version, 7);
    assert.equal(decoded.consensusBranchName, 'NU8');
    assert.equal(decoded.consensusBranchId, '0x42e13092');
    assert.equal(decoded.versionGroupName, 'v7 (draft placeholder)');
    const names = decoded.v7Bundles.map(b => b.name);
    same(decoded.v7Bundles.filter(b => b.deltaZat !== undefined).map(b => b.name), labelled(vector.bundles, 'deltas'));
    same(decoded.v7Bundles.filter(b => b.effectBytes !== undefined).map(b => b.name), labelled(vector.bundles, 'effects'));
    same(decoded.v7Bundles.filter(b => b.authBytes !== undefined).map(b => b.name), labelled(vector.bundles, 'auth'));
    assert.ok(names.every(n => !n.startsWith('Unknown')));
    // Every vector's value pool deltas balance (ZIP 248 / NU8 consensus shape).
    assert.equal(decoded.v7Bundles.reduce((sum, b) => sum + BigInt(b.deltaZat ?? 0), 0n), 0n);
    // The transparent delta equals inputs' prevout values minus outputs, so outputs
    // are bounded by it when there are no inputs.
    if (decoded.vin.length === 0 && decoded.vout.length > 0) {
      const outZat = decoded.vout.reduce((s, o) => s + BigInt(Math.round(o.value * 1e8)), 0n);
      assert.equal(BigInt(decoded.v7Bundles.find(b => b.name === 'Transparent').deltaZat), -outZat);
    }
    assert.throws(() => parseZcashTransaction(vector.hex.slice(0, -2)));
    assert.throws(() => parseZcashTransaction(vector.hex + '00'));
  });
}
test('v7 coinbase bundle surfaces height, subsidy, miner data and collected fees', () => {
  const cb = parseZcashTransaction(v7.vectors.find(v => v.bundles.includes('coinbase') && v.bundles.includes('Sapling')).hex);
  assert.equal(cb.v7Coinbase.height, 3000000);
  assert.equal(cb.v7Coinbase.blockSubsidyZat, '156250000');
  assert.equal(cb.vin[0].coinbase, cb.v7Coinbase.coinbaseData);
  assert.equal(cb.feesCollectedZat, '60000');
  assert.equal(cb.feeZat, undefined);
  const spend = parseZcashTransaction(v7.vectors[0].hex);
  assert.equal(spend.feeZat, '20000');
  assert.equal(spend.vin.length, 2);
  assert.equal(spend.nSpendsSapling, 2);
  assert.equal(spend.orchardActions, 2);
  assert.equal(spend.ironwoodActions, 2);
});
test('v7 lists bundle types it does not know instead of failing, and names the final group ID', () => {
  // header, group ID 0x8787a320, NU8, expiry 0; no deltas; one effecting entry of an
  // unregistered type 9 with a 2-byte payload; no authorizing data.
  const decoded = parseZcashTransaction('07000080' + '20a38787' + '9230e142' + '00000000' + '00' + '01' + '09' + '00' + '02abcd' + '00');
  assert.equal(decoded.versionGroupName, 'v7 (ZIP 248)');
  same(decoded.v7Bundles, [{ type: 9, variant: 0, name: 'Unknown type 9', effectBytes: 2 }]);
  assert.throws(() => parseZcashTransaction('07000080' + '20a38787' + '9230e142' + '00000000' + '00' + '02' + '0900' + '00' + '0300' + '00' + '00'), /increasing/);
  assert.throws(() => parseZcashTransaction('07000080' + '20a38787' + '9230e142' + '00000000' + '01' + '0500' + '0000000000000000' + '00' + '00'), /zero/);
});
test('v5/v6 transactions under the NU8 branch keep decoding', () => {
  for (const fixture of fixtures.filter(f => f.expected.version >= 5)) {
    const decoded = parseZcashTransaction(fixture.hex.slice(0, 16) + '9230e142' + fixture.hex.slice(24));
    assert.equal(decoded.consensusBranchName, 'NU8');
    for (const [key, value] of Object.entries(fixture.expected)) assert.equal(decoded[key], value, key);
  }
});

// Real NU8 transactions from Valar's pqnet (private Regtest, testnet address
// prefixes). Expected values are the node's own getrawtransaction verbose output.
const testnetExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/zcash-tx-parser.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: testnetExports, require: () => ({ isTestnet: true }), Uint8Array, BigInt });
for (const fixture of require('./fixtures/pqnet-nu8-transactions.json').transactions) {
  test(`browser decodes real pqnet NU8 transaction ${fixture.txid.slice(0, 12)} like the node`, () => {
    const e = fixture.expected;
    const d = testnetExports.parseZcashTransaction(fixture.hex);
    assert.equal(d.version, 7);
    assert.equal(d.consensusBranchName, 'NU8');
    assert.equal(d.versionGroupId, e.versionGroupId);
    assert.equal(d.expiryHeight, e.expiryHeight);
    assert.equal(d.locktime, e.locktime);
    assert.equal(d.size, e.size);
    same(d.vout.map(o => Math.round(o.value * 1e8)), e.voutZat);
    same(d.vout.map(o => o.scriptPubKey.address ?? null), e.voutAddresses);
    same((d.pqVin ?? []).map(i => ({ txid: i.txid, vout: i.vout, sequence: i.sequence, scriptSigBytes: i.scriptSig.hex.length / 2, scriptSigPrefix: i.scriptSig.hex.slice(0, 64) })), e.pqvin);
    same((d.pqVout ?? []).map(o => ({ valueZat: o.valueZat, n: o.n, format: o.format, scheme: o.scheme, commitment: o.commitment, parameterSet: o.parameterSet.toLowerCase() })), e.pqvout);
    same(d.v7Bundles.filter(b => b.deltaZat !== undefined).map(b => ({ type: b.type, variant: b.variant, zat: b.deltaZat })), e.valuePoolDeltas);
    if (e.coinbase) {
      same({ height: d.v7Coinbase.height, blockSubsidyZat: d.v7Coinbase.blockSubsidyZat, lockboxDeposits: d.v7Coinbase.lockboxDeposits, coinbaseData: d.v7Coinbase.coinbaseData }, e.coinbase);
      assert.equal(d.feesCollectedZat, e.valuePoolDeltas.find(x => x.type === 5).zat);
    } else {
      assert.equal(d.feeZat, (-BigInt(e.valuePoolDeltas.find(x => x.type === 5).zat)).toString());
    }
  });
}

test('a real mainnet v7 transaction decodes with its public post-quantum output', () => {
  const fixture = require('./fixtures/mainnet-nu8-v7-transaction.json');
  const tx = parseZcashTransaction(fixture.hex);
  assert.equal(tx.version, 7);
  assert.equal(tx.ironwoodActions, fixture.ironwoodActions);
  assert.equal(tx.pqVout.length, fixture.pqOutputs);
  assert.ok(BigInt(tx.pqVout[0].valueZat) > 0n);
});
