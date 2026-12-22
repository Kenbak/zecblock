const crypto = require('crypto');
const { DEFAULTS: LINKAGE, PUBLISH_SCORE, MODEL_VERSION, CURRENT_MODEL, scoreLinks, reverseTime } = require('../lib/linkage-model');

const ZATOSHI = 100000000;

const CONFIG = {
  MIN_AMOUNT_ZAT: 100000,
  PAIR_TOLERANCE_ZAT: 100000,
  LOOKBACK_DAYS: 90,
  MAX_BATCH_GAP_SECONDS: 6 * 60 * 60,
  MIN_BATCH_COUNT: 3,
  MAX_BATCH_ROWS: 60000,
  WARNING: {
    HIGH: 75,
    MEDIUM: 55,
  },
};

const LINK_ALGORITHM = {
  version: MODEL_VERSION,
  note: 'A link needs an exact or fee-sized amount match within 7 days that is unlikely to be a coincidence. Competing deposits and withdrawals lower the score.',
};

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function toZec(zat) {
  return Number(zat || 0) / ZATOSHI;
}

function getWarningLevel(score) {
  if (score >= CONFIG.WARNING.HIGH) return 'HIGH';
  if (score >= CONFIG.WARNING.MEDIUM) return 'MEDIUM';
  return 'LOW';
}

function formatTimeDelta(seconds) {
  const absSeconds = Math.abs(seconds);
  const suffix = seconds > 0 ? 'after' : 'before';

  if (absSeconds < 60) return `${Math.round(absSeconds)} seconds ${suffix}`;
  if (absSeconds < 3600) return `${Math.round(absSeconds / 60)} minutes ${suffix}`;
  if (absSeconds < 86400) return `${Math.round(absSeconds / 3600)} hours ${suffix}`;
  if (absSeconds < 604800) return `${(absSeconds / 86400).toFixed(1)} days ${suffix}`;
  return `${Math.round(absSeconds / 604800)} weeks ${suffix}`;
}

function generateHash(parts) {
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex');
}

function normalizedModulo(value, base) {
  return ((value % base) + base) % base;
}

function withinMultiple(amountZec, multiple, tolerance = 0.001) {
  const remainder = normalizedModulo(amountZec, multiple);
  return Math.min(remainder, multiple - remainder) <= tolerance;
}

function scoreRoundness(amountZec) {
  if (amountZec >= 1000 && withinMultiple(amountZec, 1000)) return 14;
  if (amountZec >= 500 && withinMultiple(amountZec, 500)) return 12;
  if (amountZec >= 100 && withinMultiple(amountZec, 100)) return 10;
  if (amountZec >= 50 && withinMultiple(amountZec, 50)) return 8;
  if (amountZec >= 10 && withinMultiple(amountZec, 10)) return 6;
  if (amountZec >= 1 && withinMultiple(amountZec, 1)) return 4;
  return 0;
}

function scoreAmountSimilarity(diffZat) {
  if (diffZat === 0) return 35;
  if (diffZat <= 10000) return 32;
  if (diffZat <= 50000) return 28;
  if (diffZat <= 100000) return 24;
  if (diffZat <= 250000) return 16;
  if (diffZat <= 500000) return 8;
  return 0;
}

function scoreTimeProximity(seconds) {
  if (seconds < 15 * 60) return 25;
  if (seconds < 60 * 60) return 20;
  if (seconds < 2 * 60 * 60) return 16;
  if (seconds < 6 * 60 * 60) return 12;
  if (seconds < 24 * 60 * 60) return 8;
  if (seconds < 3 * 24 * 60 * 60) return 5;
  if (seconds < 7 * 24 * 60 * 60) return 3;
  return 1;
}

function scoreAmountRarity(occurrences) {
  if (occurrences <= 1) return 24;
  if (occurrences <= 3) return 20;
  if (occurrences <= 10) return 15;
  if (occurrences <= 25) return 10;
  if (occurrences <= 100) return 4;
  return 0;
}

function scoreAmountWeirdness(amountZat, occurrences) {
  const amountZec = toZec(amountZat);
  const roundness = scoreRoundness(amountZec);

  if (occurrences <= 3 && roundness === 0) return 18;
  if (occurrences <= 10 && roundness === 0) return 12;
  if (occurrences <= 3) return 6;
  if (occurrences <= 10) return 2;
  return 0;
}

function scoreBatchSize(count) {
  if (count >= 12) return 28;
  if (count >= 8) return 24;
  if (count >= 5) return 18;
  if (count >= 3) return 12;
  return 0;
}

function scoreUniformity(amounts, representativeAmount) {
  if (amounts.length === 0) return 0;
  const maxDiff = amounts.reduce((max, amount) => Math.max(max, Math.abs(amount - representativeAmount)), 0);
  if (maxDiff === 0) return 14;
  if (maxDiff <= CONFIG.PAIR_TOLERANCE_ZAT / 2) return 12;
  if (maxDiff <= CONFIG.PAIR_TOLERANCE_ZAT) return 9;
  if (maxDiff <= CONFIG.PAIR_TOLERANCE_ZAT * 2) return 5;
  return 0;
}

function scoreBatchTimeSpan(seconds) {
  if (seconds < 60 * 60) return 15;
  if (seconds < 6 * 60 * 60) return 12;
  if (seconds < 24 * 60 * 60) return 8;
  if (seconds < 3 * 24 * 60 * 60) return 4;
  return 1;
}

