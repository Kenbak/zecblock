const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeBonsaiInputScript } = require('../api/lib/bonsai-script');
const { hasBonsaiSql, bonsaiTxidsSql } = require('../api/lib/bonsai-sql');

// A signature push as pqnet produces it: PUSHDATA2, 7,812-byte signature plus
// the sighash type byte (7,813 bytes).
const signature = (fill) => `4d851e${fill.repeat(7813)}`;
const key = (byte) => `28${byte.repeat(40)}`;
const pushBody = (body) => {
  const len = body.length / 2;
  return len <= 0x4b ? `${len.toString(16).padStart(2, '0')}${body}` : `4c${len.toString(16).padStart(2, '0')}${body}`;
};

test('a single-key Bonsai spend decodes to its key, signature and sizes', () => {
  const body = `${key('ab')}ba`; // 0x28 ‖ pk[40] ‖ OP_CHECKPQSIG
  const decoded = decodeBonsaiInputScript(signature('cd') + pushBody(body));
  assert.equal(decoded.kind, 'single');
  assert.equal(decoded.threshold, 1);
  assert.deepEqual(decoded.publicKeys, ['ab'.repeat(40)]);
  assert.deepEqual(decoded.signatureBytes, [7813]);
  assert.equal(decoded.bodyBytes, 42);
  assert.equal(decoded.scriptBytes, 3 + 7813 + 1 + 42); // 7,859 bytes, as on pqnet
});

test('k-of-n multisig reads its threshold and keys; empty pushes are absent signatures', () => {
  const body = `${key('11')}ba${key('22')}bc${key('33')}bc529c`; // 2-of-3, OP_2 OP_NUMEQUAL
  const decoded = decodeBonsaiInputScript(`${signature('aa')}00${signature('bb')}${pushBody(body)}`);
  assert.equal(decoded.kind, 'multisig');
  assert.equal(decoded.threshold, 2);
  assert.equal(decoded.publicKeys.length, 3);
  assert.deepEqual(decoded.signatureBytes, [7813, 7813]);
});

test('malformed or truncated scripts decode to null, never throw', () => {
  for (const hex of [undefined, '', 'zz', 'abc', '4dffff00', '4d']) {
    assert.equal(decodeBonsaiInputScript(hex), null);
  }
  assert.equal(decodeBonsaiInputScript(pushBody('0102')).kind, 'unknown');
});

test('Bonsai SQL helpers read only Bonsai rows', () => {
  assert.match(hasBonsaiSql('t'), /bonsai_out\.txid = t\.txid AND bonsai_out\.script_type = 'pq_bonsai'/);
  assert.match(hasBonsaiSql('t'), /bonsai_in\.address LIKE 'tu%'/);
  // Both branches carry the partial-index predicate (migration 054).
  assert.equal(bonsaiTxidsSql().match(/script_type = 'pq_bonsai'/g).length, 2);
});
