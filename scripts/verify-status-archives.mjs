// Better Stack serves this host directly. Run separately from explorer CI so
// an upstream template regression cannot block an unrelated deployment.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const { parse } = createRequire(import.meta.url)('next/dist/compiled/node-html-parser');
const origin = 'https://status.zecblock.com';

// The ten archive windows reported by the December 25, 2026 audit.
export const archives = [
  '/incidents/2026-04/2026-06',
  '/incidents/2026-07/2026-09',
  '/incidents/2026-10/2026-12',
  '/incidents/2027-01/2027-03',
  '/incidents/2027-04/2027-06',
  '/maintenance/2026-06/2026-08',
  '/maintenance/2026-09/2026-11',
  '/maintenance/2026-12/2027-02',
  '/maintenance/2027-03/2027-05',
  '/maintenance/2027-06/2027-08',
];

export async function checkArchive(path, request = fetch) {
  const url = origin + path;
  const get = target => request(target, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  const response = await get(url);
  if (response.status !== 200) throw new Error(`archive returned HTTP ${response.status}`);
  const page = parse(await response.text());
  const content = url.replace(/\/(incidents|maintenance)\//, '/$1-content/');
  const canonicals = page.querySelectorAll('link[rel="canonical"]');
  const social = page.querySelectorAll('meta[property="og:url"]');
  const canonical = canonicals[0]?.getAttribute('href');
  const og = social[0]?.getAttribute('content');
  if (canonicals.length !== 1 || social.length !== 1) throw new Error('expected one canonical and one og:url');
  if (canonical === url && og === url) {
    // Better Stack currently loads history separately. Also accept the same
    // history inline if the provider switches to server-rendered archives.
    let history = page;
    if (page.querySelector(`[data-url="${content}"]`)) {
      const fragment = await get(content);
      if (fragment.status !== 200) throw new Error(`history returned HTTP ${fragment.status}`);
      history = parse(await fragment.text());
    }
    const [, , start, end] = path.split('/');
    const month = new Date(start + '-01T00:00:00Z');
    const text = history.text.replace(/\s+/g, ' ');
    while (month.toISOString().slice(0, 7) <= end) {
      const label = month.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      if (!text.includes(label)) throw new Error(`missing archive content for ${label}`);
      month.setUTCMonth(month.getUTCMonth() + 1);
    }
    return;
  }

  // Only diagnose the known same-host alias. Never fetch a URL supplied by HTML.
  const alias = url.replace(/\/([0-9]{4}-[0-9]{2})/g, '/$1-01');
  let detail = '';
  if (canonical === alias) {
    const target = await get(alias);
    detail = `, HTTP ${target.status} to ${target.headers.get('location') ?? '(no redirect)'}`;
    await target.body?.cancel();
  }
  throw new Error(`canonical ${canonical}${detail}, og:url ${og}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const path of archives) {
    try {
      await checkArchive(path);
      console.log('PASS', path);
    } catch (error) {
      console.error('FAIL', path, error.message);
      process.exitCode = 1;
    }
  }
}