function scoreRecipientCoherence(uniqueCount, memberCount, dominantRatio) {
  if (memberCount < 2) return 0;
  if (uniqueCount === 1 && memberCount >= 3) return 12;
  if (uniqueCount <= 2 && memberCount >= 5) return 10;
  if (dominantRatio >= 0.75) return 8;
  if (dominantRatio >= 0.5) return 5;
  return 0;
}

async function getAmountFrequencyMap(pool, minTime, minAmountZat) {
  const { rows } = await pool.query(
    `
      SELECT amount_zat, COUNT(*)::int AS count
      FROM shielded_flows
      WHERE block_time > $1
        AND amount_zat >= $2
      GROUP BY amount_zat
    `,
    [minTime, minAmountZat]
  );

  const map = new Map();
  for (const row of rows) {
    map.set(Number(row.amount_zat), Number(row.count));
  }
  return map;
}

async function getTransparentAddresses(pool, txid, flowType) {
  if (flowType === 'shield') {
    const result = await pool.query(
      `
        SELECT DISTINCT address
        FROM transaction_inputs
        WHERE txid = $1
          AND address IS NOT NULL
      `,
      [txid]
    );
    return result.rows.map((row) => row.address);
  }

  const result = await pool.query(
    `
      SELECT DISTINCT address
      FROM transaction_outputs
      WHERE txid = $1
        AND address IS NOT NULL
    `,
    [txid]
  );
  return result.rows.map((row) => row.address);
}

async function getAddressMaps(pool, shieldTxids, deshieldTxids) {
  const shieldMap = new Map();
  const deshieldMap = new Map();

  if (shieldTxids.length > 0) {
    const { rows } = await pool.query(
      `
        SELECT txid, address
        FROM transaction_inputs
        WHERE txid = ANY($1::text[])
          AND address IS NOT NULL
      `,
      [shieldTxids]
    );

    for (const row of rows) {
      if (!shieldMap.has(row.txid)) shieldMap.set(row.txid, new Set());
      shieldMap.get(row.txid).add(row.address);
    }
  }

  if (deshieldTxids.length > 0) {
    const { rows } = await pool.query(
      `
        SELECT txid, address
        FROM transaction_outputs
        WHERE txid = ANY($1::text[])
          AND address IS NOT NULL
      `,
      [deshieldTxids]
    );

    for (const row of rows) {
      if (!deshieldMap.has(row.txid)) deshieldMap.set(row.txid, new Set());
      deshieldMap.get(row.txid).add(row.address);
    }
  }

  return {
    shield: new Map([...shieldMap.entries()].map(([txid, set]) => [txid, [...set]])),
    deshield: new Map([...deshieldMap.entries()].map(([txid, set]) => [txid, [...set]])),
  };
}

async function getBatchAddressStats(pool, txids) {
  if (txids.length === 0) {
    return {
      perTx: new Map(),
      uniqueAddresses: [],
      topAddresses: [],
      uniqueCount: 0,
      dominantRatio: 0,
    };
  }

  const { rows } = await pool.query(
    `
      SELECT txid, address
      FROM transaction_outputs
      WHERE txid = ANY($1::text[])
        AND address IS NOT NULL
    `,
    [txids]
  );

  const perTx = new Map();
  const frequency = new Map();

  for (const row of rows) {
    if (!perTx.has(row.txid)) perTx.set(row.txid, new Set());
    perTx.get(row.txid).add(row.address);
    frequency.set(row.address, (frequency.get(row.address) || 0) + 1);
  }

  const normalizedPerTx = new Map([...perTx.entries()].map(([txid, set]) => [txid, [...set]]));
  const rankedAddresses = [...frequency.entries()].sort((a, b) => b[1] - a[1]);
  const totalMentions = rankedAddresses.reduce((sum, [, count]) => sum + count, 0);
  const dominantRatio = totalMentions > 0 ? rankedAddresses[0][1] / totalMentions : 0;

  return {
    perTx: normalizedPerTx,
    uniqueAddresses: rankedAddresses.map(([address]) => address),
    topAddresses: rankedAddresses.slice(0, 5).map(([address]) => address),
    uniqueCount: rankedAddresses.length,
    dominantRatio,
  };
}

const FLOW_COLUMNS = 'txid, block_height, block_time, flow_type, amount_zat, pool';
const toFlow = (row) => ({
  txid: row.txid,
  height: Number(row.block_height),
  time: Number(row.block_time),
  type: row.flow_type,
  amountZat: Number(row.amount_zat),
  pool: row.pool,
});

