const { SOFTWARE_LABELS } = require("../../../lib/mining-software");
const { POOL_BY_ADDRESS, POOL_BY_TAG, getPoolTagSql, isPoolTagSql } = require("../mining-pools");
const { poolTagHeights, unnamedSql, KNOWN_ADDRESSES } = require("./pool-tag-heights");
const pools = [
  ...new Set(
    [...Object.values(POOL_BY_ADDRESS), ...Object.values(POOL_BY_TAG)]
      .filter((p) => p.name && !p.isFundingStream)
      .map((p) => p.name),
  ),
].sort();
class SoftwareQueryError extends Error {
  constructor(message, status = 400, field) {
    super(message);
    this.status = status;
    this.field = field;
  }

  response(summary) {
    if (this.status !== 400) return { success: false, error: 'Mining data temporarily unavailable' };
    const body = { success: false, error: summary };
    if (this.field) body.details = [{ field: this.field, message: this.message }];
    return body;
  }
}

// Only fixed parameter names and validation messages are safe to return.
function invalidFilter(field, message) {
  return new SoftwareQueryError(message, 400, field);
}

function dateDay(value, name) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw invalidFilter(name, `${name} must be a UTC date (YYYY-MM-DD)`);
  const time = Date.parse(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  )
    throw invalidFilter(name, `${name} is not a valid date`);
  return time / 86400000;
}
function tooLarge(name, limit) {
  return invalidFilter(name, `${name} is too large. The highest value allowed is ${limit}.`);
}
function integer(value, name) {
  if (typeof value !== "string" || !/^\d+$/.test(value))
    throw invalidFilter(name, `${name} must be a non-negative block height`);
  if (Number(value) > 2147483647)
    throw tooLarge(name, '2,147,483,647');
  return Number(value);
}
const metricColumns = {
  interval: '(b.timestamp-parent.timestamp)',
  size: 'b.size',
  fees: 'b.total_fees',
  txs: 'b.transaction_count',
};
function metricValue(value, name, fees) {
  if (typeof value === 'string' && (fees ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(value) && Number(value) > (fees ? 21000000 : 2147483647))
    throw tooLarge(name, fees ? '21,000,000 ZEC' : '2,147,483,647');
  if (typeof value !== 'string' || !(fees ? /^\d{1,8}(?:\.\d{1,8})?$/ : /^\d{1,10}$/).test(value))
    throw invalidFilter(name, `${name} must be a non-negative ${fees ? 'ZEC amount with at most 8 decimals' : 'integer'}`);
  if (fees) {
    const [whole, fraction = ''] = value.split('.');
    const zats = BigInt(whole) * 100000000n + BigInt(fraction.padEnd(8, '0'));
    if (zats > 2100000000000000n) throw tooLarge(name, '21,000,000 ZEC');
    return zats.toString();
  }
  return Number(value);
}
function parseBlockFilters(query) {
  const {
    software = "all",
    pool: poolName = "all",
    order = "newest",
    from,
    to,
    min_height,
    max_height,
  } = query;
  if (software !== "all" && !Object.hasOwn(SOFTWARE_LABELS, software))
    throw invalidFilter("software", "Invalid software filter");
  if (
    poolName !== "all" &&
    poolName !== "unattributed" &&
    !pools.includes(poolName)
  )
    throw invalidFilter("pool", "Invalid pool filter");
  if (!["newest", "oldest", ...Object.keys(metricColumns).flatMap(key => [`${key}_asc`, `${key}_desc`])].includes(order))
    throw invalidFilter("order", "Invalid block sort order");
  const start = from ? dateDay(from, "from") * 86400 : null;
  const end = to ? (dateDay(to, "to") + 1) * 86400 : null;
  const min =
    min_height !== undefined && min_height !== ""
      ? integer(min_height, "min_height")
      : null;
  const max =
    max_height !== undefined && max_height !== ""
      ? integer(max_height, "max_height")
      : null;
  if (start !== null && end !== null && start >= end)
    throw invalidFilter("from", "from must not be after to");
  if (min !== null && max !== null && min > max)
    throw invalidFilter("min_height", "min_height must not exceed max_height");
  const metrics = {};
  for (const metric of Object.keys(metricColumns)) {
    for (const bound of ['min', 'max']) {
      const key = `${bound}_${metric}`;
      if (query[key] !== undefined && query[key] !== '') metrics[key] = metricValue(query[key], key, metric === 'fees');
    }
    if (metrics[`min_${metric}`] !== undefined && metrics[`max_${metric}`] !== undefined && BigInt(metrics[`min_${metric}`]) > BigInt(metrics[`max_${metric}`]))
      throw invalidFilter(`min_${metric}`, `min_${metric} must not exceed max_${metric}`);
  }
  return { software, poolName, order, start, end, min, max, metrics };
}
async function requireReady(pool) {
  let result;
  try {
    result = await pool.query(
      "SELECT ready FROM block_software_state WHERE version=1",
    );
  } catch (error) {
    if (error.code === "42P01")
      throw new SoftwareQueryError(
        "Mining software history is not available yet",
        503,
      );
    throw error;
  }
  if (!result.rows[0]?.ready)
    throw new SoftwareQueryError(
      "Mining software history is being indexed",
      503,
    );
}
/**
 * Blocks of one pool. Settled blocks match by payout address or remembered
 * height; newer ones read the coinbase tag. `settledOnly` leaves those out.
 */
function poolClause(poolName, tags, bind, settledOnly = false) {
  const settled = bind(tags.settled);
  if (poolName === "unattributed") {
    const unnamed = unnamedSql(bind(KNOWN_ADDRESSES));
    const old = `b.height<=${settled} AND b.height<>ALL(${bind([...tags.byTag.values()].flat())}::bigint[])`;
    if (settledOnly) return `${unnamed} AND ${old}`;
    return `${unnamed} AND ((${old}) OR (b.height>${settled} AND (${getPoolTagSql('b.coinbase_hex')}) IS NULL))`;
  }
  const addresses = Object.entries(POOL_BY_ADDRESS)
    .filter(([, p]) => !p.isFundingStream && p.name === poolName).map(([a]) => a);
  const byAddress = `b.miner_address=ANY(${bind(addresses)}::text[])`;
  const tag = Object.entries(POOL_BY_TAG).find(([, p]) => p.name === poolName)?.[0];
  const heights = tags.byTag.get(tag);
  const old = heights ? ` OR b.height=ANY(${bind(heights)}::bigint[])` : '';
  if (settledOnly) return `b.height<=${settled} AND (${byAddress}${old})`;
  // Match this pool's addresses even without a tag. Tag fallback only
  // applies when no recognized payout address takes precedence.
  const recent = tag
    ? `${unnamedSql(bind(KNOWN_ADDRESSES))} AND ${isPoolTagSql('b.coinbase_hex', tag)}`
    : 'false';
  return `(${byAddress}${old} OR (b.height>${settled} AND ${recent}))`;
}
/** Settled blocks of a pool do not change, so count them once per load. */
function settledCount(pool, poolName, tags) {
  if (!tags.counts.has(poolName)) {
    const values = [];
    const clause = poolClause(poolName, tags, value => `$${values.push(value)}`, true);
    const pending = pool.query(`SELECT count(*)::int AS count FROM blocks b WHERE ${clause}`, values)
      .then(({ rows }) => rows[0].count);
    tags.counts.set(poolName, pending);
    pending.catch(() => tags.counts.delete(poolName));
  }
  return tags.counts.get(poolName);
}
/** `tags` holds the settled tag heights when a pool is selected, else null. */
function whereFilters(filters, tags) {
  const values = [];
  const clauses = [];
  const bind = (value) => {
    values.push(value);
    return `$${values.length}`;
  };
  // Pool listings start from blocks, which has the payout-address index.
  const row = tags ? 'b' : 's';
  if (filters.software !== "all")
    clauses.push(`s.software=${bind(filters.software)}`);
  if (filters.start !== null)
    clauses.push(`${row}.timestamp>=${bind(filters.start)}`);
  if (filters.end !== null) clauses.push(`${row}.timestamp<${bind(filters.end)}`);
  if (filters.min !== null) clauses.push(`${row}.height>=${bind(filters.min)}`);
  if (filters.max !== null) clauses.push(`${row}.height<=${bind(filters.max)}`);
  if (tags) {
    // Few blocks carry a software marker, so for those reading the tag is
    // quicker than checking every unattributed block against the heights.
    const readTags = filters.poolName === "unattributed" && !["all", "unknown"].includes(filters.software);
    clauses.push(readTags
      ? `${unnamedSql(bind(KNOWN_ADDRESSES))} AND (${getPoolTagSql('b.coinbase_hex')}) IS NULL`
      : poolClause(filters.poolName, tags, bind));
  }
  for (const [metric, column] of Object.entries(metricColumns)) {
    for (const [bound, operator] of [['min', '>='], ['max', '<=']]) {
      const value = filters.metrics?.[`${bound}_${metric}`];
      if (value !== undefined) clauses.push(`${column}${operator}${bind(value)}`);
    }
  }
  return { values, clauses };
}
async function filteredBlocks(pool, filters, { limit, cursor, direction }) {
  await requireReady(pool);
  const tags = filters.poolName === 'all' ? null : await poolTagHeights(pool);
  const row = tags ? 'b' : 's';
  const { values, clauses } = whereFilters(filters, tags);
  const baseWhere = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const hasMetrics = Object.keys(filters.metrics || {}).length > 0;
  const hasInterval = filters.metrics?.min_interval !== undefined || filters.metrics?.max_interval !== undefined;
  const countJoin = hasMetrics ? 'JOIN blocks b USING(height)' : '';
  const parentJoin = hasInterval ? 'LEFT JOIN blocks parent ON parent.height=b.height-1' : '';
  let countSql = `SELECT count(*)::int AS count FROM block_software s ${countJoin} ${parentJoin} ${baseWhere}`;
  if (
    filters.poolName === "all" &&
    !hasMetrics &&
    filters.min === null &&
    filters.max === null
  ) {
    // Whole UTC-day ranges can count the small reorg-aware aggregate, not blocks.
    const dailyWhere = clauses.map((clause) =>
      clause
        .replace("s.software", "software")
        .replace(/s.timestamp([<>]=?)(\$\d+)/, "day$1($2::bigint/86400)"),
    );
    countSql = `SELECT COALESCE(sum(blocks),0)::int AS count FROM block_software_daily ${dailyWhere.length ? `WHERE ${dailyWhere.join(" AND ")}` : ""}`;
  }
  // Join the software row only to filter on it; the page adds it afterwards.
  const poolSource = filters.software === 'all' ? 'blocks b' : 'blocks b JOIN block_software s USING(height)';
  const onlyPool = Boolean(tags) && !hasMetrics && filters.software === 'all'
    && [filters.start, filters.end, filters.min, filters.max].every(value => value === null);
  if (tags) {
    countSql = `SELECT count(*)::int AS count FROM ${poolSource} ${parentJoin} ${baseWhere}`;
    if (onlyPool) {
      values.push(await settledCount(pool, filters.poolName, tags));
      countSql = `SELECT $${values.length}::int+count(*)::int AS count FROM blocks b ${baseWhere} AND b.height>${tags.settled}`;
    }
  }
  const sortMetric = Object.keys(metricColumns).find(key => filters.order.startsWith(`${key}_`));
  const ascending = filters.order === "oldest" || filters.order.endsWith('_asc');
  // Keep unavailable values last in either direction; height breaks metric ties.
  const sortExpression = sortMetric ? `COALESCE(${metricColumns[sortMetric]},'${ascending ? '9223372036854775807' : '-9223372036854775808'}'::bigint)` : `${row}.height`;
  const displayOrder = `${sortMetric ? '_sort ' + (ascending ? 'ASC' : 'DESC') + ',' : ''}height ${ascending ? 'ASC' : 'DESC'}`;
  let anchorCte = '';
  let anchorCheck = 'true';
  const backwards = direction === "prev";
  const scanAscending = ascending !== backwards;
  if (cursor !== null) {
    values.push(cursor);
    if (sortMetric) {
      anchorCte = `anchor AS (SELECT ${sortExpression} AS value FROM blocks b LEFT JOIN blocks parent ON parent.height=b.height-1 WHERE b.height=$${values.length}),`;
      anchorCheck = 'EXISTS(SELECT 1 FROM anchor)';
      clauses.push(`(${sortExpression},${row}.height) ${scanAscending ? '>' : '<'} ((SELECT value FROM anchor),$${values.length})`);
    } else clauses.push(`${row}.height ${scanAscending ? ">" : "<"} $${values.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const scanOrder = scanAscending ? 'ASC' : 'DESC';
  const pickParent = hasInterval || sortMetric === 'interval' ? 'LEFT JOIN blocks parent ON parent.height=b.height-1' : '';
  // "+0" sorts the matching blocks instead of walking the whole chain in height
  // order, which is slow when they start late or stop early. Unattributed blocks
  // are everywhere, so there the walk ends at once unless a date rules it out.
  const walkChain = filters.poolName === 'unattributed' && filters.start === null && filters.end === null;
  const pickOrder = sortMetric ? sortExpression : walkChain ? 'b.height' : 'b.height+0';
  // Sorting filtered unattributed blocks reads them all, so count them in the
  // same pass. The cursor narrows the page, never the count.
  const matchOnce = filters.poolName === 'unattributed' && Boolean(sortMetric) && !onlyPool;
  const matchedCte = matchOnce ? `matched AS MATERIALIZED (
    SELECT b.height,${sortExpression} AS _sort FROM ${poolSource} ${pickParent} ${baseWhere}
  ), ` : '';
  if (matchOnce) countSql = 'SELECT count(*)::int AS count FROM matched';
  // For a pool, pick the page's blocks first and look up the rest only for them.
  const picked = matchOnce
    ? `SELECT height FROM matched ${cursor === null ? '' : `WHERE (_sort,height) ${scanAscending ? '>' : '<'} ((SELECT value FROM anchor),$${values.length})`}
      ORDER BY _sort ${scanOrder},height ${scanOrder} LIMIT $${values.length + 1}`
    : `SELECT b.height FROM ${poolSource} ${pickParent}
      ${where} ORDER BY ${pickOrder} ${scanOrder},b.height ${scanOrder} LIMIT $${values.length + 1}`;
  const pageSource = tags ? `(${picked}) picked
    JOIN blocks b USING(height) JOIN block_software s USING(height) LEFT JOIN blocks parent ON parent.height=b.height-1`
    : `block_software s JOIN blocks b USING(height) LEFT JOIN blocks parent ON parent.height=b.height-1
    ${where} ORDER BY ${sortExpression} ${scanOrder},s.height ${scanOrder} LIMIT $${values.length + 1}`;
  // The count and page use one snapshot. Parent lookup uses the unfiltered chain.
  const result = await pool.query(
    `WITH ${anchorCte}${matchedCte}total AS (
    ${countSql}
  ), page AS (
    SELECT b.height,b.hash,b.timestamp,b.transaction_count,b.size,b.difficulty,b.miner_address,b.coinbase_hex,b.total_fees,
      s.software,(b.timestamp-parent.timestamp)::int AS "intervalSeconds",${sortExpression} AS _sort
    FROM ${pageSource}
  ) SELECT ${anchorCheck} AS anchor_available,total.count, COALESCE((SELECT json_agg(page ORDER BY ${displayOrder}) FROM page),'[]'::json) AS blocks FROM total`,
    [...values, limit],
  );
  if (!result.rows[0].anchor_available) throw invalidFilter('cursor', 'The cursor block is no longer available; restart pagination.');
  const rows = result.rows[0].blocks.map(({_sort, ...block}) => block);
  return {
    success: true,
    blocks: rows,
    pagination: {
      total: result.rows[0].count,
      limit,
      hasNext: rows.length === limit,
      hasPrev: cursor !== null,
      nextCursor: rows.at(-1)?.height ?? null,
      prevCursor: rows[0]?.height ?? null,
    },
  };
}
const isoDay = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
async function softwareHistory(pool, query, now = Date.now()) {
  const { period = "30d", from, to, bucket = "auto" } = query;
  if (
    ![
      "7d",
      "30d",
      "90d",
      "1y",
      "all",
      "custom",
      "since-zebra",
      "since-zakura",
    ].includes(period)
  )
    throw invalidFilter("period", "Invalid period");
  if (!["auto", "day", "week"].includes(bucket))
    throw invalidFilter("bucket", "bucket must be auto, day or week");
  if (period !== "custom" && (from !== undefined || to !== undefined))
    throw invalidFilter("from", "from and to require period=custom");
  const customStart = period === "custom" ? dateDay(from, "from") : null;
  const customEnd = period === "custom" ? dateDay(to, "to") : null;
  if (customStart !== null && customStart > customEnd)
    throw invalidFilter("from", "from must not be after to");
  await requireReady(pool);
  const firsts = await pool.query(
    `SELECT software, (SELECT min(timestamp) FROM block_software s WHERE s.software=categories.software) AS timestamp
    FROM unnest($1::text[]) AS categories(software)`,
    [Object.keys(SOFTWARE_LABELS)],
  );
  const observed = Object.fromEntries(
    firsts.rows.map((r) => [
      r.software,
      r.timestamp === null ? null : Number(r.timestamp),
    ]),
  );
  const bounds =
    await pool.query(`SELECT (SELECT min(height) FROM block_software) AS first_height,(SELECT max(height) FROM block_software) AS last_height,
    (SELECT min(timestamp) FROM block_software) AS first_time,(SELECT max(timestamp) FROM block_software) AS last_time`);
  const b = bounds.rows[0];
  const today = Math.floor(now / 86400000);
  const end = customEnd ?? today;
  let start =
    customStart ??
    (period === "all"
      ? Math.floor(Number(b.first_time ?? now / 1000) / 86400)
      : end - ({ "7d": 7, "30d": 30, "90d": 90, "1y": 365 }[period] ?? 30) + 1);
  if (period.startsWith("since-"))
    start =
      observed[period.slice(6)] === null
        ? end + 1
        : Math.floor(observed[period.slice(6)] / 86400);
  const resolution =
    bucket === "auto" ? (end - start > 120 ? "week" : "day") : bucket;
  if ((end - start) / (resolution === "week" ? 7 : 1) > 6000)
    throw invalidFilter("from", "Requested range exceeds 6000 chart buckets; use weekly buckets");
  const grouped = await pool.query(
    `SELECT day,software,blocks FROM block_software_daily WHERE day >= $1 AND day <= $2 AND blocks>0 ORDER BY day,software`,
    [start, end],
  );
  const totals = Object.fromEntries(
    Object.keys(SOFTWARE_LABELS).map((k) => [k, 0]),
  );
  const history = new Map();
  for (const row of grouped.rows) {
    const day =
      resolution === "week" ? Math.floor((row.day + 3) / 7) * 7 - 3 : row.day;
    const point = history.get(day) || {
      date: isoDay(day),
      total: 0,
      counts: Object.fromEntries(Object.keys(totals).map((k) => [k, 0])),
    };
    const count = Number(row.blocks);
    totals[row.software] += count;
    point.counts[row.software] += count;
    point.total += count;
    history.set(day, point);
  }
  const total = Object.values(totals).reduce((a, b) => a + b, 0);
  const step = resolution === "week" ? 7 : 1;
  const firstBucket =
    resolution === "week" ? Math.floor((start + 3) / 7) * 7 - 3 : start;
  const points = [];
  for (let day = firstBucket; day <= end; day += step)
    points.push(
      history.get(day) || { date: isoDay(day), total: 0, counts: null },
    );
  return {
    success: true,
    classifierVersion: 1,
    period,
    bucket: resolution,
    from: start <= end ? isoDay(start) : null,
    to: isoDay(end),
    totalBlocks: total,
    categories: Object.entries(totals).map(([software, blocks]) => ({
      software,
      label: SOFTWARE_LABELS[software],
      blocks,
      share: total ? blocks / total : null,
      firstObserved: observed[software],
    })),
    history: points,
    coverage: {
      firstHeight: b.first_height,
      lastHeight: b.last_height,
      firstTimestamp: b.first_time === null ? null : Number(b.first_time),
      lastTimestamp: b.last_time === null ? null : Number(b.last_time),
      coinbaseAvailableBlocks: total - totals.missing,
    },
    pools,
    notes:
      "Self-reported coinbase markers, not authenticated client identity. Unmarked, conflicting and unavailable observations remain in the denominator. Earlier unmarked blocks do not establish zero software usage.",
  };
}
module.exports = {
  parseBlockFilters,
  filteredBlocks,
  softwareHistory,
  SoftwareQueryError,
  pools,
};
