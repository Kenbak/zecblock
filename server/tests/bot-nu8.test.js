'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const s = require('../bot/lib/nu8-stories');
const { select, isNew, isBreaking } = require('../bot/lib/editorial-policy');
const { preparePublication } = require('../bot/lib/editorial-source');
const { renderEditorial } = require('../bot/lib/zecblock-cards');

const H = 4_100_000;
const T = Date.parse('2027-03-01T12:00:00Z') / 1000;
const at = seconds => new Date(seconds * 1000);
const block = { height: H, hash: 'b'.repeat(64), timestamp: T };
const short = story => assert.ok(story.content.length <= 280, `${story.key} is ${story.content.length} chars`);

test('countdown fires about a day out at 25-second spacing and only claims NU8 readiness', () => {
  const story = s.countdownStory({ nu8Height: H, tip: { height: H - 3000, timestamp: T - 75000 }, readiness: null });
  assert.equal(story.type, 'nu8');
  assert.equal(story.key, `nu8:countdown:${H}`);
  assert.match(story.content, /NU8 activates on Zcash in about a day\.\n\nBlock #4,100,000 is 3,000 blocks away\./);
  assert.match(story.content, /Bonsai post-quantum signatures/);
  assert.match(story.content, /zecblock\.com\/quantum$/);
  short(story);
  for (const remaining of [3457, 2591, 0, -1]) assert.equal(s.countdownStory({ nu8Height: H, tip: { height: H - remaining, timestamp: T } }), null, remaining);
  const nu7Readiness = { referenceUpgrade: 'NU7', latestCount: 400, totalActive: 450, readinessPct: 88.9 };
  assert.doesNotMatch(s.countdownStory({ nu8Height: H, tip: { height: H - 3000, timestamp: T }, readiness: nu7Readiness }).content, /advertise/);
  const ready = s.countdownStory({ nu8Height: H, tip: { height: H - 3000, timestamp: T }, readiness: { ...nu7Readiness, referenceUpgrade: 'NU8' } });
  assert.match(ready.content, /88\.9% of observed nodes already advertise the NU8 protocol/);
  short(ready);
});

test('NU8 is live waits for confirmations, names only payout-proven pools and is not posted late', () => {
  const live = s.activationStory({ nu8Height: H, block, tip: { height: H + 2, timestamp: T + 50 }, pool: 'ViaBTC', now: at(T + 60) });
  assert.match(live.content, /^🟨 Zcash's first post-quantum upgrade, NU8, is live\.\n\nBlock #4,100,000 activated it at 12:00 UTC, mined by ViaBTC\./);
  assert.equal(live.evidence.nu8Kind, 'activation');
  short(live);
  assert.equal(s.activationStory({ nu8Height: H, block, tip: { height: H + 1, timestamp: T + 25 }, now: at(T + 30) }), null, 'two confirmations');
  assert.equal(s.activationStory({ nu8Height: H, block, tip: { height: H + 9000, timestamp: T + 13 * 3600 }, now: at(T + 13 * 3600) }), null, 'stale');
  assert.doesNotMatch(s.activationStory({ nu8Height: H, block, tip: { height: H + 3, timestamp: T + 75 }, pool: 'Unknown', now: at(T + 80) }).content, /mined by/);
});

test('first post-quantum transaction links its block once buried and is not posted late', () => {
  const first = { height: H + 40, timestamp: T + 1000, transactions: 1 };
  const story = s.firstTransactionStory({ nu8Height: H, activationTime: T, first, tip: { height: H + 42, timestamp: T + 1050 }, now: at(T + 1100) });
  assert.equal(story.key, `nu8:first_tx:${H}`);
  assert.match(story.content, /Block #4,100,040 carried it, 16 minutes after NU8 activated\./);
  assert.match(story.content, /zecblock\.com\/block\/4100040$/);
  short(story);
  assert.equal(s.firstTransactionStory({ nu8Height: H, activationTime: T, first, tip: { height: H + 41, timestamp: T }, now: at(T + 1100) }), null, 'two confirmations');
  assert.equal(s.firstTransactionStory({ nu8Height: H, activationTime: T, first, tip: { height: H + 9000, timestamp: T }, now: at(T + 1000 + 86401) }), null, 'stale');
  assert.equal(s.firstTransactionStory({ nu8Height: H, activationTime: T, first: { ...first, height: H - 1 }, tip: { height: H + 42 }, now: at(T + 1100) }), null, 'before activation');
  assert.equal(s.firstTransactionStory({ nu8Height: H, activationTime: T, first, tip: { height: H + 42 }, now: at(T - 7200) }), null, 'dated ahead of the clock');
  assert.equal(s.firstTransactionStory({ nu8Height: H, activationTime: T, first: null, tip: { height: H + 42 }, now: at(T + 1100) }), null);
});

test('first day waits for complete flow coverage and reports exact supply', () => {
  const supply = { zat: '123456789012', outputs: 52, addresses: 31, height: H + 3500 };
  const story = s.firstDayStory({ nu8Height: H, activationTime: T, firstDay: { transactions: 212, complete: true }, supply, now: at(T + 86400 + 600) });
  assert.match(story.content, /NU8's first 24 hours on Zcash: 212 post-quantum transactions\./);
  assert.match(story.content, /Bonsai outputs now hold 1,234\.56 ZEC, as of block #4,103,500\./);
  short(story);
  assert.equal(s.firstDayStory({ nu8Height: H, activationTime: T, firstDay: { transactions: 212, complete: false }, supply, now: at(T + 86400 + 600) }), null, 'summary lags');
  assert.equal(s.firstDayStory({ nu8Height: H, activationTime: T, firstDay: { transactions: 0, complete: true }, supply, now: at(T + 86400 + 600) }), null, 'no activity');
  assert.equal(s.firstDayStory({ nu8Height: H, activationTime: T, firstDay: { transactions: 5, complete: true }, supply, now: at(T + 3600) }), null, 'day not over');
  assert.equal(s.firstDayStory({ nu8Height: H, activationTime: T, firstDay: { transactions: 5, complete: true }, supply, now: at(T + 3 * 86400) }), null, 'stale');
  const noSupply = s.firstDayStory({ nu8Height: H, activationTime: T, firstDay: { transactions: 1, complete: true }, supply: null, now: at(T + 86400 + 1) });
  assert.match(noSupply.content, /1 post-quantum transaction\./);
  assert.doesNotMatch(noSupply.content, /now hold/);
});

test('supply milestones post the highest crossed level from exact zatoshis', () => {
  const now = at(T + 2 * 86400);
  const story = s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: '100000000000', outputs: 7, addresses: 5, height: H + 7000 }, now });
  assert.equal(story.key, 'nu8:supply:1000');
  assert.match(story.content, /over 1,000 ZEC is now held under Bonsai post-quantum signatures/);
  assert.match(story.content, /1,000(\.00)? ZEC sits in 7 Bonsai outputs at block #4,107,000\. NU8 activated 2 days ago\./);
  short(story);
  assert.equal(s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: '99999999999', outputs: 7, height: H + 7000 }, now }).key, 'nu8:supply:100', 'one zatoshi short');
  assert.equal(s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: '999999999', outputs: 1, height: H + 1 }, now }), null, 'under 10 ZEC');
  assert.equal(s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: '1.5', outputs: 1, height: H + 1 }, now }), null, 'not exact');
  assert.equal(s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: '100000000000', outputs: 1, height: H - 1 }, now }), null, 'before activation');
});

