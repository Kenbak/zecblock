/** Real answers from the public mainnet MCP server on December 29, 2026, shortened to the fields used. */
import { ZIFT_EXAMPLE } from './zift-example';

export const MCP_EXAMPLES: ReadonlyArray<{ question: string; tool: string; args: Record<string, string>; result: string; answer: string }> = [
  {
    question: 'How much ZEC is shielded right now?',
    tool: 'pool_overview', args: {},
    result: `{
  "current": {
    "ironwood": 443661206163482,
    "sapling": 24011143370572,
    "orchard": 22915141776111,
    "sprout": 1222421094946,
    "shielded": 491809912405111,
    "chainSupply": 1712244873748442,
    "updatedAt": "2026-12-29T16:22:08.287Z"
  }
}`,
    answer: 'On December 29, 2026, about 4.92 million ZEC, or 28.7% of the supply, was in the shielded pools. Amounts are in zatoshis: divide by 100,000,000 for ZEC.',
  },
  {
    question: 'When is the next Zcash halving?',
    tool: 'network_halving', args: {},
    result: `{
  "currentHeight": 3728316,
  "halvingBlock": 6132390,
  "blocksRemaining": 2404074,
  "estimatedDate": "2028-11-24T07:21:44.002Z",
  "dateBasis": "consensus-target-spacing"
}`,
    answer: 'At block 6,132,390, expected around November 24, 2028 if blocks keep arriving every 25 seconds.',
  },
  {
    question: ZIFT_EXAMPLE.question,
    tool: 'sql_query', args: { sql: ZIFT_EXAMPLE.sql },
    result: `{
  "rows": [["236857", "145471", "61.4"]],
  "datasets": ["activity_daily"],
  "coverage": "verified canonical records"
}`,
    answer: ZIFT_EXAMPLE.answer,
  },
];
