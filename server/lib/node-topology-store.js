'use strict';

const { isIP } = require('node:net');
const { CHAIN_BLOCK_HASH, CHAIN_PROOF, CENSUS_VERSION } = require('./node-census');
const { GOSSIP_PROVENANCE, MAX_GOSSIP_EDGES, MAX_GOSSIP_AGE_MS } = require('./node-topology');
const { PRIMARY_SOURCES, isCollectorSource, isPrimarySource } = require('./census-vantages');

const UNAVAILABLE_REASON = 'Awaiting fresh chain-qualified gossip provenance';

// null without migration 039; `receipts` tells whether 068 is installed.
async function topologySchema(queryable) {
  const row = (await queryable.query(`
    SELECT to_regclass('topology_gossip_snapshots') AS snapshots,
      to_regclass('topology_gossip_edges') AS edges,
      EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('topology_gossip_snapshots')
        AND attname = 'receipts' AND NOT attisdropped) AS receipts
  `)).rows[0];
  return row?.snapshots && row.edges ? { receipts: row.receipts === true } : null;
}

// Receipts of either layout, so a snapshot written before 068 stays readable.
const ALL_RECEIPTS_SQL = `(
      SELECT collector_source, source_generated_at, advertiser_ip, advertised_ip, observed_at,
        advertiser_handshake_at, advertiser_chain_verified_at, chain_block_hash, chain_proof
      FROM topology_gossip_edges
      UNION ALL
      SELECT held.collector_source, held.generated_at, r.*
      FROM topology_gossip_snapshots held CROSS JOIN LATERAL jsonb_to_recordset(held.receipts)
        AS r(advertiser_ip text, advertised_ip text, observed_at timestamptz, advertiser_handshake_at timestamptz,
          advertiser_chain_verified_at timestamptz, chain_block_hash text, chain_proof text)
    )`;

/**
 * Called by the ingester inside its existing transaction, after validation.
 * Each collector source is replaced independently: a source that was not
 * admitted this run keeps its previous snapshot until the database clock
 * expires it (readers already gate on the same ten-minute bound), while an
 * unconfigured source is removed immediately. An older generation can never
 * replace a newer one, so a delayed or replayed poll cannot rebind receipts.
 */
