// Measures how many transactions the inbox scan downloads with and without decoy padding,
// using synthetic blocks (40 shielded transactions per block). Run: node scripts/decoy-cost.js
const fs = require('node:fs');
const ts = require('typescript');
function load(file) {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(name => load('lib/' + name.replace('./', '') + '.ts'), module, module.exports);
  return module.exports;
}
const { scanInbox } = load('lib/inbox-scan.ts');
const id = n => n.toString(16).padStart(64, '0');

async function run(decoys, blocks, mineEvery) {
  let stats = { requests: 0, realIds: 0, decoyIds: 0 };
  await scanInbox({
    apiUrl: '', startHeight: 1, endHeight: blocks, signal: new AbortController().signal, decoysPerTransaction: decoys,
    fetcher: async (url, init) => {
      const body = JSON.parse(init.body);
      if (url.includes('lightwalletd')) return { ok: true, json: async () => ({ blocks: Array.from({ length: body.endHeight - body.startHeight + 1 }, (_, b) => ({ height: body.startHeight + b, time: 0, vtx: Array.from({ length: 40 }, (_, i) => ({ hash: id((body.startHeight + b) * 1000 + i) })) })) }) };
      return { ok: true, json: async () => ({ transactions: body.txids.map(txid => ({ txid, hex: '00' })) }) };
    },
    scanner: {
      filterCompactBlocks: async bs => bs.filter(b => Number(b.height) % mineEvery === 0).map(b => ({ txid: b.vtx[0].hash, height: Number(b.height), timestamp: 0 })),
      decryptMemos: async txs => txs.map(tx => ({ txid: tx.txid, outputs: [] })),
    },
    onProgress: () => {}, onMessages: () => {}, onFetchStats: s => { stats = s; },
  });
  return stats;
}

(async () => {
  console.log('| Your transactions | Decoys per tx | Requests | Transactions downloaded | Server\'s chance of picking yours |');
  console.log('|---|---|---|---|---|');
  for (const [blocks, mineEvery] of [[100, 100], [100, 10], [1000, 10]]) {
    for (const decoys of [0, 9, 19]) {
      const s = await run(decoys, blocks, mineEvery);
      const odds = decoys ? `1 in ${decoys + 1}` : 'certain';
      console.log(`| ${s.realIds} | ${decoys} | ${s.requests} | ${s.realIds + s.decoyIds} | ${odds} |`);
    }
  }
})();