function buildLinkEdge(link, addressMaps) {
  const { source, exit } = link;
  const srcAddresses = addressMaps.shield.get(source.txid) || [];
  const dstAddresses = addressMaps.deshield.get(exit.txid) || [];
  const confidenceScore = Math.floor(link.score * 100);
  const ambiguityScore = clamp(Math.round(link.rivalShare * 100), 0, 100);
  const breakdown = {
    amountSimilarity: scoreAmountSimilarity(link.gapZat),
    timeProximity: scoreTimeProximity(link.lagSeconds),
    amountRarity: scoreAmountRarity(link.sameAmountSeen),
    weirdAmount: scoreAmountWeirdness(source.amountZat, link.sameAmountSeen),
  };
  return {
    edgeHash: generateHash(['PAIR_LINK', MODEL_VERSION, source.txid, exit.txid]),
    edgeType: 'PAIR_LINK',
    candidateRank: 1,
    srcTxid: source.txid,
    srcBlockHeight: source.height,
    srcBlockTime: source.time,
    srcAmountZat: source.amountZat,
    srcPool: source.pool,
    dstTxid: exit.txid,
    dstBlockHeight: exit.height,
    dstBlockTime: exit.time,
    dstAmountZat: exit.amountZat,
    dstPool: exit.pool,
    amountDiffZat: link.gapZat,
    timeDeltaSeconds: link.lagSeconds,
    amountRarityScore: breakdown.amountRarity,
    amountWeirdnessScore: breakdown.weirdAmount,
    timingScore: breakdown.timeProximity,
    confidenceScore,
    confidenceMargin: Math.max(0, confidenceScore - ambiguityScore),
    ambiguityScore,
    warningLevel: 'HIGH',
    evidence: {
      model: MODEL_VERSION,
      srcAddresses,
      dstAddresses,
      sameAmountSeen: link.sameAmountSeen,
      rivalSources: link.rivalSources,
      rivalExits: link.rivalExits,
      sharedAddress: srcAddresses.some((address) => dstAddresses.includes(address)),
      breakdown,
    },
  };
}

async function linkEdges(pool, links) {
  if (links.length === 0) return [];
  const addressMaps = await getAddressMaps(
    pool,
    [...new Set(links.map((link) => link.source.txid))],
    [...new Set(links.map((link) => link.exit.txid))]
  );
  return links.map((link) => buildLinkEdge(link, addressMaps));
}

/** Every publishable link whose withdrawal falls in the period, with the measured coincidence rate. */
async function computePrivacyLinkageEdges(pool, { timeWindowDays = CONFIG.LOOKBACK_DAYS } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const since = now - timeWindowDays * 86400;
  const { rows } = await pool.query(
    `SELECT ${FLOW_COLUMNS} FROM shielded_flows WHERE block_time > $1 AND amount_zat >= $2`,
    [since - LINKAGE.rateWindowSeconds, LINKAGE.minAmountZat]
  );
  // Never let an empty or lagging source retire every published link.
  if (rows.length === 0) throw new Error('No shielded flows in the linkage window');
  const flows = rows.map(toFlow);
  const published = (links) => links.filter((link) => link.score >= PUBLISH_SCORE && Math.abs(link.exit.time) > since);
  const links = published(scoreLinks(flows));
  // Backwards in time, the first 30 days lack the history the scorer needs.
  const settled = (list) => list.filter((link) => Math.abs(link.exit.time) < now - LINKAGE.rateWindowSeconds).length;
  const chance = { links: settled(links), impossible: settled(published(scoreLinks(reverseTime(flows)))) };
  return { edges: await linkEdges(pool, links), since, chance };
}

// The amounts that can compete with a flow: its counterparts, and theirs.
function neighbourAmounts(flow) {
  const gaps = LINKAGE.gaps.map(([gap]) => gap);
  const sign = flow.type === 'shield' ? -1 : 1;
  const amounts = new Set([flow.amountZat]);
  for (const gap of gaps) {
    amounts.add(flow.amountZat + sign * gap);
    for (const other of gaps) amounts.add(flow.amountZat + sign * (gap - other));
  }
  return [...amounts].filter((amount) => amount >= LINKAGE.minAmountZat);
}

/** The same scoring for one transaction, reading only flows that can affect it. */
async function computeTransactionLinks(pool, flow) {
  if (flow.amountZat < LINKAGE.minAmountZat) return [];
  const { rows } = await pool.query(
    `SELECT ${FLOW_COLUMNS} FROM shielded_flows
     WHERE flow_type IN ('shield', 'deshield') AND amount_zat = ANY($1::bigint[])
       AND block_time BETWEEN $2 AND $3`,
    [neighbourAmounts(flow), flow.time - LINKAGE.rateWindowSeconds - LINKAGE.windowSeconds, flow.time + LINKAGE.windowSeconds]
  );
  const flows = rows.map(toFlow);
  const involved = (links) => links.filter((link) => link.score >= PUBLISH_SCORE
    && (flow.type === 'shield' ? link.source : link.exit).txid === flow.txid);
  // Counting similar amounts only lowers a score, so skip it when nothing qualifies.
  if (involved(scoreLinks(flows, { classCounts: new Map() })).length === 0) return [];
  const { rows: classes } = await pool.query(
    `SELECT length(amount_zat::text) AS digits,
            length(amount_zat::text) - length(rtrim(amount_zat::text, '0')) AS zeros, count(*)::int AS seen
     FROM shielded_flows
     WHERE flow_type = 'shield' AND amount_zat >= $1 AND block_time >= $2 AND block_time < $3
     GROUP BY 1, 2`,
    [LINKAGE.minAmountZat, flow.time - LINKAGE.rateWindowSeconds, flow.time]
  );
  const classCounts = new Map(classes.map((row) => [`${row.digits}:${row.zeros}`, row.seen]));
  return linkEdges(pool, involved(scoreLinks(flows, { classCounts })));
}

