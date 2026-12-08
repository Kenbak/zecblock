// The public API logs in as zecblock_api (server/deploy/api-db-role), which may
// write only the tables below. This test walks everything server/api/server.js
// can load and fails when a new write target appears, so a grant is added
// before the code ships instead of the feature failing with "permission denied".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '../..');

// Tables zecblock_api may write (keep in sync with server/deploy/api-db-role/role.sql).
const GRANTED = new Set(['tip_reports', 'fork_monitor_nodes']);

// Shared stores that also hold job-side writers. The API may import only these
// read functions from them; their write functions run in cron jobs as zcash_user.
const READ_ONLY_IMPORTS = {
  'server/lib/crosschain/shielding.js': ['readShielding'],
  'server/lib/exchange-balances.js': ['exchangeBalances'],
  'server/lib/exchange-flow-store.js': ['dailyFlows', 'flowEvents', 'counterpartyTotals', 'ExchangeFlowQueryError'],
  'server/lib/exchange-flow-traces.js': ['flowTraces'],
  'server/lib/node-topology-store.js': ['readTopologySnapshot'],
  'server/lib/pool-sources.js': ['poolSources', 'PoolSourceQueryError'],
  'server/lib/post-quantum-flow-summary.js': ['readQuantumSummary', 'unsummarisedHeights'],
  'server/lib/census-vantages.js': ['PRIMARY_SOURCES', 'isCollectorSource', 'isPrimarySource'],
  'server/lib/crosschain/ingest.js': ['STATUSES', 'INGEST_STATUSES', 'INGEST_SCOPE'],
  'server/api/privacy-linkage.js': ['findLinkedTransactions', 'formatTimeDelta', 'getTransparentAddresses',
    'detectBatchDeshields', 'detectBatchForShield', 'queryPrivacyLinkageEdges', 'queryPrivacyBatchClusters', 'getPrivacyGraph'],
};

// Distinctive DML is matched in any case; keywords that are also English words
// (GRANT, COPY, TRUNCATE…) only in upper case, as SQL in this codebase is written.
const WRITE = new RegExp([
  /\b(?:INSERT\s+INTO|DELETE\s+FROM|MERGE\s+INTO)\s+"?([a-z_][a-z0-9_.]*)/.source,
  /\bUPDATE\s+"?([a-z_][a-z0-9_.]*)"?(?:\s+(?:AS\s+)?[a-z_]+)?\s+SET\b/.source,
  /\b(CREATE\s+(?:OR\s+REPLACE\s+|UNIQUE\s+|UNLOGGED\s+|MATERIALIZED\s+)*(?:TABLE|INDEX|VIEW|FUNCTION|SCHEMA|TRIGGER|SEQUENCE)\s|ALTER\s+(?:TABLE|ROLE|DATABASE|SYSTEM)\s|DROP\s+(?:TABLE|INDEX|VIEW|FUNCTION|SCHEMA)\s|REFRESH\s+MATERIALIZED\s+VIEW|setval\(|FOR\s+(?:NO\s+KEY\s+)?UPDATE\b|FOR\s+(?:KEY\s+)?SHARE\b)/.source,
].join('|'), 'gi');
const UPPER_ONLY = /\b(?:TRUNCATE(?:\s+TABLE)?\s+"?[a-z_]|COPY\s+[a-z_]+\s+(?:FROM|TO)|GRANT\s+[A-Z]|REVOKE\s+[A-Z])/g;

function resolve(from, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.js`, `${base}.cjs`, path.join(base, 'index.js')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

function apiFiles() {
  const seen = new Set();
  const queue = [path.join(repo, 'server/api/server.js')];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !/\.c?js$/.test(file)) continue;
    seen.add(file);
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/require\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) {
      const next = resolve(file, m[1]);
      if (next) queue.push(next);
    }
  }
  return [...seen];
}

const rel = (file) => path.relative(repo, file);

function writeFunctions(src) {
  // Top-level functions that contain write SQL, closed over same-file calls.
  const defs = [...src.matchAll(/^(?:async\s+)?function\s+([A-Za-z0-9_]+)|^const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-z]+)\s*=>/gm)];
  const bodies = Object.fromEntries(defs.map((m, i) => [m[1] || m[2], src.slice(m.index, defs[i + 1]?.index ?? src.length)]));
  const writers = new Set(Object.keys(bodies).filter((n) => {
    WRITE.lastIndex = 0; UPPER_ONLY.lastIndex = 0;
    return WRITE.test(bodies[n]) || UPPER_ONLY.test(bodies[n]);
  }));
  for (let changed = true; changed;) {
    changed = false;
    for (const [n, body] of Object.entries(bodies)) {
      if (!writers.has(n) && [...writers].some((w) => new RegExp(`\\b${w}\\s*\\(`).test(body))) { writers.add(n); changed = true; }
    }
  }
  return writers;
}

test('the public API writes only tables granted to zecblock_api', () => {
  const files = apiFiles();
  assert.ok(files.length > 100, `require graph looks truncated (${files.length} files)`);
  const problems = [];
  for (const file of files) {
    const name = rel(file);
    if (name === 'server/api/lib/safe-log.js') continue; // redaction patterns, not queries
    const src = fs.readFileSync(file, 'utf8');
    for (const m of [...src.matchAll(WRITE), ...src.matchAll(UPPER_ONLY)]) {
      const line = src.slice(0, m.index).split('\n').length;
      if (/^\s*(\/\/|\*)/.test(src.split('\n')[line - 1])) continue;
      const table = (m[1] || m[2] || '').replace(/^public\./, '').toLowerCase();
      if (table && GRANTED.has(table)) continue;
      if (READ_ONLY_IMPORTS[name]) continue; // checked by the import test below
      if (/^SELECT pg_advisory/i.test(m[0])) continue;
      problems.push(`${name}:${line} ${m[0].replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(problems, [], 'New API write/DDL found. Grant it in server/deploy/api-db-role/role.sql, '
    + 'apply it on every database before deploying, then add the table to GRANTED here.');
});

test('the API calls only read functions of stores that also hold job writers', () => {
  const files = apiFiles();
  const problems = [];
  for (const [store, readers] of Object.entries(READ_ONLY_IMPORTS)) {
    const target = path.join(repo, store);
    const writers = writeFunctions(fs.readFileSync(target, 'utf8'));
    assert.ok(writers.size > 0 || store.includes('ingest') || store.includes('census'), `${store}: expected job writers`);
    for (const reader of readers) assert.ok(!writers.has(reader), `${store}: ${reader} reaches write SQL`);
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z0-9_$]+)\s*=\s*require\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) {
        if (resolve(file, m[2]) !== target) continue;
        const used = m[1].startsWith('{')
          ? m[1].slice(1, -1).split(',').map((s) => s.split(':')[0].trim()).filter(Boolean)
          : [...src.matchAll(new RegExp(`\\b${m[1]}\\.([A-Za-z0-9_]+)`, 'g'))].map((u) => u[1]);
        for (const n of new Set(used)) if (writers.has(n)) problems.push(`${rel(file)} uses writer ${n} from ${store}`);
      }
    }
  }
  assert.deepEqual(problems, [], 'If the API now needs a store writer, grant its tables to zecblock_api first.');
});