test('transaction milestones date the crossing block and skip stale or mismatched crossings', () => {
  const crossing = { level: 1000, height: H + 9000, timestamp: T + 5 * 86400 };
  const story = s.transactionMilestoneStory({ nu8Height: H, activationTime: T, total: 1043, crossing, now: at(T + 5 * 86400 + 600) });
  assert.equal(story.key, 'nu8:transactions:1000');
  assert.match(story.content, /recorded 1,000 post-quantum transactions since NU8\.\n\nBlock #4,109,000 crossed it, 5 days after activation\./);
  short(story);
  assert.equal(s.transactionMilestoneStory({ nu8Height: H, activationTime: T, total: 1043, crossing, now: at(T + 7 * 86400) }), null, 'stale');
  assert.equal(s.transactionMilestoneStory({ nu8Height: H, activationTime: T, total: 99, crossing: null, now: at(T) }), null, 'under 100');
  assert.equal(s.transactionMilestoneStory({ nu8Height: H, activationTime: T, total: 10_001, crossing, now: at(T + 5 * 86400) }), null, 'crossing for a lower level');
});

test('address milestones count distinct Bonsai holders after activation', () => {
  const now = at(T + 2 * 86400);
  const story = s.addressMilestoneStory({ nu8Height: H, supply: { zat: '123456000000', outputs: 2400, addresses: 1203, height: H + 7000 }, now });
  assert.equal(story.key, 'nu8:addresses:1000');
  assert.equal(story.evidence.nu8Kind, 'addresses');
  assert.match(story.content, /over 1,000 Zcash addresses now hold ZEC under Bonsai post-quantum signatures\.\n\n1,203 addresses had unspent Bonsai outputs at block #4,107,000\. Together they hold 1,234\.56 ZEC\./);
  short(story);
  assert.equal(s.addressMilestoneStory({ nu8Height: H, supply: { zat: '1', outputs: 99, addresses: 99, height: H + 1 }, now }), null, 'under 100');
  assert.equal(s.addressMilestoneStory({ nu8Height: H, supply: { zat: '1', outputs: 500, addresses: 500, height: H - 1 }, now }), null, 'before activation');
  assert.equal(s.addressMilestoneStory({ nu8Height: H, supply: { zat: '1', outputs: 500, height: H + 1 }, now }), null, 'count unavailable');
});

test('milestone ladders include the 50K and 500K steps', () => {
  assert.deepEqual(s.TX_LEVELS, [100, 1_000, 10_000, 50_000, 100_000, 500_000, 1_000_000]);
  assert.deepEqual(s.SUPPLY_LEVELS_ZEC, [10, 100, 1_000, 10_000, 50_000, 100_000, 500_000, 1_000_000]);
  assert.deepEqual(s.ADDRESS_LEVELS, [100, 1_000, 10_000, 50_000, 100_000, 500_000, 1_000_000]);
  const now = at(T + 30 * 86400);
  assert.equal(s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: String(60_000n * 100_000_000n), outputs: 9, height: H + 9000 }, now }).key, 'nu8:supply:50000');
  assert.equal(s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: String(499_999n * 100_000_000n), outputs: 9, height: H + 9000 }, now }).key, 'nu8:supply:100000');
  assert.equal(s.addressMilestoneStory({ nu8Height: H, supply: { zat: '1', outputs: 600_000, addresses: 500_000, height: H + 9000 }, now }).key, 'nu8:addresses:500000');
  const crossing = { level: 50_000, height: H + 20_000, timestamp: T + 29 * 86400 };
  assert.equal(s.transactionMilestoneStory({ nu8Height: H, activationTime: T, total: 50_012, crossing, now }).key, 'nu8:transactions:50000');
});