function buildClusterExplanation(cluster, breakdown) {
  const representative = toZec(cluster.representativeAmountZat);
  const total = toZec(cluster.totalAmountZat);
  let summary = `Detected ${cluster.memberCount} deshields around ${representative.toFixed(4)} ZEC (total ${total.toLocaleString()} ZEC)`;

  if (cluster.timeSpanSeconds < 24 * 60 * 60) {
    summary += ` within ${Math.max(1, Math.round(cluster.timeSpanSeconds / 3600))} hours.`;
  } else {
    summary += ` over ${Math.max(1, Math.round(cluster.timeSpanSeconds / 86400))} days.`;
  }

  if (breakdown.recipientCoherence.points > 0) {
    summary += ` Several of them pay the same address.`;
  }

  return summary;
}

async function computePrivacyBatchClusters(pool, options = {}) {
  const {
    minAmountZat = 10 * ZATOSHI,
    timeWindowDays = CONFIG.LOOKBACK_DAYS,
    minBatchCount = CONFIG.MIN_BATCH_COUNT,
    amountBucketToleranceZat = CONFIG.PAIR_TOLERANCE_ZAT,
    maxGapSeconds = CONFIG.MAX_BATCH_GAP_SECONDS,
    limit = CONFIG.MAX_BATCH_ROWS,
    minConfidence = 35,
  } = options;

  const minTime = Math.floor(Date.now() / 1000) - timeWindowDays * 86400;
  const frequencyMap = await getAmountFrequencyMap(pool, minTime, minAmountZat);
  const { rows } = await pool.query(
    `
      SELECT txid, block_height, block_time, amount_zat, pool
      FROM shielded_flows
      WHERE flow_type = 'deshield'
        AND block_time > $1
        AND amount_zat >= $2
      ORDER BY amount_zat ASC, block_time ASC
      LIMIT $3
    `,
    [minTime, minAmountZat, limit]
  );

  if (rows.length === 0) {
    return { clusters: [], since: minTime };
  }

  const buckets = new Map();
  for (const row of rows) {
    const bucketKey = Math.round(Number(row.amount_zat) / amountBucketToleranceZat);
    if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
    buckets.get(bucketKey).push({
      txid: row.txid,
      blockHeight: Number(row.block_height),
      blockTime: Number(row.block_time),
      amountZat: Number(row.amount_zat),
      pool: row.pool,
    });
  }

  const candidateWindows = [];
  for (const bucketRows of buckets.values()) {
    bucketRows.sort((a, b) => a.blockTime - b.blockTime);
    let current = [];

    for (const tx of bucketRows) {
      const previous = current[current.length - 1];
      if (!previous || tx.blockTime - previous.blockTime <= maxGapSeconds) {
        current.push(tx);
      } else {
        if (current.length >= minBatchCount) candidateWindows.push(current);
        current = [tx];
      }
    }

    if (current.length >= minBatchCount) candidateWindows.push(current);
  }

  const clusters = [];
  const seen = new Set();

  for (const members of candidateWindows) {
    const memberTxids = members.map((member) => member.txid);
    const clusterHash = generateHash(['BATCH_DESHIELD', MODEL_VERSION, ...memberTxids.slice().sort()]);
    if (seen.has(clusterHash)) continue;
    seen.add(clusterHash);

    const amounts = members.map((member) => member.amountZat);
    const times = members.map((member) => member.blockTime);
    const heights = members.map((member) => member.blockHeight);
    const representativeAmountZat = Math.round(amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length);
    const totalAmountZat = amounts.reduce((sum, amount) => sum + amount, 0);
    const firstTxTime = Math.min(...times);
    const lastTxTime = Math.max(...times);
    const timeSpanSeconds = lastTxTime - firstTxTime;
    const addressStats = await getBatchAddressStats(pool, memberTxids);

    const breakdown = {
      batchCount: {
        count: members.length,
        points: scoreBatchSize(members.length),
      },
      uniformity: {
        representativeAmountZat,
        points: scoreUniformity(amounts, representativeAmountZat),
      },
      timeClustering: {
        hours: Number((timeSpanSeconds / 3600).toFixed(1)),
        points: scoreBatchTimeSpan(timeSpanSeconds),
      },
      amountFingerprint: {
        occurrences: frequencyMap.get(representativeAmountZat) || members.length,
        weirdPoints: scoreAmountWeirdness(representativeAmountZat, frequencyMap.get(representativeAmountZat) || members.length),
        roundPoints: scoreRoundness(toZec(representativeAmountZat)),
      },
      recipientCoherence: {
        uniqueAddresses: addressStats.uniqueCount,
        dominantRatio: Number(addressStats.dominantRatio.toFixed(2)),
        points: scoreRecipientCoherence(addressStats.uniqueCount, members.length, addressStats.dominantRatio),
      },
    };

    const preliminaryScore = breakdown.batchCount.points
      + breakdown.uniformity.points
      + breakdown.timeClustering.points
      + breakdown.amountFingerprint.weirdPoints
      + breakdown.recipientCoherence.points;

    const confidenceScore = clamp(Math.round(preliminaryScore), 0, 100);
    if (confidenceScore < minConfidence) continue;

    const explanation = buildClusterExplanation(
      {
        memberCount: members.length,
        representativeAmountZat,
        totalAmountZat,
        timeSpanSeconds,
      },
      breakdown
    );

    const cluster = {
      clusterHash,
      clusterType: 'BATCH_DESHIELD',
      memberTxids,
      memberCount: members.length,
      totalAmountZat,
      representativeAmountZat,
      firstTxTime,
      lastTxTime,
      timeSpanSeconds,
      confidenceScore,
      warningLevel: getWarningLevel(confidenceScore),
      evidence: {
        model: MODEL_VERSION,
        txids: memberTxids,
        heights,
        times,
        addresses: addressStats.uniqueAddresses,
        addressCount: addressStats.uniqueCount,
        sameAddressRatio: Math.round(addressStats.dominantRatio * 100),
        topAddresses: addressStats.topAddresses,
        perTxRecipientMap: Object.fromEntries(addressStats.perTx),
        breakdown,
        explanation,
      },
    };

    clusters.push(cluster);

  }

  clusters.sort((a, b) => b.confidenceScore - a.confidenceScore || b.firstTxTime - a.firstTxTime);
  return { clusters, since: minTime };
}

