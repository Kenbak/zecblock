/**
 * The open Parquet dataset, for its page and the Markdown version. Tables match
 * server/open-data/catalogue.py (checked by server/tests/open-dataset.test.js).
 */
export const DATASET_ID = 'zecblock/zcash-mainnet';
export const DATASET_URL = `https://huggingface.co/datasets/${DATASET_ID}`;
const FILES = `hf://datasets/${DATASET_ID}/data`;

export const DATASET_TABLES: ReadonlyArray<{ group: string; tables: ReadonlyArray<readonly [id: string, summary: string]> }> = [
  { group: 'Blocks and transactions', tables: [
    ['blocks', 'Every canonical block: hash, time, payout address, transactions, size and fees'],
    ['transactions', 'Every non-coinbase transaction, the pools it touches, size, fee, version and input, output and shielded action counts'],
    ['transparent_outputs', 'Every transparent output: address, amount and script type'],
    ['transparent_inputs', 'Every transparent input and the output it spends'],
    ['address_balances', 'Every transparent address that holds ZEC, with its balance'],
    ['activity_daily', 'Transactions, shielded transactions, bytes and fees per day'],
  ] },
  { group: 'Shielded pools', tables: [
    ['daily', 'Closing balance of each shielded pool per day, with transaction counts'],
    ['pool_balances', 'Balance of every pool after each block, transparent and lockbox included'],
    ['flows', 'Public amounts entering and leaving each shielded pool'],
    ['flow_daily', 'The same flows added up by day, pool and direction'],
    ['value_pools_daily', 'Pool balances reported by the node, including transparent and lockbox'],
  ] },
  { group: 'Supply', tables: [
    ['supply_daily', 'Total and circulating ZEC at the end of each day'],
    ['issuance', 'Block subsidy and how it is split, per block'],
    ['issuance_daily', 'The same split added up by day'],
    ['utxo_daily', 'Unspent transparent ZEC by age, with realized cap and dormancy'],
  ] },
  { group: 'Mining and network', tables: [
    ['mining_daily', 'Blocks found by each mining pool per day'],
    ['software_daily', 'Node software named in each block’s coinbase, per day'],
    ['block_timing', 'When ZecBlock first saw each block'],
    ['reorgs', 'Each chain reorganisation: where it forked and how deep it went'],
    ['orphaned_blocks', 'Blocks replaced during a reorganisation'],
  ] },
  { group: 'Post-quantum', tables: [
    ['post_quantum_blocks', 'ZEC moving into and out of Bonsai post-quantum coins, per block'],
    ['post_quantum_transactions', 'Every transaction that creates or spends a Bonsai coin'],
    ['quantum_exposure_daily', 'Transparent ZEC whose public key is already on-chain, per day'],
  ] },
  { group: 'Cross-chain', tables: [
    ['swap_daily', 'ZEC swaps per day by venue, direction and the asset on the other side'],
  ] },
];

export const DATASET_EXAMPLES = [
  { title: 'DuckDB', text: 'Query the files where they are. DuckDB fetches only the columns it needs. This one returns the ZEC held in the shielded pools at the end of each day:', code: `SELECT date, (sprout + sapling + orchard + ironwood) / 1e8 AS shielded_zec
FROM '${FILES}/daily/*.parquet'
ORDER BY date;` },
  { title: 'pandas', text: 'Read a table straight into a DataFrame (needs huggingface_hub and pyarrow):', code: `import pandas as pd

daily = pd.read_parquet("${FILES}/daily/daily.parquet")` },
  { title: 'Download', text: 'Keep a local copy of one table with the Hugging Face command line tool:', code: `hf download ${DATASET_ID} --repo-type dataset --include "data/transactions/*" --local-dir zcash` },
] as const;

export const DATASET_CONVENTIONS = [
  'Amounts are whole zatoshis unless a column says otherwise: 100,000,000 zatoshis is 1 ZEC.',
  'An empty value means unknown. It never means zero.',
  'Shielded amounts are encrypted on chain, so they are not in the data.',
  'Balances are totals at one moment, a block or the end of a day. Do not add them up over time.',
  'The latest full UTC day is added every night, once its blocks are at least 100 deep. Block timing, reorganisations and orphaned blocks follow 30 days later.',
] as const;

export function openDatasetMarkdown(): string {
  return [
    `Dataset: ${DATASET_URL} (Parquet, CC BY 4.0, no account or key needed)`,
    '',
    ...DATASET_EXAMPLES.flatMap(({ title, text, code }) => [`## ${title}`, '', text, '', '```', code, '```', '']),
    '## Tables',
    '',
    ...DATASET_TABLES.flatMap(({ group, tables }) => [`### ${group}`, '', ...tables.map(([id, summary]) => `- \`${id}\`: ${summary}`), '']),
    '## Reading the data',
    '',
    ...DATASET_CONVENTIONS.map(item => `- ${item}`),
  ].join('\n');
}