async function persistTopologySnapshot(client, validated, { configuredSources = PRIMARY_SOURCES } = {}) {
  const schema = await topologySchema(client);
  if (!schema) return false;

  // A replay or duplicate input cannot bind old receipts to a newer generation.
  // Before migration 043 the 039 CHECK admits only direct/tor; writing a
  // regional row would abort the whole census transaction, so skip them.
  const regionalAllowed = (await client.query(`
    SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'topology_gossip_snapshots'::regclass
      AND conname = 'topology_gossip_snapshots_collector_source_vantage') AS allowed
  `)).rows[0]?.allowed === true;
  const snapshots = new Map();
  for (const snapshot of validated.snapshots) {
    if (!isCollectorSource(snapshot.source) || (!regionalAllowed && !isPrimarySource(snapshot.source))) continue;
    const previous = snapshots.get(snapshot.source);
    if (!previous || snapshot.generatedAtMs > previous.generatedAtMs) snapshots.set(snapshot.source, snapshot);
  }
  const configured = [...new Set([...configuredSources, ...snapshots.keys()])].filter(isCollectorSource);
  await client.query(`
    DELETE FROM topology_gossip_snapshots
    WHERE NOT (collector_source = ANY($1::text[]))
      OR generated_at <= NOW() - INTERVAL '10 minutes'
  `, [configured]);

  for (const snapshot of [...snapshots.values()]) {
    const existing = await client.query(`
      SELECT generated_at FROM topology_gossip_snapshots WHERE collector_source = $1 FOR UPDATE
    `, [snapshot.source]);
    const storedAt = existing.rows[0] ? new Date(existing.rows[0].generated_at).getTime() : null;
    if (storedAt !== null && storedAt > snapshot.generatedAtMs) { snapshots.delete(snapshot.source); continue; }
    // The foreign key deletes this source's prior receipts atomically.
    await client.query('DELETE FROM topology_gossip_snapshots WHERE collector_source = $1', [snapshot.source]);
  }

  const edges = new Map();
  for (const edge of validated.edges) {
    if (snapshots.get(edge.collectorSource)?.generatedAtMs !== edge.generatedAtMs) continue;
    const key = `${edge.collectorSource}\n${edge.advertiser}\n${edge.advertised}`;
    const previous = edges.get(key);
    if (!previous || edge.observedAtMs > previous.observedAtMs) edges.set(key, edge);
  }
  const edgesBySource = new Map();
  for (const edge of edges.values()) edgesBySource.set(edge.collectorSource, [...(edgesBySource.get(edge.collectorSource) || []), edge]);
  for (const snapshot of snapshots.values()) {
    const own = edgesBySource.get(snapshot.source) || [];
    const values = [snapshot.source, new Date(snapshot.generatedAtMs), GOSSIP_PROVENANCE, own.length, snapshot.truncated === true];
    if (schema.receipts) values.push(JSON.stringify(own.map(edge => ({
      advertiser_ip: edge.advertiserIp, advertised_ip: edge.advertisedIp, observed_at: new Date(edge.observedAtMs),
      advertiser_handshake_at: new Date(edge.lastVerifiedAtMs), advertiser_chain_verified_at: new Date(edge.chainVerifiedAtMs),
      chain_block_hash: edge.chainBlockHash, chain_proof: edge.chainProof,
    }))));
    await client.query(`
      INSERT INTO topology_gossip_snapshots (collector_source, generated_at, provenance, edge_count, truncated${schema.receipts ? ', receipts' : ''})
      VALUES ($1, $2, $3, $4, $5${schema.receipts ? ', $6' : ''})
    `, values);
  }

  if (edges.size && !schema.receipts) {
    const rows = [...edges.values()];
    await client.query(`
      INSERT INTO topology_gossip_edges (
        collector_source, source_generated_at, advertiser, advertised,
        advertiser_ip, advertised_ip, observed_at, advertiser_handshake_at,
        advertiser_chain_verified_at, chain_block_hash, chain_proof
      ) SELECT * FROM UNNEST(
        $1::text[], $2::timestamptz[], $3::text[], $4::text[], $5::text[],
        $6::text[], $7::timestamptz[], $8::timestamptz[], $9::timestamptz[],
        $10::text[], $11::text[]
      )
    `, [
      rows.map(row => row.collectorSource), rows.map(row => new Date(row.generatedAtMs)),
      rows.map(row => row.advertiser), rows.map(row => row.advertised),
      rows.map(row => row.advertiserIp), rows.map(row => row.advertisedIp),
      rows.map(row => new Date(row.observedAtMs)), rows.map(row => new Date(row.lastVerifiedAtMs)),
      rows.map(row => new Date(row.chainVerifiedAtMs)), rows.map(row => row.chainBlockHash),
      rows.map(row => row.chainProof),
    ]);
  }
  return true;
}

function canonicalIp(value) {
  const family = isIP(typeof value === 'string' ? value : '');
  if (!family || value.includes('%')) return null;
  try {
    return family === 6 ? new URL(`http://[${value}]/`).hostname.slice(1, -1) : value;
  } catch { return null; }
}

/**
 * All identity and proof columns stay private. SQL uses the database clock so
 * an API host clock or stale cache cannot keep expired evidence eligible.
 */