function mapEdgeRowToRisk(row) {
  const evidence = row.evidence || {};
  const breakdown = evidence.breakdown || {};

  return {
    shieldTxid: row.src_txid,
    shieldHeight: Number(row.src_block_height),
    shieldTime: Number(row.src_block_time),
    shieldAmount: toZec(row.src_amount_zat),
    shieldPool: row.src_pool,
    shieldAddresses: evidence.srcAddresses || [],
    deshieldTxid: row.dst_txid,
    deshieldHeight: Number(row.dst_block_height),
    deshieldTime: Number(row.dst_block_time),
    deshieldAmount: toZec(row.dst_amount_zat),
    deshieldPool: row.dst_pool,
    deshieldAddresses: evidence.dstAddresses || [],
    timeDelta: formatTimeDelta(Number(row.time_delta_seconds)),
    timeDeltaSeconds: Number(row.time_delta_seconds),
    score: Number(row.confidence_score),
    warningLevel: row.warning_level,
    ambiguityScore: Number(row.ambiguity_score),
    confidenceMargin: Number(row.confidence_margin),
    scoreBreakdown: {
      amountSimilarity: Number(breakdown.amountSimilarity || 0),
      timeProximity: Number(breakdown.timeProximity || 0),
      amountRarity: Number(breakdown.amountRarity || 0),
      weirdAmount: Number(breakdown.weirdAmount || 0),
    },
    evidence: {
      sameAmountSeen: evidence.sameAmountSeen ?? null,
      rivalSources: evidence.rivalSources ?? null,
      rivalExits: evidence.rivalExits ?? null,
      sharedAddress: evidence.sharedAddress ?? null,
    },
  };
}

function mapClusterRowToPattern(row) {
  const evidence = row.evidence || {};
  const breakdown = evidence.breakdown || {};

  return {
    patternType: row.cluster_type,
    clusterHash: row.cluster_hash,
    perTxAmountZec: toZec(row.representative_amount_zat),
    batchCount: Number(row.member_count),
    totalAmountZec: toZec(row.total_amount_zat),
    txids: evidence.txids || row.member_txids || [],
    heights: evidence.heights || [],
    times: evidence.times || [],
    addresses: evidence.addresses || [],
    addressCount: Number(evidence.addressCount || 0),
    sameAddressRatio: Number(evidence.sameAddressRatio || 0),
    firstTime: Number(row.first_tx_time),
    lastTime: Number(row.last_tx_time),
    timeSpanHours: Number((Number(row.time_span_seconds) / 3600).toFixed(1)),
    isRoundNumber: scoreRoundness(toZec(row.representative_amount_zat)) > 0,
    // Naming a source deposit for a group was no better than chance; the fields
    // stay for API compatibility.
    matchingShield: null,
    score: Number(row.confidence_score),
    warningLevel: row.warning_level,
    ambiguityScore: Number(row.ambiguity_score),
    confidenceMargin: Number(row.confidence_margin),
    explanation: evidence.explanation || 'Suspicious batch cluster detected.',
    breakdown: {
      batchCount: breakdown.batchCount || { count: Number(row.member_count), points: 0 },
      roundNumber: {
        amountZec: toZec(row.representative_amount_zat),
        isRound: scoreRoundness(toZec(row.representative_amount_zat)) > 0,
        points: breakdown.amountFingerprint?.roundPoints || 0,
      },
      matchingShield: {
        found: false,
        txid: null,
        points: 0,
      },
      timeClustering: breakdown.timeClustering || { hours: Number((Number(row.time_span_seconds) / 3600).toFixed(1)), points: 0 },
      addressAnalysis: {
        totalAddresses: Number(evidence.addressCount || 0),
        uniqueAddresses: Number(evidence.addressCount || 0),
        sameAddressRatio: Number(evidence.sameAddressRatio || 0),
        topAddresses: evidence.topAddresses || [],
        points: breakdown.recipientCoherence?.points || 0,
      },
      shieldTiming: {
        hoursAfterShield: null,
        points: 0,
      },
    },
  };
}

