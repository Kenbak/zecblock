# MCP Registry listing

`server.json` is the official MCP Registry entry for the public ZecBlock MCP
server (`https://api.zecblock.com/v1/mcp`), published as `com.zecblock/zcash`.

The `com.zecblock` namespace is proven by HTTP: `public/.well-known/mcp-registry-auth`
holds the Ed25519 public key. The private key is kept outside the repository.

To publish a new version, bump `version`, then from this folder:

```sh
mcp-publisher login http --domain zecblock.com --private-key-file <hex key file>
mcp-publisher publish
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.zecblock/zcash"
```
