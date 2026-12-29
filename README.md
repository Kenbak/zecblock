<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/zecblock-logotype.png" />
    <img src="public/brand/zecblock-logotype-light.png" alt="ZecBlock" width="280" />
  </picture>
</p>

<h1 align="center">ZecBlock</h1>

<p align="center">
  <strong>A clearer view of Zcash.</strong><br />
  Zcash block explorer with a free public API: <code>https://api.zecblock.com/v1</code>, no key needed.
</p>

<p align="center">
  <a href="https://zecblock.com">Zcash Explorer (Mainnet)</a> •
  <a href="https://testnet.zecblock.com">Testnet</a> •
  <a href="https://zecblock.com/docs">API Docs</a> •
  <a href="https://zecblock.com/learn">Learn Zcash</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/TypeScript-5-blue?logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Rust-WASM-orange?logo=rust" alt="Rust WASM" />
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="License MIT" />
</p>

---

## 📖 Table of Contents

- [About](#-about)
- [Features](#-features)
- [Explorer Links](#-explorer-links)
- [Quick Start](#-quick-start)
- [Tech Stack](#️-tech-stack)
- [Zcash REST API](#-zcash-rest-api)
- [Configuration](#️-configuration)
- [Contributing](#-contributing)
- [Support the Project](#-support-the-project)
- [License](#-license)

---

## 🎯 About

ZecBlock, formerly **CipherScan**, is a Zcash blockchain explorer built by Atmosphere Labs. Explore public transactions, blocks, shielded pool balances, network observations and tools for understanding Zcash.

The same explorer project continues under a new name and design. The source repository is `Kenbak/zecblock`; the public API is at `https://api.zecblock.com/v1`, and the existing lightwalletd hostnames are retained. ZecBlock launched on mainnet and testnet on October 1, 2026. Previous explorer website addresses redirect to the corresponding ZecBlock site.

Shielded transfer details are not publicly visible. Aggregate pool flows and transaction patterns do not identify users or prove that coins were sold.

**Mission:** Make the Zcash blockchain accessible to everyone, not just developers.

---

## ✨ Features

### 🔍 Core Explorer
| Feature | Description |
|---------|-------------|
| **Search** | Find addresses, transactions and blocks |
| **Balances** | View public address activity and transparent balances |
| **Block Explorer** | Navigate blocks and publicly visible transaction details |
| **Mempool Viewer** | Real-time pending transactions |
| **Live Updates** | WebSocket for real-time block notifications |
| **CSV/JSON Export** | Export address, block, and transaction data from the UI |
| **Fork Watch** | Chain reorganizations and orphaned block comparison |

### 🛡️ Privacy Tools
| Feature | Description |
|---------|-------------|
| **Privacy Dashboard** | Observed shielded participation and transaction patterns |
| **Pool Analytics** | Per-pool supply, shield/deshield flows, and deltas |
| **Turnstile Tracker** | Follow observable outputs after deshielding, with coverage and attribution limits |
| **Decrypt Memos** | Client-side Orchard memo decryption (WASM) |
| **Privacy Risks** | Heuristic checks for observable transaction patterns |
| **Browser-local decryption** | Memo/inbox tools process viewing keys in the browser; blockchain requests still reach data services |

### 🔗 Cross-Chain
| Feature | Description |
|---------|-------------|
| **ZEC Flows** | Real-time cross-chain swaps via NEAR Intents |
| **Inflows/Outflows** | Explore supported cross-chain swaps involving ZEC |

### 📚 Education & UX
| Feature | Description |
|---------|-------------|
| **Learn Zcash** | Comprehensive guide to addresses, viewing keys, wallets |
| **Address Labels** | Tag addresses with custom labels (localStorage) |
| **Light/Dark Mode** | Theme toggle with system preference support |
| **Mobile Responsive** | Responsive layouts for smaller screens |

### 🔧 Developer Tools
| Feature | Description |
|---------|-------------|
| **API Documentation** | Versioned endpoint reference, parameters and examples at [`/docs`](https://zecblock.com/docs) |
| **Zcash REST API** | Keyless `https://api.zecblock.com/v1`, OpenAPI 3.1 and a read-only MCP server ([below](#-zcash-rest-api)) |
| **Deployment Guide** | Operational docs in [`DEPLOYMENT.md`](DEPLOYMENT.md) |

---

## 🌐 Explorer Links

| Network | URL |
|---------|-----|
| **Mainnet** | [zecblock.com](https://zecblock.com) |
| **Testnet** | [testnet.zecblock.com](https://testnet.zecblock.com) |

---

## 🚀 Quick Start

### Prerequisites

- Node.js 22.23.4 or newer within Node 22 (see `.node-version`)
- npm or yarn
- PostgreSQL (optional, for full indexer)

### Installation

For local development, the loopback v1 adapter reads public mainnet data. It is not a production API service.


```bash
# Clone the repository
git clone https://github.com/Kenbak/zecblock.git
cd zecblock

# Install dependencies
npm ci

# Install the API adapter dependencies
npm ci --prefix server/api

# Terminal 1: local mainnet v1 adapter on 127.0.0.1:3002
npm run dev:v1

# Terminal 2: mainnet frontend on http://localhost:3000
NEXT_PUBLIC_NETWORK=mainnet \
NEXT_PUBLIC_API_URL=http://127.0.0.1:3002 \
CIPHERSCAN_API_URL=http://127.0.0.1:3002 \
npm run dev
```

### Production Build

```bash
# Set the intended network and verified API origins before building.
npm run build
npm start
```

Copy the relevant settings from [`.env.example`](.env.example). `NEXT_PUBLIC_*` values are embedded at build time. Do not promote a build configured with loopback URLs to production. Testnet uses separate data and API origins; the local adapter above is mainnet-only.

### Verify Before Push

```bash
# Fast lint, design-token, and TypeScript checks
make verify-fast

# The full local contract used by CI (all subprojects/toolchains)
make verify-full

# Optional responsive/light-dark browser audit
npx playwright install chromium  # once per machine
npm run visual:audit             # run while the app is serving on port 3000
```

---

## 🏗️ Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | Next.js 16, React 19, TypeScript |
| **Styling** | Tailwind CSS |
| **Database** | PostgreSQL |
| **API Server** | Express.js + WebSocket |
| **Cryptography** | Rust + WebAssembly |
| **Zcash Node** | Zakura / Zebra-compatible node integration |

---

## 🔌 Zcash REST API

ZecBlock's public Zcash API needs **no API key and no account**.

| Network | Base URL |
|---------|----------|
| **Mainnet** | `https://api.zecblock.com/v1` |
| **Testnet** | `https://api.testnet.zecblock.com/v1` |

```bash
# Latest blocks
curl 'https://api.zecblock.com/v1/blocks?limit=5'

# One block by height or hash
curl 'https://api.zecblock.com/v1/blocks/3000000'

# One transaction
curl 'https://api.zecblock.com/v1/transactions/19872155009fcb5496c6db9120651943dcf0b43e6b7dde3e36ae2eee49812b79'

# A transparent address: balance and history
curl 'https://api.zecblock.com/v1/addresses/t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg'

# Mempool
curl 'https://api.zecblock.com/v1/mempool'

# Shielded pool balances (Sprout, Sapling, Orchard, Ironwood) and transparent supply
curl 'https://api.zecblock.com/v1/shielded-pools/overview'
```

```javascript
const res = await fetch('https://api.zecblock.com/v1/blocks?limit=5');
const { data, meta } = await res.json();
console.log(data[0].height, meta.page);
```

```python
import requests

r = requests.get("https://api.zecblock.com/v1/transactions/19872155009fcb5496c6db9120651943dcf0b43e6b7dde3e36ae2eee49812b79")
print(r.json()["data"]["blockHeight"])
```

- **Responses** are JSON with `data` and `meta`. Standard cursor lists use `meta.page`. Other endpoints document their own pagination.
- **Units** vary by field. Exact zatoshi amounts are decimal strings (1 ZEC = 100,000,000 zatoshis). On `/v1/transactions/shielded`, `amountZec` is in ZEC.
- **Privacy:** shielded amounts, recipients and memos stay private. A Unified Address does not reveal shielded history.
- **Rate limits** default to 600 general requests per minute per IP. [Address, scan and WebSocket limits](docs/zcash-api.md#default-rate-limits) differ. Follow the `RateLimit-*` headers and wait for `Retry-After` on HTTP 429.

| Resource | Link |
|----------|------|
| **Full API reference** | [`docs/zcash-api.md`](docs/zcash-api.md) · [zecblock.com/docs](https://zecblock.com/docs) |
| **OpenAPI 3.1** | [zecblock.com/openapi-v1.json](https://zecblock.com/openapi-v1.json) |
| **MCP server** (for AI assistants, no auth) | `https://api.zecblock.com/v1/mcp` · [setup](https://zecblock.com/docs/mcp) |
| **Dataset** (Parquet, updated daily) | [`zecblock/zcash-mainnet`](https://huggingface.co/datasets/zecblock/zcash-mainnet) on Hugging Face · [guide](https://zecblock.com/docs/dataset) |
| **llms.txt** | [zecblock.com/llms.txt](https://zecblock.com/llms.txt) |

### Light client server (gRPC)

| Network | gRPC endpoint |
|---------|---------------|
| **Mainnet** | `rpc.zecblock.com:443` |
| **Testnet** | `testnet.rpc.zecblock.com:443` |

Wallets and apps can use it through the standard `CompactTxStreamer` API. The previous `lightwalletd.mainnet.cipherscan.app` and `lightwalletd.testnet.cipherscan.app` addresses still work.

The old `api.mainnet.cipherscan.app/api/*` REST host is deprecated. Use `https://api.zecblock.com/v1`.

---

## ⚙️ Configuration

The redesigned frontend consumes `/v1` endpoints. Use the local adapter above for the staged preview, or configure a verified v1 deployment. Running
against a custom node requires the Express API and indexer; configure those
services using [DEPLOYMENT.md](DEPLOYMENT.md) rather than placing node RPC
credentials in the browser-facing frontend environment.

---

## 📋 Roadmap

See [GitHub Issues](https://github.com/Kenbak/zecblock/issues) for upcoming features and improvements.

Release scope and availability are tracked in issues and release notes; this README does not promise dates for unreleased features.

---

## 🤝 Contributing

Contributions are welcome! Here's how you can help:

1. **Fork** the repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes (`git commit -m 'Add amazing feature'`)
4. **Push** to the branch (`git push origin feature/amazing-feature`)
5. **Open** a Pull Request

### Development Guidelines

- Follow the existing code style
- Write meaningful commit messages
- Add tests for new features when applicable
- Update documentation as needed

### Security

Please do not report vulnerabilities in public issues or pull requests. See
[SECURITY.md](SECURITY.md) for how to report one privately.

---

## ☕ Support the Project

ZecBlock is free, source-available, and community-driven. If you find it useful, consider supporting development:

### Zcash Donation Address (Shielded)

```
u1fh3kwyl9hq9q907rx9j8mdy2r7gz4xh0y4yt63dxykk2856gr0238vxsegemyfu8s5a77ycq72tcnzkxa75ykjtcn6wp2w9rtuu3ssdzpe2fyghl8wlk3vh6f67304xe4lrxtvywtudy5t434zc07u6mh27ekufx7ssr55l8875z7f4k76c3tk23s3jzf8rxdlkequlta8lwsv09gxm
```

> This is a **Unified Address**. Use a wallet that supports shielded transfers and check the selected receiver before sending.

Your support helps us:
- Keep the infrastructure running 24/7
- Add new features and improvements
- Maintain free public APIs for developers

---

## 🔐 Privacy Principles

The redesigned application limits analytics to selected public landing pages, strips query strings and fragments, and honors Do Not Track and Global Privacy Control. Individual address, transaction and block pages, Ask and sensitive tools are excluded from that analytics integration.

- Viewing-key processing in memo/inbox tools runs in the browser. Requests for blockchain data still reach the services supplying it.
- Preferences and custom address labels use browser storage. They do not automatically move between domains.
- Hosting, API and security providers process connection information and may retain operational logs. We do not promise zero logging or zero retention.
- When AI is enabled, Ask sends questions and relevant context to the configured provider. Never enter private keys, recovery phrases or viewing keys into Ask, search or support messages.

See the [privacy policy](https://zecblock.com/privacy-policy) and [terms](https://zecblock.com/terms) for details. These describe the rebrand release; deployment status must be verified separately.

---

## 📄 License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

The exception is `server/canary/host.rs`, a launcher built against the
AGPL-3.0-only [Caution canary](https://codeberg.org/caution/canary). It carries
that license, as its SPDX header and `server/canary/README.md` state.

---

## 🙏 Acknowledgments

- [Zcash Foundation](https://zfnd.org/) — Zebra node
- Electric Coin Company — [librustzcash](https://github.com/zcash/librustzcash)
- [NEAR Protocol](https://near.org/) — Cross-chain intents
- [Zingo Labs](https://github.com/zingolabs) — zingolib inspiration

---

<p align="center">
  <strong>Built with ⚡ for the Zcash community</strong>
</p>

<p align="center">
  <a href="https://github.com/Kenbak/zecblock">GitHub</a> •
  <a href="https://x.com/zecblock">@zecblock on X</a> •
  <a href="https://discord.gg/zcash">Discord</a> •
  <a href="https://forum.zcashcommunity.com/">Forum</a>
</p>