async function queryPrivacyLinkageEdges(pool, options = {}) {
  const {
    limit = 20,
    offset = 0,
    period = '7d',
    riskLevel = 'ALL',
    minScore = 40,
    sort = 'recent',
    txid = null,
  } = options;

  const periodMap = {
    '24h': 24 * 3600,
    '7d': 7 * 24 * 3600,
    '30d': 30 * 24 * 3600,
    '90d': 90 * 24 * 3600,
  };
  const minTime = Math.floor(Date.now() / 1000) - (periodMap[period] || periodMap['7d']);
  const params = [minTime, minScore];
  const clauses = [
    CURRENT_MODEL,
    `edge_type = 'PAIR_LINK'`,
    `expires_at > NOW()`,
    `dst_block_time > $1`,
    `confidence_score >= $2`,
  ];

  if (riskLevel !== 'ALL') {
    params.push(riskLevel);
    clauses.push(`warning_level = $${params.length}`);
  }

  if (txid) {
    params.push(txid);
    clauses.push(`(src_txid = $${params.length} OR dst_txid = $${params.length})`);
  }

  const orderBy = sort === 'score'
    ? 'confidence_score DESC, dst_block_time DESC'
    : 'dst_block_time DESC, confidence_score DESC';

  params.push(limit, offset);

  const query = `
    SELECT *
    FROM privacy_linkage_edges
    WHERE ${clauses.join(' AND ')}
    ORDER BY ${orderBy}
    LIMIT $${params.length - 1}
    OFFSET $${params.length}
  `;

  const countQuery = `
    SELECT COUNT(*)::int AS total
    FROM privacy_linkage_edges
    WHERE ${clauses.join(' AND ')}
  `;

  const riskCountQuery = `
    SELECT warning_level, COUNT(*)::int AS cnt
    FROM privacy_linkage_edges
    WHERE ${clauses.join(' AND ')}
    GROUP BY warning_level
  `;

  const summaryQuery = `
    SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY time_delta_seconds) AS median_seconds,
           COUNT(*) FILTER (WHERE evidence @> '{"sharedAddress":true}')::int AS shared_address
    FROM privacy_linkage_edges
    WHERE ${clauses.join(' AND ')}
  `;

  const [result, countResult, riskCountResult, summaryResult] = await Promise.all([
    pool.query(query, params),
    pool.query(countQuery, params.slice(0, -2)),
    pool.query(riskCountQuery, params.slice(0, -2)),
    pool.query(summaryQuery, params.slice(0, -2)),
  ]);

  const riskBreakdown = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const row of riskCountResult.rows) {
    riskBreakdown[row.warning_level] = row.cnt;
  }

  const summary = summaryResult.rows[0] || {};
  const transactions = result.rows.map(mapEdgeRowToRisk);
  const total = Number(countResult.rows[0]?.total || 0);
  return {
    transactions,
    pagination: {
      total,
      limit,
      offset,
      returned: transactions.length,
      hasMore: offset + transactions.length < total,
    },
    riskBreakdown,
    medianSeconds: summary.median_seconds == null ? null : Number(summary.median_seconds),
    sharedAddress: summary.shared_address ?? 0,
  };
}

async function queryPrivacyBatchClusters(pool, options = {}) {
  const {
    limit = 20,
    period = '30d',
    riskLevel = 'ALL',
    sort = 'score',
    afterScore = null,
    afterAmount = null,
    minScore = 35,
  } = options;

  const periodMap = {
    '7d': 7 * 24 * 3600,
    '30d': 30 * 24 * 3600,
    '90d': 90 * 24 * 3600,
  };
  const minTime = Math.floor(Date.now() / 1000) - (periodMap[period] || periodMap['30d']);
  const filterParams = [minTime, minScore];
  const clauses = [
    CURRENT_MODEL,
    `expires_at > NOW()`,
    `first_tx_time > $1`,
    `confidence_score >= $2`,
  ];

  if (riskLevel !== 'ALL') {
    filterParams.push(riskLevel);
    clauses.push(`warning_level = $${filterParams.length}`);
  }

  let cursorClause = '';
  const params = [...filterParams];
  if (sort === 'score' && afterScore !== null && afterAmount !== null) {
    params.push(afterScore, Math.round(afterAmount * ZATOSHI));
    cursorClause = `AND (confidence_score < $${params.length - 1} OR (confidence_score = $${params.length - 1} AND representative_amount_zat < $${params.length}))`;
  } else if (sort === 'recent' && afterScore !== null) {
    params.push(afterScore);
    cursorClause = `AND first_tx_time < $${params.length}`;
  }

  params.push(limit + 1);

  const orderBy = sort === 'score'
    ? 'confidence_score DESC, representative_amount_zat DESC'
    : 'first_tx_time DESC, confidence_score DESC';

  const query = `
    SELECT *
    FROM privacy_batch_clusters
    WHERE ${clauses.join(' AND ')}
      ${cursorClause}
    ORDER BY ${orderBy}
    LIMIT $${params.length}
  `;

  const countQuery = `
    SELECT COUNT(*)::int AS total
    FROM privacy_batch_clusters
    WHERE ${clauses.join(' AND ')}
  `;

  const riskCountQuery = `
    SELECT warning_level, COUNT(*)::int AS cnt
    FROM privacy_batch_clusters
    WHERE ${clauses.join(' AND ')}
    GROUP BY warning_level
  `;

  const [result, countResult, riskCountResult] = await Promise.all([
    pool.query(query, params),
    pool.query(countQuery, filterParams),
    pool.query(riskCountQuery, filterParams),
  ]);

  const riskBreakdown = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const row of riskCountResult.rows) {
    riskBreakdown[row.warning_level] = row.cnt;
  }

  const hasMore = result.rows.length > limit;
  const rows = hasMore ? result.rows.slice(0, limit) : result.rows;
  const patterns = rows.map(mapClusterRowToPattern);
  const lastPattern = patterns[patterns.length - 1];

  return {
    patterns,
    pagination: {
      total: Number(countResult.rows[0]?.total || 0),
      returned: patterns.length,
      hasMore,
      nextCursor: hasMore && lastPattern
        ? sort === 'score'
          ? { score: lastPattern.score, amount: lastPattern.perTxAmountZec }
          : { time: lastPattern.firstTime }
        : null,
    },
    riskBreakdown,
  };
}

