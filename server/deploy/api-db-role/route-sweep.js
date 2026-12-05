// Usage: node route-sweep.js <manifest.js> <baseUrl> <samples.json> > out.tsv
// Calls every GET route in the legacy inventory once (sequentially) and prints status codes.
const { MANIFEST } = require(process.argv[2]);
const base = process.argv[3];
const samples = require(process.argv[4]);
const subst = { ':height': samples.height, ':heightOrHash': samples.height, ':hashOrHeight': samples.height,
  ':hash': samples.hash, ':txid': samples.txid, ':address': samples.address, ':id': '1', ':name': 'role-check',
  ':root': samples.root || 'x', ':pubkey': 'x' };
(async () => {
  const seen = new Set();
  for (const e of MANIFEST.filter(e => e.method === 'GET' && e.legacyPath)) {
    const path = e.legacyPath.replace(/:[a-zA-Z]+/g, p => encodeURIComponent(subst[p] ?? 'x'));
    if (seen.has(path)) continue; seen.add(path);
    const t = Date.now(); let status;
    try {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 20000);
      const r = await fetch(base + path, { signal: ctl.signal, headers: { 'user-agent': 'zecblock-role-check' } });
      await r.arrayBuffer(); clearTimeout(timer); status = r.status;
    } catch (err) { status = 'ERR:' + (err.name || err.message); }
    console.log(`${status}\t${Date.now() - t}\t${path}`);
  }
})();
