# zecblock: Zcash API client

JavaScript and TypeScript client for the [ZecBlock](https://zecblock.com) Zcash API: blocks, transactions, transparent addresses, the mempool and shielded pool balances. **No API key and no account needed.** No dependencies; it uses the built-in `fetch` (Node 18+, browsers, Deno, Bun).

```bash
npm install zecblock
```

```js
import { createClient, zatToZec } from 'zecblock';

const zb = createClient(); // mainnet; createClient({ network: 'testnet' }) for testnet

const { data: block } = await zb.block(3000000);
console.log(block.hash);

const { data: tx } = await zb.transaction('19872155009fcb5496c6db9120651943dcf0b43e6b7dde3e36ae2eee49812b79');
console.log(tx.blockHeight, tx.confirmations);

const { data: addr } = await zb.address('t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg');
console.log(zatToZec(addr.balance), 'ZEC');

const { data: pools } = await zb.pools();
console.log('Orchard:', zatToZec(pools.current.orchard), 'ZEC');

for await (const b of zb.paginate('/blocks', { limit: 100 })) {
  if (Number(b.height) < 3_000_000) break;
}
```

| Method | Endpoint |
|--------|----------|
| `blocks({ limit, cursor })` | `GET /v1/blocks` |
| `block(heightOrHash)` | `GET /v1/blocks/{heightOrHash}` |
| `transactions({ limit, cursor })` | `GET /v1/transactions` |
| `transaction(txid)` | `GET /v1/transactions/{txid}` |
| `address(address)` | `GET /v1/addresses/{address}` |
| `mempool()` | `GET /v1/mempool` |
| `pools()` | `GET /v1/shielded-pools/overview` |
| `get(path, query)` | any other `GET /v1` endpoint |
| `paginate(path, query)` | every item of a cursor-paginated list |

Every call resolves to the API's `{ data, meta }` envelope. Exact zatoshi amounts are decimal strings (1 ZEC = 100,000,000 zatoshis). Other fields use their own units, including `amountZec` in ZEC on `/v1/transactions/shielded`. The helper `zatToZec` converts exactly, without floating point. Errors throw `ZecBlockError` with `status`, the problem document and `retryAfter` on HTTP 429.

Shielded amounts, recipients and memos are encrypted on chain and are not returned.

- API reference: https://zecblock.com/docs and [docs/zcash-api.md](https://github.com/Kenbak/zecblock/blob/main/docs/zcash-api.md)
- OpenAPI 3.1: https://zecblock.com/openapi-v1.json
- MCP server for AI assistants: https://api.zecblock.com/v1/mcp

MIT licensed.
