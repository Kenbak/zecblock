'use strict';

// Read-only NU8 observations for the bot. The activation height comes from the
// serving node's upgrade schedule as stored with each canonical accounting
// observation. Post-quantum counts come from the canonical flow summary
// (rows joined to blocks by height AND hash); the supply is the unspent
// `pq_bonsai` outputs, the figure every /quantum view shows.
const { networkSchedule } = require('../../api/lib/network-schedule');
const { BONSAI_SUPPLY_SQL } = require('../../api/lib/bonsai-supply');
const { getAddressPoolName } = require('../../api/mining-pools');
const { nodeReadiness } = require('./nu7-source');
const s = require('./nu8-stories');

const DAY = 86400;
const CANONICAL_FLOWS = `post_quantum_flow_blocks f JOIN blocks b ON b.height=f.height AND b.hash=f.block_hash`;

async function optional(db, name, decisions, work) {
  await db.query(`SAVEPOINT ${name}`);
  try {
    const result = await work();
    await db.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (error) {
    await db.query(`ROLLBACK TO SAVEPOINT ${name}`);
    decisions.push({ key: `nu8:${name}`, reason: 'context-unavailable', detail: error.code || error.message });
    return null;
  }
}

/**
 * Candidates for whichever NU8 phase the canonical chain is in. `chain` is the
 * node's chain name; only previews pass anything but mainnet's 'main'.
 */
async function nu8Candidates(db, now, { chain = 'main' } = {}) {
  const candidates = [], decisions = [];
  const { rows: [obs] } = await db.query(`SELECT a.height, a.chain, a.upgrades FROM node_accounting_observations a
    JOIN blocks b ON b.height=a.height AND b.hash=a.hash
    WHERE a.chain=$1 AND a.upgrades IS NOT NULL ORDER BY a.height DESC LIMIT 1`, [chain]);
  const schedule = obs ? networkSchedule({ chain: obs.chain, upgrades: obs.upgrades }) : null;
  if (!schedule) return { candidates, decisions: [{ key: 'nu8', reason: 'schedule-unavailable' }] };
  if (!schedule.nu8Height) return { candidates, decisions: [{ key: 'nu8', reason: 'nu8-unscheduled' }] };
  const nu8Height = schedule.nu8Height;
  const { rows: [tipRow] } = await db.query('SELECT height, timestamp FROM blocks ORDER BY height DESC LIMIT 1');
  const tip = { height: Number(tipRow.height), timestamp: Number(tipRow.timestamp) };

  if (tip.height < nu8Height) {
    const readiness = chain === 'main' ? await optional(db, 'readiness', decisions, () => nodeReadiness(db)) : null;
    const story = s.countdownStory({ nu8Height, tip, readiness }) || s.finalCountdownStory({ nu8Height, tip, readiness });
    if (story) candidates.push(story);
    return { candidates, decisions };
  }

  const { rows: [act] } = await db.query('SELECT height, hash, timestamp, miner_address FROM blocks WHERE height=$1', [nu8Height]);
  if (!act) return { candidates, decisions: [{ key: 'nu8', reason: 'activation-block-unavailable' }] };
  const block = { height: Number(act.height), hash: act.hash, timestamp: Number(act.timestamp) };
  const activationTime = block.timestamp;
  // "Mined by" needs the payout address: a coinbase tag is a free-text claim.
  const activation = s.activationStory({ nu8Height, block, tip, pool: getAddressPoolName(act.miner_address), now });
  if (activation) candidates.push(activation);

  const supply = await optional(db, 'supply', decisions, async () => {
    const { rows: [row] } = await db.query(BONSAI_SUPPLY_SQL);
    return { zat: String(row?.zat ?? '0'), outputs: Number(row?.outputs ?? 0), addresses: Number(row?.addresses ?? 0), height: tip.height };
  });
  if (supply) {
    const milestone = s.supplyMilestoneStory({ nu8Height, activationTime, supply, now });
    if (milestone) candidates.push(milestone);
    const holders = s.addressMilestoneStory({ nu8Height, supply, now });
    if (holders) candidates.push(holders);
  }

  const flows = await optional(db, 'flows', decisions, () => flowContext(db, nu8Height, activationTime));
  if (!flows) {
    if (!decisions.some(d => d.key === 'nu8:flows')) decisions.push({ key: 'nu8:flows', reason: 'flow-summary-not-started' });
    return { candidates, decisions };
  }
  const first = s.firstTransactionStory({ nu8Height, activationTime, first: flows.first, tip, now });
  if (first) candidates.push(first);
  const firstDay = s.firstDayStory({ nu8Height, activationTime, firstDay: flows.firstDay, supply, now });
  if (firstDay) candidates.push(firstDay);
  const txs = s.transactionMilestoneStory({ nu8Height, activationTime, total: flows.total, crossing: flows.crossing, now });
  if (txs) candidates.push(txs);
  return { candidates, decisions };
}

// Counts stop at the summary's through_height, so a lagging job reports a
// lower bound, never a guess; the first day waits until the job covers it.
async function flowContext(db, nu8Height, activationTime) {
  const { rows: [state] } = await db.query('SELECT coverage_from, through_height FROM post_quantum_flow_state WHERE id=1');
  if (!state || state.coverage_from === null || state.through_height === null) return null;
  const through = Number(state.through_height);
  const { rows: [first] } = await db.query(`SELECT f.height, f.block_time, f.bonsai_txs FROM ${CANONICAL_FLOWS}
    WHERE f.height >= $1 AND f.height <= $2 AND f.bonsai_txs > 0 ORDER BY f.height LIMIT 1`, [nu8Height, through]);
  const { rows: [totals] } = await db.query(`SELECT COALESCE(sum(f.bonsai_txs), 0)::bigint AS total,
      COALESCE(sum(f.bonsai_txs) FILTER (WHERE f.block_time >= $3 AND f.block_time < $3 + ${DAY}), 0)::bigint AS first_day
    FROM ${CANONICAL_FLOWS} WHERE f.height >= $1 AND f.height <= $2`, [nu8Height, through, activationTime]);
  const { rows: [throughBlock] } = await db.query('SELECT timestamp FROM blocks WHERE height=$1', [through]);
  const total = Number(totals.total);
  const level = [...s.TX_LEVELS].reverse().find(l => l <= total);
  const { rows: [crossing] } = !level ? { rows: [] } : await db.query(`SELECT height, block_time FROM (
      SELECT f.height, f.block_time, sum(f.bonsai_txs) OVER (ORDER BY f.height) AS running
      FROM ${CANONICAL_FLOWS} WHERE f.height >= $1 AND f.height <= $2 AND f.bonsai_txs > 0) x
    WHERE running >= $3 ORDER BY height LIMIT 1`, [nu8Height, through, level]);
  return {
    through,
    total,
    first: first ? { height: Number(first.height), timestamp: Number(first.block_time), transactions: Number(first.bonsai_txs) } : null,
    firstDay: { transactions: Number(totals.first_day), complete: Number(throughBlock?.timestamp) >= activationTime + DAY },
    crossing: crossing ? { level, height: Number(crossing.height), timestamp: Number(crossing.block_time) } : null,
  };
}

module.exports = { nu8Candidates, flowContext };
