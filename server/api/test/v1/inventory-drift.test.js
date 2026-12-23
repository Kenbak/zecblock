const test = require('node:test');
const assert = require('node:assert/strict');
const { buildQueryInventory } = require('../../v1/tools/query-inventory');
const { buildReference } = require('../../v1/tools/write-reference');
test('query inventory and frontend reference match authoritative route sources', () => {
  assert.deepEqual(require('../../v1/inventory/query-parameters.json'), buildQueryInventory());
  assert.deepEqual(require('../../../../lib/generated/api-reference.json'), buildReference());
});
test('shared page helpers retain limit/page for address metadata and cross-chain history', () => {
  const inventory = buildQueryInventory();
  for (const route of ['GET /v1/addresses/:address', 'GET /v1/crosschain/history']) {
    assert(inventory[route].includes('limit'), route);
    assert(inventory[route].includes('page'), route);
  }
});

test('downloadable spec contains exactly the public operations and stays in sync', () => {
  const { buildPublicSpec } = require('../../v1/tools/write-reference');
  const { MANIFEST } = require('../../v1/inventory/manifest');
  const spec = require('../../../../public/openapi-v1.json');
  assert.deepEqual(spec, buildPublicSpec());
  const operations = Object.entries(spec.paths).flatMap(([path, methods]) => Object.keys(methods).map(method => `${method.toUpperCase()} ${path}`));
  const expected = MANIFEST.filter(e => e.classification === 'public').map(e => `${e.method} ${e.v1.path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}')}`);
  assert.deepEqual(operations.sort(), expected.sort());
});

test('docs retain request bodies, ownership requirements and real pagination bounds', () => {
  const reference = buildReference();
  for (const route of reference.filter(e => e.method === 'POST')) assert(route.requestBody?.required?.length, route.path);
  const names = reference.find(e => e.path === '/v1/names');
  assert.equal(names.pagination, 'cursor');
  assert.equal(names.parameters.find(p => p.name === 'limit').schema.maximum, 500);
  assert.equal(names.parameters.find(p => p.name === 'limit').schema.default, 100);
  const blocks = reference.find(e => e.path === '/v1/blocks');
  assert.equal(blocks.parameters.find(p => p.name === 'limit').schema.default, 25);
  const deletion = reference.find(e => e.method === 'DELETE');
  assert.equal(deletion.parameters.find(p => p.name === 'X-Node-Token').required, true);
  for (const [path, field] of [['/v1/privacy/blend-check','amount'], ['/v1/network/price/at','date'], ['/v1/stats/shielded-daily','since'], ['/v1/privacy/recommended-swap-amounts','chain']]) {
    assert.equal(reference.find(e => e.path === path).parameters.find(p => p.name === field).required, true, path);
  }
  assert.deepEqual(reference.find(e => e.path === '/v1/crosschain/history').parameters.find(p => p.name === 'direction').schema.enum, ['inflow', 'outflow']);
});

test('existing public endpoint permalinks remain complete and unique', () => {
  const anchors = require('../../../../app/docs/anchors.json');
  const routes = buildReference().map(e => `${e.method} ${e.path}`);
  assert.deepEqual(Object.keys(anchors).sort(), routes.sort());
  assert.equal(new Set(Object.values(anchors)).size, routes.length);
});

test('every public query has usage guidance and no parameter retains placeholder copy', () => {
  for (const route of buildReference()) {
    for (const param of route.parameters) {
      const field = `${route.path} ${param.name}`;
      assert.doesNotMatch(param.description || '', /Endpoint-specific filter or range/i, field);
      if (param.in === 'query') assert.ok(param.description?.trim(), field);
    }
  }
  const query = path => Object.fromEntries(buildReference().find(r => r.path === path).parameters.map(p => [p.name, p]));
  const { min_zec } = query('/v1/transactions/shielded');
  assert.match(min_zec.description, /ZEC.*fee.*fully_shielded.*amount/);
  assert.equal(min_zec.schema.default, 0);
  assert.match(query('/v1/privacy/clusters').afterScore.description, /Unix seconds/);
  assert.match(query('/v1/transactions/:txid/linkability').tolerance.description, /no effect/);
});

test('public notes cover the manifest without exposing operational notes', () => {
  const { MANIFEST } = require('../../v1/inventory/manifest');
  const reference = buildReference();
  for (const entry of MANIFEST.filter(e => e.classification === 'public' && (e.v1.notes || e.v1.description))) {
    const { note } = reference.find(r => r.method === entry.method && r.path === entry.v1.path);
    assert.ok(note, entry.v1.path);
    assert.doesNotMatch(note, /migration \d|V1_|--rebuild|\bSQL\b|\bcache\b|BIGINT/i);
    for (const code of entry.v1.errorCodes || []) assert.ok(note.includes(code), code);
  }
});

test('capture targets are distinct public GETs with documented paths and filters', () => {
  const { TARGETS } = require('../../v1/tools/capture-openapi-examples');
  const reference = buildReference();
  const keys = new Set(TARGETS.map(t => t.key));
  assert.equal(keys.size, TARGETS.length);
  for (const { key, url, params } of TARGETS) {
    const route = reference.find(r => r.method === 'GET' && key === `GET ${r.path}`);
    assert.ok(route, key);
    const parsed = new URL(url, 'https://api.zecblock.com');
    assert.equal(parsed.pathname, route.path.replace(/:(\w+)/g, (_, name) => params[name]));
    for (const name of parsed.searchParams.keys()) assert.ok(route.query.includes(name), `${key} ${name}`);
  }
  for (const key of Object.keys(require('../../v1/openapi-examples.json'))) assert.ok(keys.has(key), key);
});
