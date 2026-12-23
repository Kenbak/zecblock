'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MANIFEST } = require('../../v1/inventory/manifest');
const { SKIPPED_ROUTES, SKIPPED_PARAMS } = require('../../v1/inventory/mcp-policy');
const queryParameters = require('../../v1/inventory/query-parameters.json');
const { getTools } = require('../../v1/mcp/catalog');
const { isEligible } = require('../../v1/mcp/reader');
const { catalogueFor } = require('../../../../lib/ask/research-catalogue');

const tools = getTools('mainnet');
const eligible = MANIFEST.filter(isEligible).map(entry => entry.v1.path);
const skipped = SKIPPED_ROUTES.flatMap(group => group.routes);
const POLICY = 'server/api/v1/inventory/mcp-policy.js';

test('every eligible public route is an MCP tool or has a recorded reason not to be', () => {
  const decided = new Set([...tools.map(tool => tool.path), ...skipped]);
  assert.deepEqual(eligible.filter(path => !decided.has(path)), [], `Add a tool in v1/mcp/catalog.js or a reason in ${POLICY}`);
});

test('every query parameter of a tool is exposed or has a recorded reason not to be', () => {
  const undecided = tools.flatMap(tool => {
    const decided = new Set([...Object.keys(tool.schema.shape), ...(SKIPPED_PARAMS[tool.name] || []).flatMap(group => group.params)]);
    return (queryParameters[`GET ${tool.path}`] || []).filter(param => !decided.has(param)).map(param => `${tool.name}.${param}`);
  });
  assert.deepEqual(undecided, [], `Add the parameter to the tool or a reason in ${POLICY}`);
});

test('no skip outlives its route, parameter or tool', () => {
  assert.equal(new Set(skipped).size, skipped.length, 'a route is listed twice');
  assert.deepEqual(skipped.filter(path => !eligible.includes(path)), [], 'skipped routes that no longer exist or are not eligible');
  assert.deepEqual(skipped.filter(path => tools.some(tool => tool.path === path)), [], 'skipped routes that now have a tool');
  for (const [name, groups] of Object.entries(SKIPPED_PARAMS)) {
    const tool = tools.find(entry => entry.name === name);
    assert.ok(tool, `${name} is not a tool`);
    const params = groups.flatMap(group => group.params);
    assert.equal(new Set(params).size, params.length, `${name} lists a parameter twice`);
    for (const param of params) {
      assert.ok(queryParameters[`GET ${tool.path}`].includes(param), `${name}.${param} is not a route parameter`);
      assert.ok(!(param in tool.schema.shape), `${name}.${param} is now exposed`);
    }
  }
});

test('every reason is written, and the dataset or tool it points to exists', () => {
  const datasets = new Set(catalogueFor(true).map(dataset => dataset.id));
  const names = new Set(tools.map(tool => tool.name));
  for (const group of [...SKIPPED_ROUTES, ...Object.values(SKIPPED_PARAMS).flat()]) {
    assert.ok(group.reason.trim().length > 10, 'a skip needs a reason');
    if (/sql_query/.test(group.reason)) assert.ok(group.sql?.length, group.reason);
    for (const id of group.sql || []) assert.ok(datasets.has(id), `${id} is not a published dataset`);
    if (group.tool) assert.ok(names.has(group.tool), `${group.tool} is not a tool`);
  }
});

test('changed-routes finds routes behind a handler or helper edit and keeps shared plumbing short', () => {
  const { changedRoutes } = require('../../v1/tools/changed-routes');
  const list = changedRoutes(['server/api/routes/transactions/tx-lists.js']).routes;
  assert.deepEqual(list.find(entry => entry.route === 'GET /v1/transactions')?.tool, 'transactions');
  const helper = changedRoutes(['server/api/lib/post-quantum-network.js']).routes.map(entry => entry.route);
  assert.ok(helper.includes('GET /v1/quantum/stats'));
  const plumbing = changedRoutes(['server/api/lib/safe-log.js']);
  assert.equal(plumbing.routes.length, 0);
  assert.equal(plumbing.shared.length, 1);
  assert.deepEqual(changedRoutes(['app/page.tsx']), { routes: [], shared: [] });
});
