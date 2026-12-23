# zecblock: Zcash API client for Python

Python client for the [ZecBlock](https://zecblock.com) Zcash API: blocks, transactions, transparent addresses, the mempool and shielded pool balances. **No API key and no account needed.** Standard library only.

```bash
pip install zecblock
```

```python
from zecblock import Client, zat_to_zec

zb = Client()  # mainnet; Client("testnet") for testnet

block = zb.block(3000000)["data"]
print(block["hash"])

tx = zb.transaction("19872155009fcb5496c6db9120651943dcf0b43e6b7dde3e36ae2eee49812b79")["data"]
print(tx["blockHeight"], tx["confirmations"])

addr = zb.address("t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg")["data"]
print(zat_to_zec(addr["balance"]), "ZEC")

pools = zb.pools()["data"]["current"]
print("Orchard:", zat_to_zec(pools["orchard"]), "ZEC")

for b in zb.paginate("/blocks", limit=100):
    if int(b["height"]) < 3_000_000:
        break
```

Methods: `blocks`, `block`, `transactions`, `transaction`, `address`, `mempool`, `pools`, `get(path, **query)` for any other `GET /v1` endpoint, and `paginate(path, **query)`. Each returns the API's `{"data", "meta"}` envelope. Exact zatoshi amounts are decimal strings (1 ZEC = 100,000,000 zatoshis). Other fields use their own units, including `amountZec` in ZEC on `/v1/transactions/shielded`. The helper `zat_to_zec` converts exactly with `Decimal`. HTTP errors raise `ZecBlockError` with `status`, `problem` and `retry_after`.

Shielded amounts, recipients and memos are encrypted on chain and are not returned.

- API reference: https://zecblock.com/docs and [docs/zcash-api.md](https://github.com/Kenbak/zecblock/blob/main/docs/zcash-api.md)
- OpenAPI 3.1: https://zecblock.com/openapi-v1.json
- MCP server for AI assistants: https://api.zecblock.com/v1/mcp

MIT licensed.