test('selection: NU8 activation is breaking, routine NU8 milestones share a daily cap', () => {
  const live = s.activationStory({ nu8Height: H, block, tip: { height: H + 3, timestamp: T + 75 }, now: at(T + 80) });
  assert.equal(isBreaking(live), true);
  assert.equal(isNew(live, at(T - 1).toISOString()), true);
  assert.equal(isNew(live, at(T + 1).toISOString()), false);
  const routine = { type: 'activity_daily', key: 'analysis:activity:2027-02-28', content: 'x', evidence: { editorial: { significance: 99 } } };
  assert.equal(select([routine, live], [], at(T + 80)).selected[0].key, live.key);
  const now = at(T + 3 * 86400);
  const history = ['nu8:supply:100', 'nu8:transactions:100'].map(key => ({ post_type: 'nu8', dedup_key: key, status: 'posted',
    created_at: now.toISOString(), metadata: { nu8Kind: key.split(':')[1] } }));
  const supply = s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: '100000000000', outputs: 3, height: H + 9000 }, now });
  assert.deepEqual(select([supply], history, now).skipped, [{ key: 'nu8:supply:1000', reason: 'nu8-daily-cap' }]);
  const first = s.firstTransactionStory({ nu8Height: H, activationTime: T, first: { height: H + 8000, timestamp: now.getTime() / 1000 - 60, transactions: 1 },
    tip: { height: H + 8010 }, now });
  assert.deepEqual(select([first], history, now).selected.map(c => c.key), [`nu8:first_tx:${H}`], 'one-time moments are not capped');
});

