import Link from 'next/link';
import { PageHeader } from '@/components/ui/SectionHeader';
import { getApiUrl, NETWORK } from '@/lib/api-config';
import { getBaseUrl } from '@/lib/seo';
import ApiReference from './components/ApiReference';
import { getEndpointsByCategory } from './endpoints';
import { LIGHT_CLIENT_SERVERS } from '@/lib/light-client-servers';
import { RATE_GUIDANCE, RATE_LIMITS, WS_EVENTS, WS_GUIDANCE } from './conventions';
import { webSocketUrl } from '@/lib/websocket-url';
import examples from '@/server/api/v1/openapi-examples.json';
import styles from './docs.module.css';

// Keep in step with PROBLEM_TYPES in server/api/v1/lib/problem.js (checked by test/v1/problem-docs.test.js).
const PROBLEM_TYPES: [string, number, string][] = [
  ['validation-error', 400, 'Invalid input or refused transaction. Check errors[] or code when present.'],
  ['authentication-required', 401, 'The endpoint needs credentials that were not sent.'],
  ['preview-auth-required', 401, 'The endpoint is in preview and needs preview access.'],
  ['payment-required', 402, 'The request needs payment before it can run.'],
  ['access-denied', 403, 'The credentials are valid but do not allow this request.'],
  ['not-found', 404, 'The resource does not exist.'],
  ['feature-disabled', 404, 'This API version or feature is not enabled on this deployment.'],
  ['excluded', 404, 'The route exists but is not exposed in v1.'],
  ['method-not-allowed', 405, 'The HTTP method is not supported for this path.'],
  ['conflict', 409, 'Conflicting state. A duplicate broadcast was already sent.'],
  ['rate-limited', 429, 'Too many requests; wait for Retry-After before retrying.'],
  ['internal-error', 500, 'An internal error occurred.'],
  ['not-migrated', 501, 'The endpoint is not available in v1 yet.'],
  ['upstream-error', 502, 'An upstream source failed.'],
  ['upstream-contract-mismatch', 502, 'An upstream source returned data in an unexpected shape.'],
  ['service-busy', 503, 'The service is at capacity or a source is still building; retry later.'],
  ['upstream-timeout', 504, 'An upstream source timed out.'],
];