async function readTopologySnapshot(pool, activeRows, now = Date.now()) {
  const nodes = [];
  const idByIp = new Map();
  const qualifiedIps = new Set();
  for (const row of activeRows) {
    const ip = canonicalIp(row.ip);
    if (!ip) continue;
    if (row.census_crawl_qualified === true) qualifiedIps.add(ip);
    if (idByIp.has(ip)) continue;
    idByIp.set(ip, nodes.length);
    nodes.push({ id: nodes.length, reachable: true, client: row.client_impl || null,
      isTor: row.is_tor === true, countryCode: row.country_code || null,
      betweenness: null, closeness: null, degree: null });
  }
  const reachableCount = nodes.length;
  const response = (available, edges = [], observedAt = null, truncated = false, expiresAt = null) => ({
    success: true, censusVersion: CENSUS_VERSION, topologyAvailable: available,
    topologyUnavailableReason: available ? null : UNAVAILABLE_REASON,
    gossipProvenance: available ? GOSSIP_PROVENANCE : null,
    edgeKind: 'advertised-address', directed: true, observedAt, expiresAt, timestamp: now,
    truncated, nodes, edges,
    counts: { total: nodes.length, reachable: reachableCount,
      off: nodes.length - reachableCount, edges: edges.length },
  });
  const schema = await topologySchema(pool);
  if (!schema) return response(false);

  const metadata = await pool.query(`
    SELECT collector_source, generated_at, provenance, edge_count, truncated
    FROM topology_gossip_snapshots
    WHERE provenance = $1 AND generated_at <= NOW()
      AND generated_at > NOW() - INTERVAL '10 minutes'
    ORDER BY generated_at DESC, collector_source
  `, [GOSSIP_PROVENANCE]);
  if (!metadata.rows.length) return response(false);

  // A supported fresh zero-edge snapshot remains an available observation.
  const latest = metadata.rows.reduce((time, row) => Math.max(time, new Date(row.generated_at).getTime()), 0);
  const observedAt = new Date(latest).toISOString();
  // The snapshot is the unit of display. Individual receipts age out on read;
  // letting the oldest one set this clock expired the whole graph within seconds.
  const snapshotExpiresAt = new Date(Math.min(...metadata.rows.map(row => new Date(row.generated_at).getTime() + MAX_GOSSIP_AGE_MS))).toISOString();
  const sourceTruncated = metadata.rows.some(row => row.truncated === true);
  for (const node of nodes) node.degree = 0;
  if (!qualifiedIps.size) return response(true, [], observedAt, sourceTruncated, snapshotExpiresAt);

  const result = await pool.query(`
    SELECT e.advertiser_ip, e.advertised_ip, MAX(e.observed_at) AS observed_at
    FROM ${schema.receipts ? ALL_RECEIPTS_SQL : 'topology_gossip_edges'} e
    JOIN topology_gossip_snapshots s ON s.collector_source = e.collector_source
      AND s.generated_at = e.source_generated_at
    WHERE s.provenance = $1 AND s.generated_at <= NOW()
      AND s.generated_at > NOW() - INTERVAL '10 minutes'
      AND e.chain_block_hash = $2 AND e.chain_proof = $3
      AND e.advertiser_handshake_at <= e.advertiser_chain_verified_at
      AND e.advertiser_chain_verified_at <= e.observed_at
      AND e.observed_at <= e.source_generated_at AND e.observed_at <= NOW()
      AND e.observed_at > NOW() - INTERVAL '10 minutes'
      AND e.advertiser_handshake_at > NOW() - INTERVAL '1 hour'
      AND e.advertiser_chain_verified_at > NOW() - INTERVAL '1 hour'
      AND e.advertiser_chain_verified_at <= NOW()
      AND e.advertiser_ip = ANY($4::text[])
      AND e.advertiser_ip <> e.advertised_ip
    GROUP BY e.advertiser_ip, e.advertised_ip
    ORDER BY observed_at DESC, e.advertiser_ip, e.advertised_ip
    LIMIT $5
  `, [GOSSIP_PROVENANCE, CHAIN_BLOCK_HASH, CHAIN_PROOF, [...qualifiedIps], MAX_GOSSIP_EDGES + 1]);

  const edges = [];
  const seen = new Set();
  let truncated = sourceTruncated;
  for (const row of result.rows) {
    const advertiser = canonicalIp(row.advertiser_ip);
    const advertised = canonicalIp(row.advertised_ip);
    if (!advertiser || !advertised || !qualifiedIps.has(advertiser) || advertiser === advertised) continue;
    const pair = `${advertiser}\n${advertised}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    if (edges.length >= MAX_GOSSIP_EDGES) { truncated = true; break; }
    const source = idByIp.get(advertiser);
    let target = idByIp.get(advertised);
    if (target === undefined) {
      target = nodes.length;
      idByIp.set(advertised, target);
      nodes.push({ id: target, reachable: false, client: null, isTor: false,
        countryCode: null, betweenness: null, closeness: null, degree: 0 });
    }
    edges.push({ source, target });
    nodes[source].degree++;
    nodes[target].degree++;
  }
  return response(true, edges, observedAt, truncated, snapshotExpiresAt);
}

module.exports = { persistTopologySnapshot, readTopologySnapshot };
