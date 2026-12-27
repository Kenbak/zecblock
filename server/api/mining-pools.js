/**
 * Mining Pool Attribution
 *
 * Maps known coinbase payout addresses to mining pool identities.
 * Sources: Zcashinfo.com labels, coinbase tag analysis, Shawn Murphy's peer analysis,
 * AiCoin on-chain article (confirmed addresses), 2Miners documentation,
 * zecminingpool.com network dashboard cross-reference (Oct 2026).
 * Last audited: 2026-10-10 (live reference feed + canonical node coinbases).
 */

const POOL_BY_ADDRESS = {
  // --- ViaBTC ---
  // ~35% hashrate (Aug 2026). No distinctive coinbase tag (just version bytes).
  // Confirmed via zecminingpool.com cross-reference: this address mines 34.6%
  // of blocks in 1-week window, matching ViaBTC's reported share exactly.
  // Previous note said "NOT ViaBTC" — that was incorrect; ViaBTC rotated to
  // this address around Jun 15 when their old address (t1at7nV...) stopped.
  't1MKn34KBa8Xh4g8qU8psibBXvURafphVn7': {
    name: 'ViaBTC',
    url: 'https://www.viabtc.com',
    region: 'US/CN',
  },
  // ViaBTC old address (AiCoin confirmed "t1at7nV...received 1.73M ZEC total")
  't1at7nVNsv6taLRrNRvnQdtfLNRDfsGc3Ak': {
    name: 'ViaBTC',
    url: 'https://www.viabtc.com',
    region: 'US/CN',
    deprecated: '2026-06-22',
  },

  // --- ViaBTC-Solo ---
  // ~7% hashrate (Aug 2026). ViaBTC's solo mining service.
  // Previously mislabeled as NiceHash — corrected via zecminingpool.com cross-reference.
  // Same company as ViaBTC: the label stays distinct, the operator is shared
  // so concentration figures count the company once.
  't1SEgZvXCu3ceE42qrq5pCeSq7HbLjX8NJv': {
    name: 'ViaBTC-Solo',
    operator: 'ViaBTC',
    url: 'https://www.viabtc.com',
    region: 'US/CN',
  },

  // --- F2Pool ---
  // Coinbase tag: "Mined by [username]"
  // Source: Zcashinfo.com, AiCoin on-chain analysis
  't1PEp2GJLSdhDfCKqc2J211WKDUS1NfoQNy': {
    name: 'F2Pool',
    url: 'https://f2pool.com',
    region: 'HK',
  },

  // --- Foundry USA Pool ---
  // Coinbase tag: "Foundry Zcash Pool #PrivacyMatt..."
  // Source: Zcashinfo.com, AiCoin on-chain analysis (confirmed address)
  't1SqwRAAdSig6dE4EBPLonAait219VmkUjP': {
    name: 'Foundry USA',
    url: 'https://foundrydigital.com',
    region: 'US',
  },
  // Official testnet: live reference + Foundry tag and payout in node block 4484946.
  'tmTwLU5Y855hfBZ25ZaWuTvcrqjrCMFAZR9': {
    name: 'Foundry USA',
    url: 'https://foundrydigital.com',
    region: null,
  },

  // --- Luxor ---
  // Coinbase tag: "/Mined by Luxor/"
  // Current payout since block 3524453; node coinbases at 3524453 and 3544044
  // carry the same "/Mined by Luxor/" bytes as the previous address.
  't1TVdjqU1APVQmCRRnzbqfjz6wR2qtBnnoc': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
  },
  // Second payout, alternating with t1TVdj…: 2,246 blocks 3560856–3644782
  // (2026-12-05), every one tagged "/Mined by Luxor/"; pool.zecminingpool.com
  // /network independently labels them Luxor.
  't3QCnVBcbYLdSUtXt8WSDArZa3B5yU8xGne': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
  },
  // Further payouts from block 3679862, alternating with t1TVdj… and t3QCnV…;
  // every block tagged "/Mined by Luxor/" (audited 2026-12-23: t1WN3D… 2,167
  // blocks 3679862–3707425, t1eBqY… 234 blocks 3691887–3707428, t3N9jX… 186
  // blocks 3688272–3691744; 2,587 of 2,587 tagged).
  't1WN3DCMb4C8iqCCD9QVD2M5CXSCrjz4eJp': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
  },
  't1eBqYCsTZnMFEZ5qCKRU57T2gGkG4wGiu4': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
  },
  't3N9jXLd6pQsPcSjG99MmfhUVqMd3WTzdQW': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
  },
  // Its predecessor: 102 blocks 3534178–3560324, all "/Mined by Luxor/".
  't3Zzv9DB7vHkpTUBHAf3KewPCqH8cqaaAui': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
    deprecated: '2026-11-11',
  },
  // Short-lived payouts between t1XQZd… and t1TVdj…, every block tagged
  // "/Mined by Luxor/": 18 blocks 3522966–3523045 and 181 blocks
  // 3523047–3524433 (node coinbases, audited 2026-12-11).
  't1WGogZ7jnRDpN6ZcaiKyknDBSXwfddg8ZX': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
    deprecated: '2026-10-19',
  },
  't1Zdu26WGAzCJR1waaTUNMRx57nHbwdjTd2': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
    deprecated: '2026-10-20',
  },
  // Official testnet: coinbase "/Mined by Luxor - Powered by LuxOS - tag from
  // cfg/" on its 4,236 blocks 4697561–4708453.
  'tmUiioWYnSpmCdViy8EoVfgyT171soTZksh': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: null,
  },
  // Previous payout (last block 3522962, same coinbase tag).
  // Source: Shawn Murphy peer analysis (IP: 15.204.182.52, Reston VA)
  't1XQZdZMnzXBcL8yx2PR27dSNrqctgwLgux': {
    name: 'Luxor',
    url: 'https://luxor.tech',
    region: 'US',
    deprecated: '2026-10-19',
  },

  // Live network feed and coinbase "mined by KuPool" (block 3512788).
  't1Y2tYgDJnH4m1uQPDXxvXQSh1Jbun3AP22': {
    name: 'KuPool',
    url: 'https://kupool.com',
    region: null,
  },

  // Official testnet: coinbase "mined by KuPool" (latest block 4712268).
  'tm9iMLAuYMzJ6jtFLcA7rzUmfreGuKvr7Ma': {
    name: 'KuPool',
    url: 'https://kupool.com',
    region: null,
  },

  // Live network feed and /molepool.com/ coinbase (block 3511796).
  't1MqmXugaf5VSQvAVBhshK28S2kW762kNNH': {
    name: 'Molepool',
    url: 'https://zec.molepool.com',
    region: null,
  },

  // --- 2Miners ---
  // Coinbase tag: "2Miners https://2miners.com"
  // Current primary address (confirmed by coinbase tag, Aug 2026)
  't1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg': {
    name: '2Miners',
    url: 'https://2miners.com',
    region: 'EU',
  },
  // 2Miners secondary address (same coinbase tag, low volume)
  't1QxTHUputbmZRxd3EqP671sLqd6KNBQbXJ': {
    name: '2Miners',
    url: 'https://2miners.com',
    region: 'EU',
  },
  // 2Miners old address (deprecated, confirmed by coinbase tag + 2Miners documentation)
  't1fu6KgYtHEXk2ZhTpM1XD7jbnSmW6wokDM': {
    name: '2Miners',
    url: 'https://2miners.com',
    region: 'EU',
    deprecated: '2026-07',
  },
  't1bnxtY7aLCjWx9Ru1YcGwRWch3eEWUFK7u': {
    name: '2Miners',
    url: 'https://2miners.com',
    region: 'EU',
    deprecated: '2026-06-02',
  },

  // --- NiceHash ---
  // Coinbase tag: "/NiceHash/"
  // Sluicey is a separate shielded-payout pool; its coinbase tag is handled
  // independently below and must not be attributed to NiceHash.
  't1eBv4a3wBhVaFgWYjXrFYTU7pruCWaBpLW': {
    name: 'NiceHash',
    url: 'https://www.nicehash.com',
    region: null,
  },
  // Official testnet: both carry the "/NiceHash/" coinbase tag
  // (2,741 blocks to 4714040 and 108 blocks to 4688208).
  'tmBMpyrB9N6CFKPuHHLA6FSVZv7z7DtYUo9': {
    name: 'NiceHash',
    url: 'https://www.nicehash.com',
    region: null,
  },
  'tmBsvZgfUZomYt3kCfGp1NcJFChD1CSMDez': {
    name: 'NiceHash',
    url: 'https://www.nicehash.com',
    region: null,
  },

  // --- PointSixPool ---
  // Coinbase tag: "Mined by PointSixPool | pointsixpool.com" (issue #409).
  // Every block paid here carries the tag (blocks 3610583, 3633643).
  't1Qz3XJarqkNBhTwvNAjEWUK142YsYgHPpD': {
    name: 'PointSixPool',
    url: 'https://pointsixpool.com',
    region: 'EU',
  },

  // --- SupaPool ---
  // Solo pool, 1% fee (issue #519). Coinbase tag "supapool.xyz" after the
  // Zebra marker. Each block pays the finder's own address and 1% of the
  // miner reward to this fee address (blocks 3676788, 3677514, 3688492), so
  // POOL_BY_TAG names most of its blocks. This address is the largest output
  // only when the pool itself found the block: 3662439 and 3667606, both tagged.
  't1YSX1LYDGQc64LqS67HhbXVAepDjTZLmxD': {
    name: 'SupaPool',
    url: 'https://supapool.xyz',
    region: null,
  },

  // --- AntPool ---
  // Coinbase tag: "." (minimal single dot)
  // Source: Confirmed via coinbase tag matching against network monitoring
  't1L2b66MXbgpVMXDfUa94GCBFAN4dCxGohM': {
    name: 'AntPool',
    url: 'https://www.antpool.com',
    region: 'JP',
  },
  't1ZVi2YGk98tEGYcNpXYnJFWCoLG2oYwv3J': {
    name: 'AntPool',
    url: 'https://www.antpool.com',
    region: 'JP',
    deprecated: '2026-06-15',
  },

  // --- Kryptex ---
  // Current address (confirmed via zecminingpool.com cross-reference, Aug 2026).
  // Previously mislabeled as Poolin — corrected.
  't1e6hceYHkzCbwcwGZzKeMfXXW7x7gr19Cw': {
    name: 'Kryptex',
    url: 'https://www.kryptex.com',
    region: 'EU',
  },
  // Kryptex old address
  't1Mofe2EigYNfgqSTPbK4k1iJTxyCEEQCEC': {
    name: 'Kryptex',
    url: 'https://www.kryptex.com',
    region: 'EU',
    deprecated: '2026-07',
  },

  // --- ZEC Mining Pool ---
  // Coinbase tag: "🌸zecminingpool.com" (Zakura client)
  't1Uo7EN1A3GN29UjQJbUFYvrhxQd6Gt7qdA': {
    name: 'ZEC Mining Pool',
    url: 'https://zecminingpool.com',
    region: null,
  },

  // --- Mining Dutch ---
  // Current payout: live reference mapping, node-confirmed block 3512289.
  // The software-only coinbase marker does not independently name this pool.
  't1cQA9Rxn31tqHcgZzydrpDjgsQGmjpBgpB': {
    name: 'Mining Dutch',
    url: 'https://www.mining-dutch.nl',
    region: null,
  },
  // Historical Binance payout, not Mining Dutch. ZcashInfo's explicit
  // /api/v1/mining/pools/binance known_addresses registry lists this address;
  // node coinbases at 3372741 and 3405273 confirm the payout address.
  // Identity authority is the external registry, not the unmarked coinbase.
  't1egMFNkP7EfkK25y8s4GeiMkEGnqcMnTb1': {
    name: 'Binance Pool',
    url: 'https://pool.binance.com',
    region: null,
  },

  // t1Na7ykQ6vE4CbxBPuUDUQx5n6aEWXu1VQq was labeled Binance Pool
  // in commit 336808e (June 24), with only "Small consistent miner" as evidence.
  // Both live reference and ZcashInfo's recent/earliest sampled blocks leave it
  // unidentified. Keep unattributed until ownership is corroborated;
  // an empty tag is not evidence of Binance.

  // --- Print Crypto ---
  // Every block from this payout carries the coinbase tag "/Print Crypto/",
  // from its first block 3547300 through 3599314 (245 blocks to 22 Nov 2026).
  // zcashmining.net attributes the same 110 seven-day blocks to "printcrypto".
  't1W9ciLkpeRiXt8VXhcbyrppa3Un7Ka3n8t': {
    name: 'Print Crypto',
    url: null,
    region: null,
  },

  // --- MySoloPool ---
  // Corroborated by block 3479731 (address + Mysolopool.com tag) and
  // 3431985 (same payout address before the tag was set). PR #72 / issue #73.
  't1Yw8NGbPDs7fgpxzJ8gzCgurAQ8GFQBkk2': {
    name: 'MySoloPool',
    url: 'https://zcash.mysolopool.com',
    region: null,
  },

  // --- Unidentified / inactive ---
  // Consistent ~7% hashrate, stopped Jun 15. No coinbase tag to confirm identity.
  't1K79TgQbqu74d6rBmsMu2oFEXEwAmdYiT7': {
    name: 'Unidentified #5',
    url: null,
    region: null,
    deprecated: '2026-06-15',
  },
  // ~2% hashrate, no coinbase tag (just Zebra version marker).
  // zecminingpool.com labels as "Private Miner B". Previously mislabeled as Solopool.
  't1fpcZ2Dbwn4oj35oWBTUhtmUciSq7HG7LU': {
    name: 'Private Miner B',
    url: null,
    region: null,
  },

  // --- Funding stream (not a pool) ---
  // ZIP-207 funding-stream payout address, not a miner. blocks.miner_address
  // (written by the indexer) can still end up pointing here on blocks where
  // the actual miner reward is deposited entirely into a shielded pool and
  // this is the only transparent coinbase output left — isFundingStream lets
  // callers detect and correctly relabel that case instead of showing "Miner".
  // A coinbase tag alone does not establish the miner identity. Never return
  // a funding-stream recipient as a mining pool.
  't3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow': {
    name: 'FPF / Zcash Community Grants',
    url: null,
    region: null,
    isFundingStream: true,
  },

  // Mainnet FPF/ZCG funding-stream address (FS_FPF_ZCG_H3, ZIP 214 Revision 3
  // via ZIP 2008), first paid at height 3,612,390 per getblocksubsidy. Before the indexer's largest-output
  // rule, blocks with a shielded miner payout stored it as miner_address.
  't1MkHnkxVjNpNbCrSs3AJ8J7ZSp6NTYiUcG': {
    name: null,
    url: null,
    region: null,
    isFundingStream: true,
  },
  // NU6.1 one-time lockbox disbursement recipients: ten 7,875-ZEC/TAZ outputs
  // in the coinbase of mainnet 3,146,400 and testnet 3,536,500.
  't3ev37Q2uL1sfTsiJQJiWJoFzQpDhmnUwYo': {
    name: null,
    url: null,
    region: null,
    isFundingStream: true,
  },
  't2RnBRiqrN1nW4ecZs1Fj3WWjNdnSs4kiX8': {
    name: null,
    url: null,
    region: null,
    isFundingStream: true,
  },

  // --- Testnet Funding Streams ---
  // ZIP-214 testnet FPF / Zcash Community Grants funding-stream address,
  // used for all post-NU6 and post-NU6.1 address slots. This is distinct
  // from the deferred-development lockbox, which has no output address.
  // Source: https://zips.z.cash/zip-0214 (Testnet Recipients, Revision 1+2)
  't2HifwjUj9uyxr9bknR8LFuQbc98c3vkXtu': {
    // This metadata prevents the recipient being treated as a miner, but must
    // not produce a miner-pool label in block-list responses.
    name: null,
    url: null,
    region: null,
    isFundingStream: true,
  },
};

