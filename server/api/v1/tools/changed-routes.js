'use strict';

// Lists the public API routes a branch may affect, including through helpers,
// so docs, MCP, Zift and SDKs can be checked when no generated file changed.
//   node server/api/v1/tools/changed-routes.js [base]   (default origin/main)
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { MANIFEST } = require('../inventory/manifest');
const { getTools } = require('../mcp/catalog');
const root = path.resolve(__dirname, '../../../..');

// A helper used by more handlers than this is shared plumbing: name it once
// instead of listing most of the API.
const SHARED = 8;

/** Repository files a handler loads through relative requires, itself included. */
function closure(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  if (!file.endsWith('.js')) return seen;
  for (const [, request] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
    const target = path.join(path.dirname(file), request);
    const found = [target, `${target}.js`, `${target}.json`, path.join(target, 'index.js')]
      .find(candidate => fs.statSync(path.join(root, candidate), { throwIfNoEntry: false })?.isFile());
    if (found) closure(found, seen);
  }
  return seen;
}

function changedRoutes(changed) {
  const handlers = new Map([...new Set(MANIFEST.map(entry => entry.file))].map(file => [file, closure(file)]));
  const shared = [], hits = new Map();
  for (const file of changed) {
    const users = [...handlers].filter(([, files]) => files.has(file)).map(([handler]) => handler);
    if (users.length > SHARED) shared.push({ file, handlers: users.length });
    else for (const handler of users) hits.set(handler, [...(hits.get(handler) || []), file]);
  }
  const tools = new Map(getTools('mainnet').map(tool => [tool.path, tool.name]));
  const routes = MANIFEST.filter(entry => entry.classification === 'public' && hits.has(entry.file)).map(entry => ({
    route: `${entry.method} ${entry.v1.path}`, tool: (entry.method === 'GET' && tools.get(entry.v1.path)) || null, because: hits.get(entry.file),
  }));
  return { routes, shared };
}

if (require.main === module) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const [mergeBase] = git('merge-base', process.argv[2] || 'origin/main', 'HEAD');
  // Compare with the working tree so uncommitted and new files count too.
  const changed = new Set([...git('diff', '--name-only', mergeBase), ...git('ls-files', '--others', '--exclude-standard')]);
  const { routes, shared } = changedRoutes(changed);
  for (const { route, tool, because } of routes) console.log(`${route}${tool ? `  [MCP: ${tool}]` : ''}  <- ${because.join(', ')}`);
  for (const { file, handlers } of shared) console.log(`shared by ${handlers} handlers: ${file}`);
  if (!routes.length && !shared.length) console.log('No public API route is affected.');
}

module.exports = { changedRoutes };