test('NU8 publications keep one trailing link and render cards', async () => {
  const stories = [
    s.countdownStory({ nu8Height: H, tip: { height: H - 3000, timestamp: T } }),
    s.countdownStory({ nu8Height: H, tip: { height: H - 3000, timestamp: T },
      readiness: { referenceUpgrade: 'NU8', readinessPct: 64, totalActive: 250, latestCount: 160 } }),
    s.activationStory({ nu8Height: H, block, tip: { height: H + 3, timestamp: T + 75 }, now: at(T + 80) }),
    s.firstTransactionStory({ nu8Height: H, activationTime: T, first: { height: H + 40, timestamp: T + 1000, transactions: 1 }, tip: { height: H + 50 }, now: at(T + 1100) }),
    s.supplyMilestoneStory({ nu8Height: H, activationTime: T, supply: { zat: '100000000000', outputs: 3, height: H + 9000 }, now: at(T + 86400) }),
    s.addressMilestoneStory({ nu8Height: H, supply: { zat: '100000000000', outputs: 300, addresses: 150, height: H + 9000 }, now: at(T + 86400) }),
  ];
  for (const story of stories) {
    const publication = preparePublication(story);
    assert.match(publication.content, /https:\/\/zecblock\.com\/(quantum|block\/\d+)$/);
    const file = await renderEditorial(story);
    assert.ok(fs.statSync(file).size > 10000);
    fs.unlinkSync(file);
  }
});

test('NU8 reader: node schedule, canonical flow rows and exact supply on real PostgreSQL', {
  skip: process.env.ACTIVITY_TEST_POSTGRES !== '1' && !process.env.TEST_ACTIVITY_DATABASE_URL,
}, async t => {
  const { Client } = require('pg');
  const { nu8Candidates } = require('../bot/lib/nu8-source');
  const db = new Client(process.env.TEST_ACTIVITY_DATABASE_URL ? { connectionString: process.env.TEST_ACTIVITY_DATABASE_URL } : { host: '/tmp', database: 'postgres' });
  await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  const nu7 = H - 500_000, first = H - 3100, t0 = T - 3100 * 25;
  const upgrades = JSON.stringify({ '2bb40e60': { name: 'Blossom', activationheight: 653600, status: 'active' },
    '77190ad9': { name: 'NU7', activationheight: nu7, status: 'active' }, 'deadbeef': { name: 'NU8', activationheight: H, status: 'pending' } });
  await db.query(`BEGIN;
    CREATE TEMP TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint, miner_address text);
    CREATE TEMP TABLE node_accounting_observations(hash text PRIMARY KEY, height bigint, chain text, upgrades jsonb);
    CREATE TEMP TABLE transaction_outputs(txid text, vout_index int, value bigint, address text, spent boolean, script_type text);
    CREATE TEMP TABLE post_quantum_flow_blocks(height int, block_hash text, block_time bigint, bonsai_txs int, bonsai_bytes bigint, bonsai_fees_zat bigint);
    CREATE TEMP TABLE post_quantum_flow_state(id smallint, coverage_from int, through_height int);`);
  const fill = async tip => {
    await db.query('TRUNCATE blocks, node_accounting_observations');
    await db.query(`INSERT INTO blocks SELECT i, md5(i::text), $3::bigint + (i - $2) * 25, 't1test' FROM generate_series($2::bigint, $1::bigint) i`, [tip, first, t0]);
    await db.query(`INSERT INTO node_accounting_observations SELECT md5(i::text), i, 'main', $3::jsonb FROM generate_series($2::bigint, $1::bigint) i`, [tip, first, upgrades]);
  };
  await fill(H - 3000);
  let result = await nu8Candidates(db, at(t0 + 100 * 25 + 10));
  assert.deepEqual(result.candidates.map(c => c.key), [`nu8:countdown:${H}`]);
  await fill(H - 990);
  result = await nu8Candidates(db, at(t0 + 100 * 25 + 10));
  assert.deepEqual(result.candidates.map(c => c.key), [`nu8:countdown:${H}:1000`]);

  // Activation plus 150 blocks; the flow job has not run yet.
  await fill(H + 150);
  const tip = { height: H + 150, timestamp: t0 + (H + 150 - first) * 25 };
  const actTime = t0 + (H - first) * 25;
  result = await nu8Candidates(db, at(tip.timestamp + 30));
  assert.deepEqual(result.candidates.map(c => c.key), [`nu8:activation:${H}`]);
  assert.ok(result.decisions.some(d => d.key === 'nu8:flows' && d.reason === 'flow-summary-not-started'));

  // 120 canonical Bonsai transactions; an orphaned row with 1,000 must never count.
  await db.query(`INSERT INTO post_quantum_flow_state VALUES (1, $1, $2)`, [H + 10, H + 148]);
  await db.query(`INSERT INTO post_quantum_flow_blocks SELECT i, md5(i::text), $3::bigint + (i - $4) * 25, CASE WHEN i % 10 = 0 THEN 10 ELSE 0 END, 0, 0
    FROM generate_series($1::bigint, $2::bigint) i`, [H + 10, H + 148, actTime, H]);
  await db.query(`INSERT INTO post_quantum_flow_blocks VALUES ($1, 'orphan', $2, 1000, 0, 0)`, [H + 20, actTime]);
  await db.query(`INSERT INTO transaction_outputs VALUES ('a', 0, 600000000000, 'tq1', false, 'pq_bonsai'), ('b', 0, 1, 'tq1', true, 'pq_bonsai'),
    ('c', 0, 99900000000, 't1x', false, 'p2pkh'), ('d', 1, 400000000000, 'tq2', false, 'pq_bonsai')`);
  result = await nu8Candidates(db, at(tip.timestamp + 30));
  const keys = result.candidates.map(c => c.key);
  assert.deepEqual(keys.sort(), [`nu8:activation:${H}`, `nu8:first_tx:${H}`, 'nu8:supply:10000', 'nu8:transactions:100'].sort());
  const firstTx = result.candidates.find(c => c.key === `nu8:first_tx:${H}`);
  assert.equal(firstTx.evidence.first.height, H + 10);
  const supply = result.candidates.find(c => c.key === 'nu8:supply:10000');
  assert.equal(supply.evidence.supply.zat, '1000000000000', 'unspent pq_bonsai only, exact');
  assert.equal(supply.evidence.supply.outputs, 2);
  const txs = result.candidates.find(c => c.key === 'nu8:transactions:100');
  assert.equal(txs.evidence.total, 140, 'fourteen blocks of ten through the summary height');
  assert.equal(txs.evidence.crossing.height, H + 100, 'the tenth block of ten crosses 100');
});

