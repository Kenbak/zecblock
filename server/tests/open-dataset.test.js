'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file) {
  const code = ts.transpileModule(fs.readFileSync(path.resolve(file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', 'require', code)(m, m.exports, require);
  return m.exports;
}

const { DATASET_TABLES, openDatasetMarkdown } = load('lib/open-dataset.ts');

test('the dataset page lists exactly the published tables', () => {
  const catalogue = fs.readFileSync(path.resolve('server/open-data/catalogue.py'), 'utf8');
  const published = [...catalogue.matchAll(/^ {4}Dataset\('([a-z_]+)'/gm)].map(match => match[1]);
  const listed = DATASET_TABLES.flatMap(({ tables }) => tables.map(([id]) => id));
  assert.ok(published.length > 0);
  assert.deepEqual([...listed].sort(), [...published].sort());
  const markdown = openDatasetMarkdown();
  for (const id of listed) assert.ok(markdown.includes(`\`${id}\``), id);
});
