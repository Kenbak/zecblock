// Projects and wallets listed on /learn and /learn/build, and in their Markdown
// versions. Each fact comes from the project's own README, release notes or site,
// checked on LEARN_CHECKED_ON. Re-check before changing; never add a claim
// without a source. `status` appears only when a reader should know before
// depending on the project.

export const LEARN_CHECKED_ON = '2026-12-23';

export type Resource = { name: string; description: string; href: string; logo?: string; status?: string };

const zcashLabs = '/brands/zcash-labs.png';
const zcash = '/brands/zcash.png';
const foundation = '/brands/orgs/zcash-foundation.png';
const shieldedLabs = '/brands/orgs/shielded-labs.png';
const valar = '/brands/orgs/valar-group.jpg';

// Shielded support and NU8: Zkool 6.40.1, Cake Wallet 6.7.0, Edge 4.53.2 and
// Keystone 4.0.6 release notes; Ledger's native shielded Zcash announcement.
export const moreWallets: Resource[] = [
  { name: 'Zkool', description: 'Mobile and desktop. Shielded payments and FROST multisig.', href: 'https://hhanh00.github.io/zkool2/', logo: '/brands/wallets/zkool.png' },
  { name: 'Cake Wallet', description: 'Mobile and desktop, multi-coin. Shielded ZEC by default.', href: 'https://cakewallet.com/', logo: '/brands/wallets/cake.png' },
  { name: 'Edge', description: 'Mobile, multi-coin. Shielded ZEC.', href: 'https://edge.app/', logo: '/brands/wallets/edge.png' },
  { name: 'Noir Wallet', description: 'Chrome extension, multi-coin. Shielded ZEC.', href: 'https://zknoir.com/', logo: '/brands/orgs/noir-wallet.png' },
  { name: 'Zillions', description: 'Desktop browser. Shielded ZEC with a Keychain extension.', href: 'https://zillions.money/', logo: '/brands/orgs/zillions.svg' },
  { name: 'Keystone', description: 'Air-gapped hardware signer. Shielded ZEC through a companion wallet.', href: 'https://keyst.one/zcash', logo: '/brands/orgs/keystone.png' },
  { name: 'Ledger', description: 'Hardware signer. Shielded ZEC in Ledger Wallet on desktop.', href: 'https://www.ledger.com/coin/wallet/zcash', logo: '/brands/orgs/ledger.png' },
];