// Public pool markers identify the pool, never the shielded payout recipient.
// Sluicey: https://sluicey.xyz/ and reported block 3480541.
// MySoloPool: https://zcash.mysolopool.com and block 3479731 (PR #72).
const POOL_BY_TAG = {
  mysolopool: { name: 'MySoloPool', url: 'https://zcash.mysolopool.com', region: null, attribution: 'coinbase-tag' },
  sluicey: { name: 'Sluicey Pool', url: 'https://sluicey.xyz/', region: null, attribution: 'coinbase-tag' },
  kupool: { name: 'KuPool', url: 'https://kupool.com', region: null, attribution: 'coinbase-tag' },
  molepool: { name: 'Molepool', url: 'https://zec.molepool.com', region: null, attribution: 'coinbase-tag' },
  zecminingpool: { name: 'ZEC Mining Pool', url: 'https://zecminingpool.com', region: null, attribution: 'coinbase-tag' },
  foundry: { name: 'Foundry USA', url: 'https://foundrydigital.com', region: null, attribution: 'coinbase-tag' },
  luxor: { name: 'Luxor', url: 'https://luxor.tech', region: null, attribution: 'coinbase-tag' },
  printcrypto: { name: 'Print Crypto', url: null, region: null, attribution: 'coinbase-tag' },
  // Solo service: each block pays the finder's own address, so only the tag
  // names it (blocks 3585906, 3587184, 3592285).
  minersscience: { name: 'miners.science', url: null, region: null, attribution: 'coinbase-tag' },
  pointsixpool: { name: 'PointSixPool', url: 'https://pointsixpool.com', region: 'EU', attribution: 'coinbase-tag' },
  // Solo pool: finders are paid directly, so the tag names most blocks
  // (".🦓.supapool.xyz" at 3662439-3677514, "🦓: supapool.xyz" at 3688492).
  supapool: { name: 'SupaPool', url: 'https://supapool.xyz', region: null, attribution: 'coinbase-tag' },
  // NiceHash: every block at its transparent payout carries "/NiceHash/"
  // (385 of 385, 2026-11-22..12-21); from block 3683353 blocks with the same
  // tag also pay shielded (128 in that window), so only the tag names them.
  nicehash: { name: 'NiceHash', url: 'https://www.nicehash.com', region: null, attribution: 'coinbase-tag' },
  // ZEC-UAE: all 52 blocks with this tag (3664810-3720317, 2026-12-11..12-27)
  // pay shielded. No public site found, so the name is the tag's own claim.
  zecuae: { name: 'ZEC-UAE', url: null, region: null, attribution: 'coinbase-tag' },
  // Public testnet pool with shielded payouts, so only the tag names it
  // (Zakura "🌸: tazminer.com", testnet blocks 4732690-4733104).
  tazminer: { name: 'TazMiner', url: 'https://pool.tazminer.com/', region: null, attribution: 'coinbase-tag' },
};
// One ordered pattern registry keeps SQL filters and JS labels identical.
// Match complete observed markers, not generic worker text or software emoji.
const TAG_PATTERNS = Object.entries({
  sluicey: 'Get Sluicey Yall sluicey.xyz',
  mysolopool: 'Mysolopool.com',
  kupool: 'mined by KuPool',
  molepool: '/molepool.com/',
  zecminingpool: 'zecminingpool.com',
  foundry: 'Foundry Zcash Pool #PrivacyMatters',
  luxor: '/Mined by Luxor/',
  printcrypto: '/Print Crypto/',
  minersscience: '/miners.science/',
  pointsixpool: 'Mined by PointSixPool | pointsixpool.com',
  supapool: 'supapool.xyz',
  nicehash: '/NiceHash/',
  zecuae: '/ZEC-UAE/',
  tazminer: 'tazminer.com',
}).map(([tag, marker]) => {
  const hex = Buffer.from(marker).toString('hex');
  return [tag, `^(?:[0-9a-f]{2})*${hex}(?:[0-9a-f]{2})*$`, hex];
});
function getPoolTag(coinbaseHex) {
  if (typeof coinbaseHex !== 'string') return null;
  for (const [tag, pattern] of TAG_PATTERNS) {
    if (new RegExp(pattern, 'i').test(coinbaseHex)) return tag;
  }
  return null;
}
// A plain substring search rules out almost every block far more cheaply than
// the byte-aligned regex, which still decides whenever the marker is present.
const containsMarkerSql = (column, hex) => `lower(${column}) LIKE '%${hex}%'`;
// Identifiers are internal call-site constants, never request input.
function getPoolTagSql(column = 'coinbase_hex') {
  if (!/^[a-z_]+(?:\.[a-z_]+)?$/.test(column)) throw new Error('Invalid coinbase SQL column');
  return `CASE ${TAG_PATTERNS.map(([tag, pattern, hex]) => `WHEN ${containsMarkerSql(column, hex)} AND ${column} ~* '${pattern}' THEN '${tag}'`).join(' ')} ELSE NULL END`;
}
/** True when `tag` is the block's pool tag. Checks its own marker first. */
function isPoolTagSql(column, tag) {
  const entry = TAG_PATTERNS.find(([name]) => name === tag);
  if (!entry) throw new Error('Unknown pool tag');
  const tagSql = getPoolTagSql(column);
  return `(${containsMarkerSql(column, entry[2])} AND (${tagSql})='${tag}')`;
}
/**
 * Coinbase tag, only for blocks the payout address does not already name.
 * Matching every tag pattern is the slow part of a scan over many blocks, and
 * a known address wins over the tag anyway (see getPoolName).
 */
