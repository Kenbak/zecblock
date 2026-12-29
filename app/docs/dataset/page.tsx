import Link from 'next/link';
import { PageHeader } from '@/components/ui/SectionHeader';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { DATASET_CONVENTIONS, DATASET_EXAMPLES, DATASET_ID, DATASET_TABLES, DATASET_URL } from '@/lib/open-dataset';
import styles from '../docs.module.css';

export const metadata = buildPageMetadata({
  title: 'Zcash Blockchain Dataset: Free Parquet Download | ZecBlock',
  description: 'Download Zcash blockchain data as Parquet, updated daily: blocks, transactions, shielded pool balances, supply, mining and swaps. Query it with DuckDB or Python.',
  path: '/docs/dataset', index: true, networks: ['mainnet'],
});

export default function DatasetPage() {
  const base = getBaseUrl();
  const url = `${base}/docs/dataset`;
  const schema = {
    '@context': 'https://schema.org', '@type': 'Dataset',
    '@id': `${url}#dataset`, url, name: 'ZecBlock Zcash Mainnet', description: metadata.description,
    sameAs: DATASET_URL, license: 'https://creativecommons.org/licenses/by/4.0/', isAccessibleForFree: true,
    temporalCoverage: '2016-10-28/..',
    creator: { '@id': 'https://zecblock.com/#organization' }, publisher: { '@id': 'https://zecblock.com/#organization' },
    distribution: { '@type': 'DataDownload', encodingFormat: 'application/vnd.apache.parquet', contentUrl: `${DATASET_URL}/tree/main/data` },
    isPartOf: { '@id': `${base}/#website` },
  };
  return <div className={styles.page}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
    <PageHeader eyebrow="DEVELOPERS_DATASET" title="Zcash blockchain dataset" subtitle="Zcash mainnet from the first block to yesterday, as Parquet files. Free to download and use, with no account or key." actions={<a className="btn btn-sm btn-secondary" href={DATASET_URL} rel="noopener">Open on Hugging Face ↗</a>} />
    <section className={styles.guide}>
      <h2>Start querying</h2>
      {DATASET_EXAMPLES.map(({ title, text, code }) => <div key={title}>
        <h3>{title}</h3>
        <p>{text}</p>
        <pre className={styles.code}><code>{code}</code></pre>
      </div>)}
    </section>
    <section className={styles.guide}>
      <h2>Tables</h2>
      <p>Column names, units and row counts are on the <a href={DATASET_URL} rel="noopener">dataset card</a>.</p>
      {DATASET_TABLES.map(({ group, tables }) => <div key={group}>
        <h3>{group}</h3>
        <ul>{tables.map(([id, summary]) => <li key={id}><code>{id}</code>: {summary}</li>)}</ul>
      </div>)}
    </section>
    <section className={styles.guide}>
      <h2>Reading the data</h2>
      <ul>{DATASET_CONVENTIONS.map(item => <li key={item}>{item}</li>)}</ul>
    </section>
    <section className={styles.guide}>
      <h2>License and live data</h2>
      <p><code>{DATASET_ID}</code> is licensed under <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener">CC BY 4.0</a>: use it for anything, and credit ZecBlock with a link.</p>
      <p>Need the latest block? Use the <Link href="/docs">API</Link> or the <Link href="/docs/mcp">MCP server</Link>. Prefer to write SQL in the browser? Open <Link href="/zift">Zift</Link>.</p>
    </section>
  </div>;
}