export const nodes: Resource[] = [
  { name: 'Zakura', description: 'Full node with pruning, snapshots and zcashd compatibility.', href: 'https://zakura.com/', logo: '/brands/zakura.svg' },
  { name: 'Zebra', description: 'Rust full node from the Zcash Foundation.', href: 'https://github.com/ZcashFoundation/zebra', logo: '/brands/zebra.png' },
];
export const deployments: Resource[] = [
  { name: 'Zovereign', description: 'Zakura and Ztreamer in one Docker container, started from snapshots.', href: 'https://github.com/zcashlabs/zovereign', logo: zcashLabs, status: 'Early release' },
  { name: 'zecstack', description: 'Helm chart for a light-wallet server stack on Kubernetes.', href: 'https://github.com/zcashlabs/zecstack', logo: zcashLabs },
  { name: 'zcash.nix', description: 'Nix packages and NixOS modules for nodes, indexers and wallets.', href: 'https://github.com/cypherpunktech/zcash.nix', logo: '/brands/cypherpunktech.jpg' },
];
export const indexers: Resource[] = [
  { name: 'Ztreamer', description: 'Indexer and light-wallet server from Zcash Labs. Reads from a Zakura node.', href: 'https://github.com/zcashlabs/ztreamer', logo: zcashLabs },
  { name: 'Zinder', description: 'Zcash Foundation indexer for wallets, payment apps and explorers, with public servers to try.', href: 'https://zinder.zfnd.org/', logo: foundation, status: 'Beta' },
  { name: 'Zaino', description: 'Indexer from Zingo Labs for wallets, apps and explorers.', href: 'https://github.com/zingolabs/zaino', logo: '/brands/zingolabs.png' },
  { name: 'lightwalletd', description: 'The original compact-block server for light wallets.', href: 'https://github.com/zcash/lightwalletd', logo: zcash },
];
export const walletServers: Resource[] = [
  { name: 'zipherd', description: 'Wallet server for exchanges, mining pools and payment services, with a Bitcoin Core-style API. Made by Atmosphere Labs, the team behind ZecBlock.', href: '/zipherd', logo: '/brands/orgs/atmosphere-labs.png', status: 'By our team' },
  { name: 'Zallet', description: 'Full-node wallet in Rust, being built to replace the zcashd wallet.', href: 'https://github.com/zcash/zallet', logo: zcash, status: 'Beta' },
];
export const libraries: Resource[] = [
  { name: 'librustzcash', description: 'Rust libraries for transactions, keys and wallets.', href: 'https://github.com/zcash/librustzcash', logo: zcash },
  { name: 'Zingolib', description: 'Light-wallet library with Swift and Kotlin bindings.', href: 'https://github.com/zingolabs/zingolib', logo: '/brands/zingolabs.png' },
  { name: 'FROST', description: 'Threshold signatures from the Zcash Foundation, for shared control of funds.', href: 'https://frost.zfnd.org/', logo: foundation },
];
export const devTools: Resource[] = [
  { name: 'zcash-devtool', description: 'Command-line tool for prototyping Zcash transactions.', href: 'https://github.com/zcash/zcash-devtool', logo: zcash, status: 'Not for production' },
  { name: 'zcash-skills', description: 'Reference files that teach AI coding agents the current Zcash stack.', href: 'https://github.com/zcashlabs/zcash-skills', logo: zcashLabs },
  { name: 'Protocol & ZIPs', description: 'The protocol specification and Zcash Improvement Proposals.', href: 'https://zips.z.cash/', logo: zcash },
];
export const research: Resource[] = [
  { name: 'Crosslink', description: 'Shielded Labs’ design for adding proof-of-stake finality to Zcash.', href: 'https://shieldedlabs.github.io/crosslink_book/', logo: shieldedLabs, status: 'Prototype' },
  { name: 'zero-indexer', description: 'Front end for wallet servers that separates a wallet’s IP address from its transactions. From Shielded Labs.', href: 'https://github.com/ShieldedLabs/zero-indexer', logo: shieldedLabs, status: 'Early' },
  { name: 'Epoch', description: 'Specifications for post-quantum shielded transactions. From Shielded Labs.', href: 'https://github.com/ShieldedLabs/epoch', logo: shieldedLabs, status: 'Research' },
  { name: 'Tachyon', description: 'Protocol work to lower the cost of shielded transactions.', href: 'https://tachyon.z.cash/', logo: '/brands/orgs/tachyon.png', status: 'Work in progress' },
  { name: 'Bonsai', description: 'Hash-based post-quantum signatures for transparent ZEC. From Valar Group.', href: 'https://github.com/valargroup/bonsai', logo: valar },
  { name: 'Wallet PIR', description: 'Lets wallets fetch their data without telling the server what they asked for. From Valar Group.', href: 'https://github.com/valargroup/wallet-pir', logo: valar, status: 'Early' },
];

