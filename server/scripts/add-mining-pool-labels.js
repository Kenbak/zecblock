#!/usr/bin/env node
'use strict';

// Writes official `mining` labels for known pool addresses on one network.
// Coinbase payout addresses come from POOL_BY_ADDRESS (the same map that
// attributes blocks); payout wallets are listed below with their evidence.
// Dry-run by default; --apply writes. Network comes from NETWORK in the API
// .env and must match --network, so mainnet labels never land on testnet.
//
//   node server/scripts/add-mining-pool-labels.js --network=mainnet [--apply]

const path = require('path');
const { POOL_BY_ADDRESS } = require('../api/mining-pools');

// Pool payout wallets: not coinbase recipients. Coinbase outputs can only be
// spent into a shielded pool, so the link is the round trip: every coinbase
// sweep is deshielded to this address for the identical zatoshi amount within
// a few blocks, and the wallet then pays many miners in batches.
const PAYOUT_WALLETS = [
  // 277 of 277 Foundry sweeps from t1SqwR… into Ironwood (blocks 3623k–3663k)
  // came back here 1–6 blocks later, zatoshi-exact; 6,746 of its 6,748
  // receipts since 2026-02-02 are such deshields; 208 payouts to 241 addresses.
  // Also reported as a Foundry address by a community researcher.
  { address: 't3UUFUHRgBMCfzeQk8omyeMjA6wZ2ekr1hQ', name: 'Foundry USA', from: 't1SqwRAAdSig6dE4EBPLonAait219VmkUjP' },
  // 64 of 70 sweeps from t1VTjv… (2Miners primary) came back here, exact;
  // 827 payouts averaging 69 outputs to 2,492 addresses since 2026-07-17.
  { address: 't1RXKfxTGSEZ9F9inDeRE1ja6diTw6QffzN', name: '2Miners', from: 't1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg' },
  // 48 of 48 sweeps from t1QxTH… (2Miners secondary) came back here, exact;
  // 394 payouts to 514 addresses since 2026-07-17.
  { address: 't1WoLtDDDpMSJTfW1aPp2nS3ESFLn2RqJ6j', name: '2Miners', from: 't1QxTHUputbmZRxd3EqP671sLqd6KNBQbXJ' },
];

const HISTORICAL_PAYOUTS = require('./data/historical-pool-payouts.json');

// A label names a pool. Placeholders for unknown miners are not labels.
const UNNAMED = /^(Unidentified|Private Miner)\b/;

function networkOf(address) {
  if (/^t[13]/.test(address)) return 'mainnet';
  if (/^t[m2]/.test(address)) return 'testnet';
  return null;
}

function buildLabels(network) {
  const rows = [];
  for (const [address, pool] of Object.entries(POOL_BY_ADDRESS)) {
    if (pool.isFundingStream || !pool.name || UNNAMED.test(pool.name)) continue;
    if (networkOf(address) !== network) continue;
    rows.push({
      address,
      label: pool.name,
      category: 'mining',
      description: pool.deprecated
        ? `${pool.name} coinbase payout address (no longer used since ${pool.deprecated})`
        : `${pool.name} coinbase payout address`,
      source: 'coinbase-attribution',
    });
  }
  for (const wallet of PAYOUT_WALLETS) {
    if (networkOf(wallet.address) !== network) continue;
    const coinbase = POOL_BY_ADDRESS[wallet.from];
    if (!coinbase || coinbase.name !== wallet.name) throw new Error(`Payout wallet ${wallet.address} does not match its coinbase address`);
    rows.push({
      address: wallet.address,
      label: wallet.name,
      category: 'mining',
      description: `${wallet.name} payout wallet: receives the pool's coinbase back from the shielded pool and pays miners`,
      source: 'coinbase-round-trip',
    });
  }
  // Retired payouts from the all-history coinbase scan (evidence in the file).
  for (const old of HISTORICAL_PAYOUTS.addresses) {
    if (networkOf(old.address) !== network) continue;
    rows.push({
      address: old.address,
      label: old.name,
      category: 'mining',
      description: `${old.name} coinbase payout address (former; last block ${old.lastHeight})`,
      source: 'coinbase-tag-history',
    });
  }
  if (new Set(rows.map(r => r.address)).size !== rows.length) throw new Error('Duplicate address');
  return rows;
}

function options(args) {
  const result = { apply: false, network: null };
  for (const arg of args) {
    if (arg === '--apply') result.apply = true;
    else if (/^--network=(mainnet|testnet)$/.test(arg)) result.network = arg.slice(10);
    else throw new Error('Use --network=mainnet|testnet [--apply]');
  }
  if (!result.network) throw new Error('--network=mainnet|testnet is required');
  return result;
}

async function main() {
  const opts = options(process.argv.slice(2));
  require('dotenv').config({ path: path.join(__dirname, '..', 'api', '.env') });
  if (process.env.NETWORK !== opts.network) throw new Error(`NETWORK is ${process.env.NETWORK || 'unset'}, not ${opts.network}`);
  const rows = buildLabels(opts.network);

  const { Pool } = require('pg');
  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Never overwrite a label from another category (an exchange or fund).
    const { rows: clashes } = await client.query(
      `SELECT address, label, category FROM address_labels WHERE address = ANY($1) AND category <> 'mining'`,
      [rows.map(r => r.address)]);
    for (const c of clashes) console.warn(`skip ${c.address}: already labelled ${c.label} (${c.category})`);
    const skip = new Set(clashes.map(c => c.address));

    let inserted = 0, updated = 0;
    for (const row of rows) {
      if (skip.has(row.address)) continue;
      const result = await client.query(
        `INSERT INTO address_labels (address, label, category, description, verified, source)
         VALUES ($1, $2, $3, $4, true, $5)
         ON CONFLICT (address) DO UPDATE SET
           label = EXCLUDED.label, description = EXCLUDED.description,
           verified = EXCLUDED.verified, source = EXCLUDED.source, updated_at = NOW()
         WHERE address_labels.category = 'mining'
         RETURNING (xmax = 0) AS is_insert`,
        [row.address, row.label, row.category, row.description, row.source]);
      if (result.rows[0]?.is_insert) inserted++; else updated++;
      console.log(`${row.address}  ${row.label}  (${row.source})`);
    }
    if (opts.apply) {
      await client.query('COMMIT');
      console.log(`\n${opts.network}: ${inserted} inserted, ${updated} updated, ${skip.size} skipped`);
    } else {
      await client.query('ROLLBACK');
      console.log(`\nDry run (${opts.network}): would insert ${inserted}, update ${updated}, skip ${skip.size}. Add --apply to write.`);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(err => { console.error('ERROR:', err.message); process.exit(1); });
}

module.exports = { buildLabels, PAYOUT_WALLETS, networkOf };
