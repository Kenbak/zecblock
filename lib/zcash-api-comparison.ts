// Facts for /docs/zcash-apis, each from the provider's own documentation or
// live endpoint, checked on CHECKED_ON. Re-check before changing; never add a
// claim without a source. Shared by the page and its Markdown version.

export const CHECKED_ON = '2026-12-20';

export interface ApiComparisonRow {
  name: string;
  url: string;
  key: string;
  shielded: string;
  testnet: string;
  machine: string;
  note: string;
  sources: Array<{ label: string; url: string }>;
}

export const API_COMPARISON: ApiComparisonRow[] = [
  {
    name: 'ZecBlock',
    url: 'https://zecblock.com/docs',
    key: 'No key or account. 600 requests per 60 seconds, shown in RateLimit headers.',
    shielded: 'Pool balances (Sprout, Sapling, Orchard, Ironwood), pool flows and per-transaction shielded totals. Bonsai (post-quantum) adoption.',
    testnet: 'Yes: api.testnet.zecblock.com/v1',
    machine: 'OpenAPI 3.1 and a read-only MCP server',
    note: 'Zcash only.',
    sources: [
      { label: 'API reference', url: 'https://zecblock.com/docs' },
      { label: 'OpenAPI', url: 'https://zecblock.com/openapi-v1.json' },
    ],
  },
  {
    name: 'Blockchair',
    url: 'https://github.com/Blockchair/Blockchair.Support/blob/master/API_DOCUMENTATION_EN.md',
    key: 'No key for personal, testing or non-commercial use up to 1,440 requests a day and 30 a minute. Commercial use needs a paid key.',
    shielded: 'Per-transaction shielded value change. No pool-balance endpoint in the documentation.',
    testnet: 'No Zcash testnet in the documentation.',
    machine: 'Markdown documentation',
    note: 'Many chains.',
    sources: [{ label: 'API documentation', url: 'https://github.com/Blockchair/Blockchair.Support/blob/master/API_DOCUMENTATION_EN.md' }],
  },
  {
    name: 'Trezor Blockbook (zec1.trezor.io)',
    url: 'https://zec1.trezor.io/',
    key: 'The public instance states it is the indexer for Trezor Suite and not for any other use. Run your own Blockbook instead.',
    shielded: 'Transparent data only in the API specification.',
    testnet: 'Testnet configuration in the open-source project; no public testnet instance found.',
    machine: 'OpenAPI',
    note: 'Open-source; self-hosted.',
    sources: [
      { label: 'Public instance', url: 'https://zec1.trezor.io/' },
      { label: 'API docs', url: 'https://github.com/trezor/blockbook/blob/master/docs/api.md' },
    ],
  },
  {
    name: 'SoChain',
    url: 'https://sochain.com/docs',
    key: 'No key for 2,500 lookups a day per IP. A free key gives 75,000 requests a month.',
    shielded: 'Transparent addresses; per-transaction shielded flows and pool value charts.',
    testnet: 'Yes (ZECTEST)',
    machine: 'OpenAPI and an MCP server',
    note: 'BTC, LTC, DOGE and ZEC.',
    sources: [
      { label: 'Limits', url: 'https://sochain.com/docs/limits' },
      { label: 'llms.txt', url: 'https://sochain.com/llms.txt' },
    ],
  },
  {
    name: 'Zebra node RPC (self-hosted)',
    url: 'https://zebra.zfnd.org/',
    key: 'You run the node; no provider limits.',
    shielded: 'Pool totals via getblockchaininfo valuePools. No address index or explorer views.',
    testnet: 'Yes',
    machine: 'OpenRPC (rpc.discover)',
    note: 'zcashd is deprecated; Zebra is the maintained node.',
    sources: [
      { label: 'zcashd migration guide', url: 'https://zebra.zfnd.org/user/zcashd-api-migration-guide.html' },
      { label: 'zcashd deprecation', url: 'https://z.cash/support/zcashd-deprecation/' },
    ],
  },
];

export function apiComparisonMarkdown(): string {
  // Backslashes first, then pipes, so a cell cannot break the table.
  const cell = (value: string) => value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
  return [
    `Checked against each provider's documentation on ${CHECKED_ON}.`,
    '',
    '| API | API key and limits | Shielded data | Testnet | Machine-readable |',
    '|---|---|---|---|---|',
    ...API_COMPARISON.map(row => `| [${row.name}](${row.url}) | ${cell(row.key)} | ${cell(row.shielded)} | ${cell(row.testnet)} | ${cell(row.machine)} |`),
    '',
    '## Sources',
    '',
    ...API_COMPARISON.flatMap(row => row.sources.map(source => `- ${row.name}: [${source.label}](${source.url})`)),
  ].join('\n');
}