export const teams: Resource[] = [
  { name: 'Zcash Foundation', description: 'Zebra, Zinder and FROST, plus research and community support.', href: 'https://zfnd.org/', logo: foundation },
  { name: 'Zcash Labs', description: 'Integrations, developer tools and small grants. Makes Ztreamer and zcash.js.', href: 'https://zcashlabs.com/', logo: zcashLabs },
  { name: 'Shielded Labs', description: 'Independent research and development. Makes Crosslink and zero-indexer.', href: 'https://shieldedlabs.net/', logo: shieldedLabs },
  { name: 'ZODL', description: 'The Zcash Open Development Lab, makers of the Zodl wallet.', href: 'https://zodl.com/', logo: '/brands/zodl.png' },
  { name: 'Valar Group', description: 'Post-quantum signatures, private data retrieval and shielded voting.', href: 'https://github.com/valargroup', logo: valar },
  { name: 'Zcash Community Grants', description: 'Funding for projects that improve Zcash.', href: 'https://zcashcommunitygrants.org/', logo: '/brands/orgs/zcash-community-grants.png' },
];
export const community: Resource[] = [
  { name: 'Zcash learning hub', description: 'Guides to Zcash and its technology.', href: 'https://z.cash/learn/', logo: '/brands/zcash.png' },
  { name: 'ZecHub', description: 'Community explainers and tutorials.', href: 'https://zechub.wiki/', logo: '/brands/orgs/zechub.png' },
  { name: 'Community forum', description: 'Protocol and governance discussions.', href: 'https://forum.zcashcommunity.com/', logo: '/brands/orgs/zcash-forum.png' },
  { name: 'Discord', description: 'Chat with the Zcash community.', href: 'https://discord.gg/zcash', logo: '/brands/orgs/discord.png' },
  { name: 'Zcash Names', description: 'Readable names for shielded addresses.', href: 'https://www.zcashnames.com/', logo: '/brands/orgs/zcash-names.png' },
  { name: 'Cypherpunk Technologies', description: 'Public company (Nasdaq: CYPH) that holds ZEC. Its shares are not ZEC.', href: 'https://www.cypherpunk.com/', logo: '/brands/cypherpunktech.jpg' },
];

/**
 * Post-quantum state on /learn. Keep in step with /quantum. Sources: ZIP 2005 (Ironwood recoverability),
 * NU8 activation (mainnet block 3,685,000), Hinoki (zakura.com/pq/hinoki, planned for NU9; Zcash Labs targets January 2027).
 */
export const quantumIntro = 'Privacy and quantum safety are separate. A large enough quantum computer could forge the signatures most crypto uses today. Zcash is upgrading in steps.';
export const quantumStates = [
  { name: 'Transparent', prefix: 't1 / t3', status: 'Not protected', text: 'These addresses cannot be upgraded. ZEC held here has to move to gain protection.' },
  { name: 'Post-quantum transparent', prefix: 'tu1', status: 'Live', text: 'Uses Bonsai signatures, live since December 17, 2026. Addresses and amounts stay public.' },
  { name: 'Shielded in Ironwood', prefix: 'u1', status: 'Planned', text: 'Built to be recoverable through a future protocol. Hinoki, planned for NU9 with a January 2027 target, brings post-quantum proofs to the same pool.' },
];
export const quantumNote = 'Post-quantum privacy for shielded payments is still being designed and may need a new receive address.';

const lines = (title: string, items: Resource[]) => [
  `**${title}**`, '',
  ...items.map(item => `- [${item.name}](${item.href.startsWith('/') ? `https://zecblock.com${item.href}` : item.href})${item.status ? ` (${item.status.toLowerCase()})` : ''}: ${item.description}`), '',
];
export function learnMarkdown(): string {
  return ['**Privacy and quantum computers**', '', quantumIntro, '', ...quantumStates.map(item => `- ${item.name} (${item.status.toLowerCase()}): ${item.text}`), '', `${quantumNote} Details: https://zecblock.com/quantum`, '',
    `Projects checked on ${LEARN_CHECKED_ON}.`, '', ...lines('More wallets with shielded ZEC', moreWallets), ...lines('Teams building Zcash', teams), ...lines('Community and ecosystem', community)].join('\n').trim();
}
export function learnBuildMarkdown(): string {
  return [`Projects checked on ${LEARN_CHECKED_ON}. zcashd has reached end of life; Zakura and Zebra are maintained full nodes.`, '',
    ...lines('Full nodes', nodes), ...lines('Ready-made setups', deployments), ...lines('Indexers and light-wallet servers', indexers), ...lines('Wallet servers', walletServers),
    ...lines('Libraries', libraries), ...lines('Tools and references', devTools), ...lines('Research', research)].join('\n').trim();
}
