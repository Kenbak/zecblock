import { existsSync, readdirSync } from 'node:fs';
import type { NextConfig } from "next";

// Baseline browser protections for every response. The CSP deliberately does
// not restrict script/style/connect sources (inline theme bootstrap, WASM,
// workers and per-network API hosts would each need an allowance); it only
// blocks framing, <base> hijacking, plugins and cross-origin form posts.
// Card images stay embeddable: <img> is not governed by frame-ancestors.
// HSTS is already sent by Vercel.
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
];

const nextConfig: NextConfig = {
  // Both server and client navigation need the same build-time content flag.
  env: {
    // Only releases after this build need a live check during regeneration.
    RESEARCH_BUILD_DAY: new Date().toISOString().slice(0, 10),
    NEXT_PUBLIC_HAS_RESEARCH: String(existsSync('content/research') &&
      readdirSync('content/research').some(file => file.endsWith('.md'))),
  },
  output: 'standalone',
  outputFileTracingRoot: process.cwd(),
  // The separately deployed Proxy reads the same release calendar as the
  // pages. Its lazy import alone does not trace the Markdown files.
  outputFileTracingIncludes: { proxy: ['./content/research/*.md'] },
  experimental: {
    staleTimes: {
      dynamic: 0,
    },
  },
  async headers() {
    const rules = [
      { source: '/:path*', headers: SECURITY_HEADERS },
      // Public key proving zecblock.com owns the com.zecblock namespace in the
      // official MCP Registry (registry.modelcontextprotocol.io).
      { source: '/.well-known/mcp-registry-auth', headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }] },
    ];
    // The embeddable post-quantum card (packages/bonsai) is loaded by other
    // websites as a module script, with its WebAssembly: both need CORS. Only
    // where it runs: Bonsai Testnet and private devnets (same rule as
    // isBonsaiTestnet() || isPrivateDevnet() in lib/network.ts).
    if (process.env.NEXT_PUBLIC_NETWORK_VARIANT?.trim() === 'bonsai-testnet' || process.env.NEXT_PUBLIC_NETWORK_LABEL?.trim()) {
      for (const source of ['/embed/:path*', '/wasm/bonsai/:path*']) {
        rules.push({ source, headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }] });
      }
    }
    // Private devnet deployments (FORCE_NOINDEX=true) stay out of search
    // entirely, whatever network mode they are built in.
    if (process.env.FORCE_NOINDEX === 'true') {
      rules.push({ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] });
    }
    if (process.env.VERCEL_ENV !== 'preview' || process.env.ASK_STAGING_ENABLED !== 'true') return rules;
    return [...rules, { source: '/:path*', headers: [
      { key: 'X-Robots-Tag', value: 'noindex, follow' },
      { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      { key: 'CDN-Cache-Control', value: 'no-store' },
      { key: 'Vercel-CDN-Cache-Control', value: 'no-store' },
    ] }];
  },
  async rewrites() {
    return {
      beforeFiles: [
        // /blocks is handled in proxy.ts: its filters exceed Vercel's
        // 16-condition limit for a single has/missing routing rule.
        {
          source: '/txs',
          destination: '/txs/latest',
          missing: ['cursor', 'cursor_idx', 'cursor_id', 'direction', 'page', 'type', 'flow_type', 'pool', 'min_zec'].map((key) => ({
            type: 'query' as const,
            key,
          })),
        },
      ],
      afterFiles: [
        {
          source: '/sitemap-:slug.xml',
          destination: '/sitemaps/:slug',
        },
        // Markdown version of a page for language models: the page URL plus
        // `.md` (llms.txt convention). /index.md is the homepage.
        {
          source: '/:path(.+)\\.md',
          destination: '/llms-md/:path',
        },
      ],
      fallback: [],
    };
  },
  async redirects() {
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'crosslink\\.cipherscan\\.app' }],
        destination: 'https://crosslink.zecblock.com/:path*',
        permanent: true,
      },
      // Preserve each network while redirecting legacy brand hostnames.
      {
        source: '/:path*',
        has: [{ type: 'host', value: '(?:www\\.)?cipherscan\\.app' }],
        destination: 'https://zecblock.com/:path*',
        permanent: true,
      },
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www\\.zecblock\\.com' }],
        destination: 'https://zecblock.com/:path*',
        permanent: true,
      },
      // Orphan-rate windows moved from the mining hub to their own page.
      { source: '/mining', has: [{ type: 'query', key: 'orphans', value: '(?<window>24h|7d|30d|pre-nu7|nu7)' }], destination: '/mining/orphans?orphans=:window', permanent: true },
      // Ask was renamed Zift; shared #r= research links keep their fragment.
      { source: '/ask', destination: '/zift', permanent: true },
      {
        source: '/migration',
        destination: '/ironwood',
        permanent: true,
      },
      {
        source: '/swap',
        destination: 'https://cipherswap.app/',
        permanent: true,
      },
      {
        source: '/flows',
        destination: '/crosschain',
        permanent: true,
      },
      // Incoming query parameters (pool, flow_type, min_zec, cursor) are appended.
      {
        source: '/txs/shielded',
        destination: '/txs?type=shielded',
        permanent: true,
      },
      {
        source: '/tools/privacy-check',
        destination: '/tools/blend-check',
        permanent: true,
      },
      {
        source: '/privacy-stats',
        destination: '/privacy',
        permanent: true,
      },
      {
        source: '/privacy/risks',
        destination: '/privacy-risks',
        permanent: true,
      },
      {
        source: '/blend-check',
        destination: '/tools/blend-check',
        permanent: true,
      },
    ];
  },
  webpack: (config, { isServer }) => {
    // Add WASM support
    config.experiments = {
      ...config.experiments,
      asyncWebAssembly: true,
      layers: true,
    };

    // Handle .wasm files
    config.module.rules.push({
      test: /\.wasm$/,
      type: 'webassembly/async',
    });

    // Ignore .wasm files in node_modules for client-side
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        crypto: false,
      };
    }

    return config;
  },
};

export default nextConfig;
