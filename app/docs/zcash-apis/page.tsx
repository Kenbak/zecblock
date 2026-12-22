import Link from 'next/link';
import { PageHeader } from '@/components/ui/SectionHeader';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { API_COMPARISON, CHECKED_ON } from '@/lib/zcash-api-comparison';
import styles from '../docs.module.css';

export const metadata = buildPageMetadata({
  title: 'Zcash APIs Compared: Keys, Limits, Shielded Data | ZecBlock',
  description: 'Compare Zcash block explorer APIs: ZecBlock, Blockchair, Trezor Blockbook, SoChain and Zebra RPC. API keys, rate limits, shielded data, testnet and OpenAPI or MCP.',
  path: '/docs/zcash-apis', index: true, networks: ['mainnet'],
});

const COLUMNS: Array<[keyof (typeof API_COMPARISON)[number], string]> = [
  ['key', 'API key and limits'], ['shielded', 'Shielded data'], ['testnet', 'Testnet'], ['machine', 'Machine-readable'],
];

export default function ZcashApisPage() {
  const base = getBaseUrl();
  const schema = {
    '@context': 'https://schema.org', '@type': 'TechArticle',
    '@id': `${base}/docs/zcash-apis#article`, url: `${base}/docs/zcash-apis`,
    headline: 'Zcash APIs compared', description: metadata.description, dateModified: CHECKED_ON,
    isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' },
  };
  return <div className={styles.page}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
    <PageHeader eyebrow="DEVELOPERS_COMPARE" title="Zcash APIs compared" subtitle={`Which API to use for Zcash blocks, transactions, addresses and shielded pool data. Each fact comes from the provider’s own documentation, checked on ${CHECKED_ON}.`} />
    <section className={styles.guide}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <thead><tr className="border-b border-cipher-border text-left text-caption font-mono uppercase tracking-widest text-muted">
            <th scope="col" className="px-3 py-3 font-normal">API</th>
            {COLUMNS.map(([, label]) => <th key={label} scope="col" className="px-3 py-3 font-normal">{label}</th>)}
          </tr></thead>
          <tbody>{API_COMPARISON.map(row => <tr key={row.name} className="border-b border-cipher-border align-top">
            <th scope="row" className="px-3 py-3 text-left font-medium text-primary"><a href={row.url} rel="noopener">{row.name}</a><div className="mt-1 text-caption font-normal text-muted">{row.note}</div></th>
            {COLUMNS.map(([key]) => <td key={key} className="px-3 py-3 text-secondary">{row[key] as string}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
    <section className={styles.guide}>
      <h2>Which one to use</h2>
      <ul>
        <li><strong>No key, Zcash-specific data:</strong> the <Link href="/docs">ZecBlock API</Link> at <code>https://api.zecblock.com/v1</code>, with shielded pool balances and an <Link href="/docs/mcp">MCP server</Link> for AI assistants.</li>
        <li><strong>Syncing a wallet:</strong> the <Link href="/docs#light-client-server">ZecBlock light client server</Link> at <code>rpc.zecblock.com:443</code> (gRPC), not a REST API.</li>
        <li><strong>One API for many chains:</strong> Blockchair or SoChain, within their key and usage terms.</li>
        <li><strong>Full control:</strong> run a Zebra node and use its RPC, or run your own Blockbook.</li>
      </ul>
      <pre className={styles.code}><code>{`curl 'https://api.zecblock.com/v1/blocks?limit=5'`}</code></pre>
    </section>
    <section className={styles.guide}>
      <h2>Sources</h2>
      <ul>{API_COMPARISON.flatMap(row => row.sources.map(source => <li key={source.url}>{row.name}: <a href={source.url} rel="noopener">{source.label}</a></li>))}</ul>
      <p>Providers change their terms. Check their pages before you build on them.</p>
    </section>
  </div>;
}