function getUnnamedPoolTagSql(addressColumn, tagColumn) {
  if (!/^[a-z_]+(?:\.[a-z_]+)?$/.test(addressColumn)) throw new Error('Invalid address SQL column');
  const named = Object.keys(POOL_BY_ADDRESS).filter(getAddressPoolName);
  if (!named.every((address) => /^[a-zA-Z0-9]+$/.test(address))) throw new Error('Invalid pool address');
  return `CASE WHEN ${addressColumn} IN (${named.map((address) => `'${address}'`).join(',')}) THEN NULL ELSE ${getPoolTagSql(tagColumn)} END`;
}
// Attribution strength. A payout address match comes from the indexer's
// largest-output rule: the address received most of the block reward. A
// coinbase tag is free text any miner can write, so a tag-only match is a
// claim: fine for labelling a block, never for crediting a pool with a
// ballot or a "mined by" post.
const PAYOUT_ADDRESS = 'payout-address';
const COINBASE_TAG = 'coinbase-tag';

/** Pool proven by the payout address alone, or null. */
function getAddressPoolName(address) {
  const pool = address ? POOL_BY_ADDRESS[address] : null;
  return pool && !pool.isFundingStream && pool.name ? pool.name : null;
}

/** { name, attribution } where attribution is 'payout-address' or 'coinbase-tag'. */
function getPoolAttribution(address, coinbaseHex) {
  const name = getAddressPoolName(address);
  if (name) return { name, attribution: PAYOUT_ADDRESS };
  const tagged = POOL_BY_TAG[getPoolTag(coinbaseHex)];
  return tagged ? { name: tagged.name, attribution: COINBASE_TAG } : null;
}

