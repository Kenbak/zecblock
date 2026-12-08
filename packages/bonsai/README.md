# @zecblock/bonsai

Post-quantum (Bonsai) Zcash keys and transactions in the browser, and an
embeddable card that lets anyone send a post-quantum transaction on Bonsai
Testnet in about a minute.

- **Keys**: Bonsai (`ZPQ-B2SB-160`) signing keys made from random bytes, held
  in WebAssembly memory. Addresses are ZIP 316 Revision 2 `tu…` lookup
  strings.
- **Transactions**: ZIP 248 v7 transfers between Bonsai coins, built and
  signed with Zakura Common's transaction builder. A 1-in/1-out transfer is
  8,001 bytes with a 7,812-byte signature.
- **Card**: `<zecblock-bonsai-try>`, a web component that walks a visitor
  through key, test coins from the ZecBlock faucet, and a signed transaction.

Bonsai is research software proposed for Zcash NU8 and has not been
independently reviewed. Use it with test coins only.

## Embed the card

```html
<script type="module" src="https://bonsai-testnet.zecblock.com/embed/bonsai-try.js"></script>
<zecblock-bonsai-try></zecblock-bonsai-try>
```

| Attribute  | Default                                   |
| ---------- | ----------------------------------------- |
| `api`      | `https://api.bonsai-testnet.zecblock.com` |
| `explorer` | `https://bonsai-testnet.zecblock.com`     |
| `wasm`     | `/wasm/bonsai/` next to the script        |
| `theme`    | `dark` (or `light`)                       |

Restyle it with CSS custom properties on the element: `--zb-bg`, `--zb-card`,
`--zb-border`, `--zb-text`, `--zb-muted`, `--zb-accent`, `--zb-gold`,
`--zb-radius`, `--zb-font`, `--zb-mono`.

The card talks only to `api`. The visitor's key never leaves their browser:
the faucet pays their new address, and the page sends only the signed
transaction.

## Use the library

```ts
import { loadBonsai, getConfig, createSession, requestCoins, waitForCoins, signAndSend } from '@zecblock/bonsai';

const api = 'https://api.bonsai-testnet.zecblock.com';
const wasm = await loadBonsai('/wasm/bonsai/');
const config = await getConfig(api);
const session = createSession(wasm, config.network);
await requestCoins(api, session.address);
const coins = await waitForCoins(api, session.address);
const sent = await signAndSend(wasm, api, config, session, coins); // back to the faucet
```

Lower level, from the WebAssembly module (`wasm/bonsai.js`):

- `new BonsaiKey(seed60, custody)`: `.address(network)`, `.publicKey()`, `.commitment()`
- `buildTransfer(key, network, nu8Height, targetHeight, inputs, outputs, changeAddress?)`
- `transferFee(inputs, outputs, network, nu8Height)`
- `canonicalAddress(address, network)`
- `verifyTransfer(txHex, network, ownerAddress, inputValues)`

Amounts are integer zatoshis as decimal strings. A Testnet fork sets its own
NU8 height, so pass the height the network reports (`/api/bonsai/config`).

## API

The ZecBlock API serves the card on Testnet and Regtest only:

- `GET /api/bonsai/config`: network, NU8 height, tip, fees, faucet state
- `GET /api/bonsai/coins/:address`: confirmed unspent Bonsai coins
- `GET /api/bonsai/tx/:txid`: `{ confirmed, height }`
- `POST /api/bonsai/faucet` `{ address }`: pays the faucet drip
- `POST /api/tx/broadcast` `{ rawTx }`

## Build

```sh
sh rust/build.sh     # WebAssembly into wasm/ (Rust wasm32 target, wasm-bindgen-cli 0.2.130)
npm run build        # TypeScript into dist/, then copies into the explorer's public/
npm test             # WebAssembly tests in Node
```

`rust/Cargo.toml` pins Zakura Common to the revision the Bonsai Testnet node
runs. Signatures commit to consensus rules, so bump it together with the node
and rebuild.

## License

MIT OR Apache-2.0.