export default function DocsPage() {
  const baseUrl = getApiUrl();
  const categories = getEndpointsByCategory(baseUrl);
  const endpoints = categories.flatMap(c => c.endpoints);
  // Only the bounded display text crosses the client boundary.
  for (const endpoint of endpoints) {
    const key = `${endpoint.method} ${endpoint.path}` as keyof typeof examples;
    const example = examples[key];
    if (!example) continue;
    const json = JSON.stringify(example.response, null, 2);
    endpoint.responseExample = {
      date: example.response.meta.generatedAt.slice(0, 10),
      url: example.url,
      text: json.length > 6000 ? json.slice(0, 6000) + '\n…' : json,
    };
  }
  const count = (method: string) => endpoints.filter(e => e.method === method).length;
  const networkLabel = NETWORK === 'mainnet' ? 'Mainnet' : NETWORK === 'crosslink-testnet' ? 'Crosslink' : 'Testnet';
  const base = getBaseUrl();
  const schema = { '@context': 'https://schema.org', '@type': 'TechArticle', '@id': `${base}/docs#article`, url: `${base}/docs`, headline: 'Zcash API documentation', description: 'The public ZecBlock v1 endpoint reference, request formats, pagination and response conventions.', isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' } };
  return <div className={styles.page}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
    <PageHeader eyebrow="DEVELOPERS_API" title="API documentation" subtitle="A free Zcash REST API: no API key and no account. Explore the v1 endpoints for blocks, transactions, addresses, the mempool, shielded pools and network analytics." actions={<a className="btn btn-sm btn-secondary" href="/openapi-v1.json" download>Download OpenAPI ↗</a>} />
    <div className={styles.metrics}><span><strong>{endpoints.length}</strong> public operations</span><span>{count('GET')} GET · {count('POST')} POST · {count('DELETE')} DELETE</span><span>{networkLabel}</span><span>API base <code>{baseUrl}/v1</code></span></div>
    <ApiReference categories={categories}>
      <section id="quickstart" className={styles.guide}>
        <h2>Quick start</h2>
        <p>Connecting an AI assistant? Use the <Link href="/docs/mcp">read-only Zcash MCP server</Link>. Choosing an API? See <Link href="/docs/zcash-apis">Zcash APIs compared</Link>. Need the full history? Download the <Link href="/docs/dataset">Zcash dataset</Link>. Looking up one block or transaction? Use the <Link href="/">Zcash explorer</Link>.</p>
        <p>Make a request to the API base above. Paths in this reference already include <code>/v1</code>; append them to the host only.</p>
        <pre className={styles.code}><code>{`curl '${baseUrl}/v1/blocks?limit=5'`}</code></pre>
        <p className={styles.note}>The public {networkLabel} v1 API uses <code>{baseUrl}/v1</code>. Public reads need no API key, no account and no special header. Endpoint availability follows the selected network.</p>
        <div className={styles.guideGrid}><div><h3>Access</h3><p>Public data reads do not require an account. Writes can have endpoint-specific requirements: updating or deleting a Crosslink node registration requires its ownership token. Paid/private services and operational routes are excluded from this reference.</p></div><div><h3>Network</h3><p>Confirm <code>meta.network</code> in the response. Endpoint availability and data coverage vary by network; Crosslink routes require a Crosslink deployment.</p></div></div>
      </section>
      <section id="parameters" className={styles.guide}>
        <h2>Using parameters</h2>
        <p>Each endpoint lists its required values, types and known limits. Start with the request template, then add the optional filters you need.</p>
        <div className={styles.guideGrid}>
          <div><h3>Path · choose a resource</h3><p>Replace <code>:heightOrHash</code> in <code>/v1/blocks/:heightOrHash</code> with a block height, such as <code>/v1/blocks/3000000</code>. Do not include the colon or angle brackets.</p></div>
          <div><h3>Query · filter the result</h3><p>Add <code>?</code> before the first value and <code>&amp;</code> between values. For example, <code>?limit=5</code> requests five blocks. Omit an optional parameter to use the endpoint’s default.</p></div>
        </div>
        <pre className={styles.code}><code>{`curl --get '${baseUrl}/v1/blocks' \\
  --data-urlencode 'limit=5'

# Continue the same list using the cursor returned in meta.page.
curl --get '${baseUrl}/v1/blocks' \\
  --data-urlencode 'limit=5' \\
  --data-urlencode 'cursor=<nextCursor>'`}</code></pre>
        <p><code>--get</code> keeps this a GET request; <code>--data-urlencode</code> safely encodes query values. In JavaScript, build query strings with <code>URLSearchParams</code>. Keep the same filters when following a cursor, and do not combine filters unless the endpoint supports that combination.</p>
        <div className={styles.guideGrid}>
          <div><h3>Header · supply access credentials</h3><p>Headers stay outside the URL: <code>-H 'X-Node-Token: &lt;ownership-token&gt;'</code>. Use your registration’s token only for the matching node operation. Preview access uses the separate <code>X-API-Preview-Key</code> header.</p></div>
          <div><h3>JSON body · send structured values</h3><p>POST endpoints show an example <code>request.json</code> and the accepted fields. Save your values in that file, then use <code>--data @request.json</code> with <code>Content-Type: application/json</code>. JSON numbers and booleans are unquoted; strings use double quotes.</p></div>
        </div>
      </section>
      <section id="response-contract" className={styles.guide}>
        <h2>Responses &amp; units</h2>
        <p>Successful responses contain <code>data</code> and <code>meta</code>. The payload belongs to the endpoint; lists with cursor pagination return an array in <code>data</code>. Read freshness and network from <code>meta</code>.</p>
        <pre className={styles.code}><code>{`const response = await fetch('${baseUrl}/v1/blocks?limit=5');
const body = await response.json();
if (!response.ok) {
  throw new Error(body.detail ?? body.title ?? 'Request failed');
}
const { data: blocks, meta } = body;
console.log(blocks, meta.network, meta.freshness);`}</code></pre>
        <div className={styles.guideGrid}><div><h3>Exact amounts</h3><p>Fields identified as zatoshis are decimal strings: <code>100000000</code> zatoshis = 1 ZEC. Preserve them as strings or integers such as JavaScript <code>BigInt</code>. Other fields use their own units. For example, <code>amountZec</code> on <code>/v1/transactions/shielded</code> is in ZEC.</p></div><div><h3>Observation time</h3><p><code>meta.generatedAt</code> is response generation time. Data observation time is <code>meta.source.observedAt</code>; it can be null. Missing or unavailable values do not mean zero.</p></div></div>
        <details><summary>Privacy and schema coverage</summary><p>Individual shielded balances and shielded address histories are not publicly queryable. Transparent receivers have public activity; a Unified Address is not itself a public account history. Pool totals are public aggregates.</p><p>The OpenAPI file defines requests and the shared envelope. Many domain payloads still use broad object schemas, so it is not a complete field-by-field data dictionary. Where available, dated examples show mainnet responses with shortened lists and long strings. <Link href="/learn#privacy">Learn about Zcash privacy →</Link></p></details>
      </section>
      <section id="pagination" className={styles.guide}>
        <h2>Pagination</h2>
        <p>Endpoints marked <strong>Cursor pagination</strong> return navigation in <code>meta.page</code>. Use the returned cursor unchanged and retain the same filters. Other endpoints explicitly list their own <code>page</code> or <code>offset</code> parameters.</p>
        <pre className={styles.code}><code>{`// Continue a cursor-paginated block list.
if (meta.page?.hasNext && meta.page.nextCursor) {
  const query = new URLSearchParams({
    limit: '5', cursor: meta.page.nextCursor,
  });
  const next = await fetch('${baseUrl}/v1/blocks?' + query);
  if (!next.ok) throw new Error('Next page failed: ' + next.status);
  const page = await next.json();
  console.log(page.data);
}`}</code></pre>
        <p>Standard cursor lists default to 25 items and allow 1–100. The names collection defaults to 100 and allows 1–500. Endpoint parameters show the applicable bounds.</p>
      </section>
      <section id="errors" className={styles.guide}>
        <h2>Errors &amp; limits</h2>
        <p>Failures use <code>application/problem+json</code> with <code>type</code>, <code>title</code>, <code>status</code> and, when available, <code>detail</code>. Check the HTTP status before reading <code>data</code>.</p>
        <dl className={styles.errorList}>{[
          ['400', 'Invalid request or refused transaction.'],
          ['401/403', 'Authentication is required or access was denied.'],
          ['402', 'Payment is required.'],
          ['404', 'Resource missing or unavailable on this network.'],
          ['405', 'Method not allowed.'],
          ['409', 'Conflict. For a duplicate broadcast, treat the transaction as sent.'],
          ['429', 'Too many requests. Wait before retrying.'],
          ['500', 'An internal error occurred.'],
          ['501', 'Endpoint unavailable in v1.'],
          ['502/504', 'An upstream request failed or timed out.'],
          ['503', 'The source is unavailable or still building.'],
        ].map(([status, description]) => <div key={status} className="contents"><dt><code>{status}</code></dt><dd>{description}</dd></div>)}</dl>
        <p>Oversized request bodies can also return HTTP 413.</p>
        <h3>Problem types</h3>
        <p>The <code>type</code> URI points to the matching entry below. Match on it, not on <code>title</code> or <code>detail</code>.</p>
        <dl className={styles.problemList}>{PROBLEM_TYPES.map(([slug, status, description]) => <div key={slug} id={`error-${slug}`} className="contents"><dt><code>{slug}</code> <span>{status}</span></dt><dd>{description}</dd></div>)}</dl>
        <h3>Default rate limits</h3>
        <table className={styles.guideTable}>
          <thead><tr><th scope="col">Request</th><th scope="col">Default limit</th></tr></thead>
          <tbody>{RATE_LIMITS.map(([name, limit]) => <tr key={name}><th scope="row">{name}</th><td>{limit}</td></tr>)}</tbody>
        </table>
        <p>{RATE_GUIDANCE}</p>
        <p>After a write times out, check whether it completed before retrying.</p>
      </section>
      <section id="websocket" className={styles.guide}>
        <h2>WebSocket</h2>
        <pre className={styles.code}><code>{process.env.NEXT_PUBLIC_WS_URL || webSocketUrl(baseUrl)}</code></pre>
        <p>{WS_GUIDANCE} See <a href="#errors">connection limits</a>.</p>
        <table className={styles.guideTable}>
          <thead><tr><th scope="col">Event type</th><th scope="col">Fields in data</th></tr></thead>
          <tbody>{WS_EVENTS.map(([event, fields]) => <tr key={event}><th scope="row"><code>{event}</code></th><td>{fields}</td></tr>)}</tbody>
        </table>
      </section>
      <section id="light-client-server" className={styles.guide}>
        <h2>Light client server (gRPC)</h2>
        <p>Wallets and apps can sync from ZecBlock over gRPC, using the same <code>CompactTxStreamer</code> service as lightwalletd. It is free and needs no API key or account.</p>
        <dl className={styles.errorList}>{LIGHT_CLIENT_SERVERS.map(({ label, address }) => <div key={address} className="contents"><dt>{label}</dt><dd><code>{address}</code></dd></div>)}</dl>
        <p>Connect with TLS. In a wallet that accepts a custom server, enter <code>https://</code> followed by the address. This service is separate from the REST API and does not expose the node’s own RPC.</p>
        <p>To check public servers from other operators, see <a href="https://zecblock.com/network/wallet-servers">Zcash wallet servers</a>.</p>
      </section>
    </ApiReference>
  </div>;
}