function getPoolName(address, coinbaseHex) {
  return getPoolAttribution(address, coinbaseHex)?.name || null;
}

function getPoolInfo(address, coinbaseHex) {
  const pool = address ? POOL_BY_ADDRESS[address] : null;
  if (pool) return pool.isFundingStream ? pool : { ...pool, attribution: PAYOUT_ADDRESS };
  return POOL_BY_TAG[getPoolTag(coinbaseHex)] || null;
}

// Pool label -> company. A label without an explicit operator is its own
// operator. Unknown blocks have no operator: they may be many miners.
const OPERATOR_BY_POOL = Object.fromEntries(Object.values(POOL_BY_ADDRESS)
  .filter(p => p.name && p.operator).map(p => [p.name, p.operator]));
function getPoolOperator(poolName) {
  if (!poolName || poolName === 'Unknown') return null;
  return OPERATOR_BY_POOL[poolName] || poolName;
}

/**
 * Groups per-pool block counts by operator. `totalBlocks` includes unknown
 * blocks, so shares and the Nakamoto coefficient are of all blocks. The
 * coefficient is the fewest operators that together find more than half of
 * all blocks; null when attributed operators cannot reach that.
 */
function summarizeOperators(pools, totalBlocks) {
  const byOperator = new Map();
  let unattributedBlocks = 0;
  for (const p of pools) {
    const operator = getPoolOperator(p.name);
    if (!operator) { unattributedBlocks += p.blocks; continue; }
    const row = byOperator.get(operator) || { name: operator, blocks: 0, pools: [] };
    row.blocks += p.blocks;
    row.pools.push(p.name);
    byOperator.set(operator, row);
  }
  const operators = [...byOperator.values()]
    .map(o => ({ ...o, share: totalBlocks > 0 ? o.blocks / totalBlocks : 0, pools: o.pools.sort() }))
    .sort((a, b) => b.blocks - a.blocks || a.name.localeCompare(b.name));
  let nakamotoCoefficient = null;
  let running = 0;
  for (let i = 0; i < operators.length; i++) {
    running += operators[i].blocks;
    if (totalBlocks > 0 && running * 2 > totalBlocks) { nakamotoCoefficient = i + 1; break; }
  }
  return { operators, unattributedBlocks, nakamotoCoefficient };
}

module.exports = { POOL_BY_ADDRESS, POOL_BY_TAG, PAYOUT_ADDRESS, COINBASE_TAG, getAddressPoolName, getPoolAttribution, getPoolName, getPoolInfo, getPoolTag, getPoolTagSql, isPoolTagSql, getUnnamedPoolTagSql, getPoolOperator, summarizeOperators };