async function findLinkedTransactions(pool, txid, options = {}) {
  const txResult = await pool.query(
    `
      SELECT ${FLOW_COLUMNS}
      FROM shielded_flows
      WHERE txid = $1
    `,
    [txid]
  );

  if (txResult.rows.length === 0) {
    const txCheck = await pool.query('SELECT txid FROM transactions WHERE txid = $1', [txid]);
    if (txCheck.rows.length === 0) {
      return { error: 'Transaction not found', code: 'TX_NOT_FOUND' };
    }
    return {
      txid,
      flowType: null,
      hasShieldedActivity: false,
      linkedTransactions: [],
      message: 'This transaction has no shielding or deshielding activity',
    };
  }

  const tx = txResult.rows[0];
  const flowType = tx.flow_type;
  const limit = options.limit || 5;

  let edges = [];
  try {
    const edgeQuery = flowType === 'shield'
      ? `
          SELECT *
          FROM privacy_linkage_edges
          WHERE src_txid = $1
            AND edge_type = 'PAIR_LINK'
            AND ${CURRENT_MODEL}
            AND expires_at > NOW()
          ORDER BY confidence_score DESC, dst_block_time DESC
          LIMIT $2
        `
      : `
          SELECT *
          FROM privacy_linkage_edges
          WHERE dst_txid = $1
            AND edge_type = 'PAIR_LINK'
            AND ${CURRENT_MODEL}
            AND expires_at > NOW()
          ORDER BY confidence_score DESC, src_block_time DESC
          LIMIT $2
        `;
    const edgeResult = await pool.query(edgeQuery, [txid, limit]);
    edges = edgeResult.rows;
  } catch (error) {
    if (error.code !== '42P01') throw error;
  }

  if (edges.length === 0) {
    // Newer than the last run, or older than the published period.
    const computed = await computeTransactionLinks(pool, toFlow(tx));
    edges = computed
      .slice(0, limit)
      .map((edge) => ({
        src_txid: edge.srcTxid,
        src_block_height: edge.srcBlockHeight,
        src_block_time: edge.srcBlockTime,
        src_amount_zat: edge.srcAmountZat,
        src_pool: edge.srcPool,
        dst_txid: edge.dstTxid,
        dst_block_height: edge.dstBlockHeight,
        dst_block_time: edge.dstBlockTime,
        dst_amount_zat: edge.dstAmountZat,
        dst_pool: edge.dstPool,
        time_delta_seconds: edge.timeDeltaSeconds,
        confidence_score: edge.confidenceScore,
        warning_level: edge.warningLevel,
        ambiguity_score: edge.ambiguityScore,
        confidence_margin: edge.confidenceMargin,
        evidence: edge.evidence,
      }));
  }

  const linkedTransactions = edges.map((row) => {
    const isShield = flowType === 'shield';
    const linkedTxid = isShield ? row.dst_txid : row.src_txid;
    const linkedFlowType = isShield ? 'deshield' : 'shield';
    const linkedAmountZat = isShield ? Number(row.dst_amount_zat) : Number(row.src_amount_zat);
    const linkedBlockTime = isShield ? Number(row.dst_block_time) : Number(row.src_block_time);
    const evidence = row.evidence || {};
    return {
      txid: linkedTxid,
      flowType: linkedFlowType,
      amount: toZec(linkedAmountZat),
      amountZat: linkedAmountZat,
      blockHeight: isShield ? Number(row.dst_block_height) : Number(row.src_block_height),
      blockTime: linkedBlockTime,
      pool: isShield ? row.dst_pool : row.src_pool,
      timeDelta: formatTimeDelta(isShield ? Number(row.time_delta_seconds) : -Number(row.time_delta_seconds)),
      timeDeltaSeconds: isShield ? Number(row.time_delta_seconds) : -Number(row.time_delta_seconds),
      linkabilityScore: Number(row.confidence_score),
      warningLevel: row.warning_level,
      ambiguityScore: Number(row.ambiguity_score),
      confidenceMargin: Number(row.confidence_margin),
      transparentAddresses: isShield ? (evidence.dstAddresses || []) : (evidence.srcAddresses || []),
      scoreBreakdown: evidence.breakdown || {},
    };
  });

  const highestScore = linkedTransactions[0]?.linkabilityScore || 0;
  const transparentAddresses = await getTransparentAddresses(pool, txid, flowType);

  return {
    txid,
    flowType,
    amount: toZec(tx.amount_zat),
    amountZat: Number(tx.amount_zat),
    blockHeight: Number(tx.block_height),
    blockTime: Number(tx.block_time),
    pool: tx.pool,
    hasShieldedActivity: true,
    transparentAddresses,
    linkedTransactions,
    totalMatches: linkedTransactions.length,
    warningLevel: linkedTransactions.length > 0 ? 'HIGH' : 'LOW',
    highestScore,
    algorithm: LINK_ALGORITHM,
  };
}

