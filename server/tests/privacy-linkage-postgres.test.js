'use strict';

// The published links, the live answer for one transaction and the replacement of
// earlier results, against real PostgreSQL.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS, PUBLISH_SCORE, scoreLinks } = require('../lib/linkage-model');
const linkage = { ...require('../api/privacy-linkage'), ...require('../lib/linkage-store') };

const DAY = 86400;
const txid = (n) => n.toString(16).padStart(64, '0');

test('an empty source never retires the published links', async () => {
  const pool = { query: async () => ({ rows: [] }) };
  await assert.rejects(linkage.computePrivacyLinkageEdges(pool), /No shielded flows/);
  await assert.rejects(linkage.computePrivacyBatchClusters(pool), /No withdrawals/);
});

test('publishing, retiring and single-transaction lookups', { skip: !process.env.ADDRESS_TEST_DATABASE_URL }, async (t) => {
  const { Client } = require('pg');
  const db = new Client({ connectionString: process.env.ADDRESS_TEST_DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  // One session stands in for the pool, so the temporary tables are visible.
  const pool = { query: (...args) => db.query(...args), connect: async () => ({ query: (...args) => db.query(...args), release() {} }) };
  await db.query(`
    CREATE TEMP TABLE shielded_flows(txid text NOT NULL, block_height integer NOT NULL, block_time integer NOT NULL,
      flow_type text NOT NULL, amount_zat bigint NOT NULL, pool text NOT NULL, UNIQUE (txid, flow_type));
    CREATE TEMP TABLE transactions(txid text);
    CREATE TEMP TABLE transaction_inputs(txid text, address text);
    CREATE TEMP TABLE transaction_outputs(txid text, address text);
    CREATE TEMP TABLE privacy_linkage_edges(id serial, edge_hash varchar(64) NOT NULL UNIQUE, edge_type varchar(32) NOT NULL,
      candidate_rank integer NOT NULL DEFAULT 1, src_txid text NOT NULL, src_block_height integer, src_block_time integer NOT NULL,
      src_amount_zat bigint NOT NULL, src_pool text, dst_txid text NOT NULL, dst_block_height integer, dst_block_time integer NOT NULL,
      dst_amount_zat bigint NOT NULL, dst_pool text, anchor_txid text, amount_diff_zat bigint NOT NULL DEFAULT 0,
      time_delta_seconds integer NOT NULL, amount_rarity_score numeric(6,2) NOT NULL DEFAULT 0, amount_weirdness_score numeric(6,2) NOT NULL DEFAULT 0,
      timing_score numeric(6,2) NOT NULL DEFAULT 0, recipient_reuse_score numeric(6,2) NOT NULL DEFAULT 0, confidence_score integer NOT NULL,
      confidence_margin integer NOT NULL DEFAULT 0, ambiguity_score integer NOT NULL DEFAULT 0, warning_level varchar(10) NOT NULL,
      evidence jsonb NOT NULL DEFAULT '{}', detected_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
      expires_at timestamptz DEFAULT now() + interval '90 days');
    CREATE TEMP TABLE privacy_batch_clusters(id serial, cluster_hash varchar(64) NOT NULL UNIQUE, cluster_type varchar(32) NOT NULL,
      anchor_txid text, anchor_block_height integer, anchor_block_time integer, anchor_amount_zat bigint, member_txids text[] NOT NULL,
      member_count integer NOT NULL, total_amount_zat bigint NOT NULL, representative_amount_zat bigint NOT NULL, first_tx_time integer NOT NULL,
      last_tx_time integer NOT NULL, time_span_seconds integer NOT NULL, confidence_score integer NOT NULL, confidence_margin integer NOT NULL DEFAULT 0,
      ambiguity_score integer NOT NULL DEFAULT 0, warning_level varchar(10) NOT NULL, evidence jsonb NOT NULL DEFAULT '{}',
      detected_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), expires_at timestamptz DEFAULT now() + interval '90 days');`);

  const now = Math.floor(Date.now() / 1000);
  const flows = [];
  const add = async (n, type, time, amount) => {
    flows.push({ txid: txid(n), time, type, amountZat: amount });
    await db.query("INSERT INTO shielded_flows VALUES ($1, 1, $2, $3, $4, 'ironwood')", [txid(n), time, type, amount]);
  };
  await add(1, 'shield', now - 5 * DAY, 1234567891);
  await add(2, 'deshield', now - 5 * DAY + 300, 1234567891);
  await add(3, 'shield', now - 3 * DAY, 2234577891); // fee-sized gap
  await add(4, 'deshield', now - 3 * DAY + 200, 2234567891);
  await add(5, 'deshield', now - 2 * DAY, 3234567891); // deposit comes later
  await add(6, 'shield', now - 2 * DAY + 60, 3234567891);
  for (let i = 0; i < 4; i++) await add(20 + i, 'deshield', now - DAY + i * 600, 1777777777);
  for (let i = 0; i < 400; i++) { // a crowd with repeated amounts, some of them linkable
    await add(100 + i, i % 2 ? 'shield' : 'deshield', now - ((i * 7919) % (60 * DAY)) - 1, 1_000_000 + ((i * 37) % 97) * 5_000);
  }
  await db.query('INSERT INTO transaction_inputs VALUES ($1, $2)', [txid(1), 't1same']);
  await db.query('INSERT INTO transaction_outputs VALUES ($1, $2)', [txid(2), 't1same']);
  // A row from the earlier scoring is neither served nor touched.
  await db.query(`INSERT INTO privacy_linkage_edges (edge_hash, edge_type, src_txid, src_block_time, src_amount_zat, dst_txid, dst_block_time, dst_amount_zat, time_delta_seconds, confidence_score, warning_level)
    VALUES ('old', 'PAIR_LINK', 'x', $1, 1, 'y', $1, 1, 1, 90, 'HIGH')`, [now - DAY]);

  const publish = async () => {
    const { edges, since } = await linkage.computePrivacyLinkageEdges(pool);
    return { edges, ...await linkage.publishPrivacyLinkageEdges(pool, edges, since) };
  };
  const first = await publish();
  const pairs = first.edges.map((edge) => `${edge.srcTxid}>${edge.dstTxid}`);
  const expected = scoreLinks(flows).filter((link) => link.score >= PUBLISH_SCORE).map((link) => `${link.source.txid}>${link.exit.txid}`);
  assert.deepEqual([...pairs].sort(), expected.sort());
  assert.ok(pairs.includes(`${txid(1)}>${txid(2)}`));

  const query = { period: '30d', minScore: 0, limit: 100 };
  const listed = await linkage.queryPrivacyLinkageEdges(pool, query);
  assert.equal(listed.pagination.total, first.edges.length);
  assert.equal(listed.sharedAddress, 1);
  assert.ok(listed.medianSeconds > 0);
  const shared = listed.transactions.find((row) => row.shieldTxid === txid(1));
  assert.deepEqual(shared.evidence, { sameAmountSeen: 1, rivalSources: 0, rivalExits: 0, sharedAddress: true });
  assert.equal(shared.warningLevel, 'HIGH');

  // Without stored rows, each transaction gets the same links as the full run.
  for (const flow of flows) {
    const live = await linkage.computeTransactionLinks(pool, { ...flow, height: 1, pool: 'ironwood' });
    const own = pairs.filter((pair) => pair.includes(flow.txid));
    assert.deepEqual(live.map((edge) => `${edge.srcTxid}>${edge.dstTxid}`).sort(), own.sort(), `${flow.type} ${flow.txid}`);
  }

  // A second identical run writes nothing; competing withdrawals retire a link.
  const rowVersion = async () => (await db.query("SELECT string_agg(xmin::text, ',' ORDER BY id) AS v FROM privacy_linkage_edges")).rows[0].v;
  const before = await rowVersion();
  assert.equal((await publish()).retired, 0);
  assert.equal(await rowVersion(), before);
  for (let i = 0; i < 40; i++) await add(1000 + i, 'deshield', now - 5 * DAY + 600 + i, 1234567891);
  const later = await publish();
  assert.ok(later.retired >= 1);
  const result = await linkage.findLinkedTransactions(pool, txid(2));
  assert.deepEqual([result.linkedTransactions.length, result.warningLevel, result.highestScore], [0, 'LOW', 0]);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM privacy_linkage_edges WHERE edge_hash = 'old'")).rows[0].n, 1);

  const { clusters, since } = await linkage.computePrivacyBatchClusters(pool);
  await linkage.publishPrivacyBatchClusters(pool, clusters, since);
  const groups = await linkage.queryPrivacyBatchClusters(pool, { period: '7d', minScore: 0, limit: 50 });
  const group = groups.patterns.find((pattern) => pattern.txids.includes(txid(20)));
  assert.equal(group.batchCount, 4);
  assert.equal(group.evidence.sameAmountSeen, 4);
  assert.ok(group.score >= 70 && group.warningLevel === 'MEDIUM');
  assert.equal(group.matchingShield, null);
  assert.equal(group.breakdown.matchingShield.found, false);
  // The group grows: the smaller version is replaced, not listed twice.
  await add(24, 'deshield', now - DAY + 3000, 1777777777);
  const grown = await linkage.computePrivacyBatchClusters(pool);
  assert.equal((await linkage.publishPrivacyBatchClusters(pool, grown.clusters, grown.since)).retired, 1);
  assert.equal((await linkage.getPrivacyGraph(pool, txid(24))).clusters[0].batchCount, 5);
  const old = await linkage.queryPrivacyPatterns(pool, { limit: 10, offset: 0, type: 'BATCH_DESHIELD_ML' });
  assert.equal(old.total, 2); // with the 40 competing withdrawals added above
  const listedBurst = old.patterns.find((pattern) => pattern.deshieldTxids.includes(txid(24)));
  assert.deepEqual([listedBurst.deshieldTxids.length, listedBurst.shieldTxids], [5, []]);
  assert.equal((await linkage.queryPrivacyPatterns(pool, { limit: 10, offset: 0, riskLevel: 'HIGH' })).total, 0);
});

test('constants the published numbers were measured with', () => {
  assert.equal(PUBLISH_SCORE, 0.976);
  assert.deepEqual([DEFAULTS.windowSeconds, DEFAULTS.rateWindowSeconds], [7 * DAY, 30 * DAY]);
});
