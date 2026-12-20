// Writes docs/zcash-api.md, the GitHub copy of the API reference, from the
// built /docs.md (lib/llms/docs.ts, apiReferenceMarkdown). Run after a mainnet
// `npm run build`; server/tests/llms-build.test.js fails when the two differ.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
export const HEADER = `# Zcash Block Explorer REST API — ZecBlock

> Free public Zcash API: blocks, transactions, transparent addresses, the mempool, shielded pool balances and network data. Mainnet base URL https://api.zecblock.com/v1. No API key and no account needed.

Web reference: https://zecblock.com/docs · Explorer: https://zecblock.com · Source: https://github.com/Kenbak/zecblock

This file is generated from the same source as https://zecblock.com/docs.md (\`npm run docs:api\`).
`;

export function referenceBody(docsMarkdown) {
  const start = docsMarkdown.indexOf('## Quickstart');
  const end = docsMarkdown.indexOf('\nLive Zcash data:');
  if (start < 0) throw new Error('docs.md has no "## Quickstart" section');
  return docsMarkdown.slice(start, end < 0 ? undefined : end).trim();
}

if (process.argv[1] === import.meta.filename) {
  const docs = readFileSync(resolve(root, '.next/server/app/llms-md/docs.body'), 'utf8');
  writeFileSync(resolve(root, 'docs/zcash-api.md'), `${HEADER}\n${referenceBody(docs)}\n`);
}