async function detectBatchDeshields(pool, options = {}) {
  try {
    const result = await queryPrivacyBatchClusters(pool, {
      limit: options.limit || 50,
      period: `${options.timeWindowDays || 30}d`,
      riskLevel: 'ALL',
      sort: 'score',
      minScore: options.minScore || 35,
    });
    if (result.patterns.length > 0) return result.patterns;
  } catch (error) {
    if (error.code !== '42P01') throw error;
  }

  const { clusters } = await computePrivacyBatchClusters(pool, options);
  return clusters.map((cluster) =>
    mapClusterRowToPattern({
      cluster_hash: cluster.clusterHash,
      cluster_type: cluster.clusterType,
      member_txids: cluster.memberTxids,
      member_count: cluster.memberCount,
      total_amount_zat: cluster.totalAmountZat,
      representative_amount_zat: cluster.representativeAmountZat,
      first_tx_time: cluster.firstTxTime,
      last_tx_time: cluster.lastTxTime,
      time_span_seconds: cluster.timeSpanSeconds,
      confidence_score: cluster.confidenceScore,
      confidence_margin: 0,
      ambiguity_score: 0,
      warning_level: cluster.warningLevel,
      evidence: cluster.evidence,
    })
  );
}

async function detectBatchForShield(pool, shieldTxid) {
  const shieldResult = await pool.query(
    `
      SELECT txid, amount_zat, block_time, block_height
      FROM shielded_flows
      WHERE txid = $1
        AND flow_type = 'shield'
    `,
    [shieldTxid]
  );

  if (shieldResult.rows.length === 0) {
    return { error: 'Shield transaction not found', txid: shieldTxid };
  }

  const shield = shieldResult.rows[0];
  return {
    shieldTxid,
    shieldAmountZec: toZec(shield.amount_zat),
    shieldBlockHeight: Number(shield.block_height),
    shieldBlockTime: Number(shield.block_time),
    // Summed amounts matched impossible (later) deposits as often as real ones,
    // so no withdrawals are attributed to a deposit.
    potentialBatchWithdrawals: [],
    hasBatchPattern: false,
    warningLevel: 'NONE',
  };
}

async function getPrivacyGraph(pool, txid) {
  const edgeResult = await pool.query(
    `
      SELECT *
      FROM privacy_linkage_edges
      WHERE ${CURRENT_MODEL}
        AND expires_at > NOW()
        AND (src_txid = $1 OR dst_txid = $1)
      ORDER BY confidence_score DESC, detected_at DESC
      LIMIT 50
    `,
    [txid]
  );

  const clusterResult = await pool.query(
    `
      SELECT *
      FROM privacy_batch_clusters
      WHERE ${CURRENT_MODEL}
        AND expires_at > NOW()
        AND member_txids @> ARRAY[$1::text]
      ORDER BY confidence_score DESC, detected_at DESC
      LIMIT 20
    `,
    [txid]
  );

  const txNodes = new Map();
  const addressNodes = new Map();
  const graphEdges = [];

  const ensureTxNode = (nodeTxid, label, extra = {}) => {
    if (!txNodes.has(nodeTxid)) {
      txNodes.set(nodeTxid, {
        id: nodeTxid,
        type: 'transaction',
        label,
        ...extra,
      });
    }
  };

  const ensureAddressNode = (address) => {
    if (!addressNodes.has(address)) {
      addressNodes.set(address, {
        id: `address:${address}`,
        type: 'address',
        label: `${address.slice(0, 12)}...${address.slice(-8)}`,
        address,
      });
    }
  };

  for (const row of edgeResult.rows) {
    const evidence = row.evidence || {};
    ensureTxNode(row.src_txid, 'Shield', {
      amountZec: toZec(row.src_amount_zat),
      blockTime: Number(row.src_block_time),
      pool: row.src_pool,
    });
    ensureTxNode(row.dst_txid, 'Deshield', {
      amountZec: toZec(row.dst_amount_zat),
      blockTime: Number(row.dst_block_time),
      pool: row.dst_pool,
    });

    for (const address of evidence.srcAddresses || []) {
      ensureAddressNode(address);
      graphEdges.push({
        id: generateHash(['ADDR_SRC', address, row.src_txid]),
        source: `address:${address}`,
        target: row.src_txid,
        type: 'transparent_input',
        confidence: Number(row.confidence_score),
      });
    }

    for (const address of evidence.dstAddresses || []) {
      ensureAddressNode(address);
      graphEdges.push({
        id: generateHash(['ADDR_DST', row.dst_txid, address]),
        source: row.dst_txid,
        target: `address:${address}`,
        type: 'transparent_output',
        confidence: Number(row.confidence_score),
      });
    }

    graphEdges.push({
      id: row.edge_hash,
      source: row.src_txid,
      target: row.dst_txid,
      type: row.edge_type,
      confidence: Number(row.confidence_score),
      ambiguityScore: Number(row.ambiguity_score),
      label: `${toZec(row.src_amount_zat).toFixed(4)} -> ${toZec(row.dst_amount_zat).toFixed(4)}`,
    });
  }

  const clusters = clusterResult.rows.map(mapClusterRowToPattern);

  return {
    txid,
    nodes: [...txNodes.values(), ...addressNodes.values()],
    edges: graphEdges,
    clusters,
  };
}

module.exports = {
  CONFIG,
  formatTimeDelta,
  getTransparentAddresses,
  computePrivacyLinkageEdges,
  computeTransactionLinks,
  computePrivacyBatchClusters,
  queryPrivacyLinkageEdges,
  queryPrivacyBatchClusters,
  findLinkedTransactions,
  detectBatchDeshields,
  detectBatchForShield,
  getPrivacyGraph,
};