test('final countdown fires once per level (1,000, 720, 144 blocks) inside a short window and never stale', async () => {
  const fc = remaining => s.finalCountdownStory({ nu8Height: H, tip: { height: H - remaining, timestamp: T } });
  for (const [remaining, level] of [[1000, 1000], [941, 1000], [720, 720], [661, 720], [144, 144], [85, 144]]) {
    const story = fc(remaining);
    assert.equal(story.key, `nu8:countdown:${H}:${level}`, String(remaining));
    assert.equal(story.evidence.nu8Kind, 'countdown');
    assert.equal(story.evidence.remaining, remaining);
    short(story);
  }
  for (const remaining of [1001, 940, 900, 721, 660, 145, 84, 1, 0, -5, 3000]) assert.equal(fc(remaining), null, String(remaining));
  const one = fc(144);
  assert.match(one.content, /^🟨 Zcash's first post-quantum upgrade, NU8, activates in 144 blocks, about 1 hour\./);
  assert.match(one.content, /After block #4,100,000, transparent ZEC can be held under Bonsai post-quantum signatures\./);
  assert.doesNotMatch(one.content, /advertise/, 'no readiness line without NU8 census');
  assert.equal(one.evidence.card.visual.kind, 'countdown');
  // The day-out countdown and the final levels never overlap.
  for (let r = 1; r <= 3456; r++) assert.ok(!(s.countdownStory({ nu8Height: H, tip: { height: H - r, timestamp: T } }) && fc(r)), String(r));
  const ready = { referenceUpgrade: 'NU8', readinessPct: 61.9, totalActive: 200, latestCount: 124 };
  const withReady = s.finalCountdownStory({ nu8Height: 3_685_000, tip: { height: 3_684_001, timestamp: T }, readiness: ready });
  assert.match(withReady.content, /61\.9% of observed nodes/); short(withReady);
  const long = s.finalCountdownStory({ nu8Height: 3_685_000, tip: { height: 3_684_000, timestamp: T }, readiness: { ...ready, readinessPct: 61.987654321 } });
  short(long); assert.doesNotMatch(long.content, /advertise/, 'readiness dropped rather than overflow');
  const file = await renderEditorial(one);
  assert.ok(fs.statSync(file).size > 10000); fs.unlinkSync(file);
});
