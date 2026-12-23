'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { POOL_IDS, FLOW_POOL_IDS } = require('../lib/pools');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const quotedPool = `(['"])(?:${POOL_IDS.join('|')})\\1`;

// Files that name pools side by side for another reason. Keep each reason true.
const NOT_A_POOL_LIST = {
  'lib/fact-cards.ts': 'search tags of a card',
  'lib/site-search.ts': 'search words for a page',
  'server/api/scripts/ask-core-admission.js': 'installed alone on the analytics host; its SQL is checked below',
  'server/api/scripts/audit-ask-data-confidence.js': 'installed alone on the analytics host; its SQL is checked below',
};

test('the registry holds the pools in launch order and the frontend styles each one', () => {
  assert.equal(new Set(POOL_IDS).size, POOL_IDS.length);
  assert.ok(FLOW_POOL_IDS.length > 0 && FLOW_POOL_IDS.every(id => POOL_IDS.includes(id)));
  const source = read('lib/shielded-pools.ts');
  const styles = source.slice(source.indexOf('const STYLES'), source.indexOf('/** Newest pool first. */'));
  assert.deepEqual([...styles.matchAll(/^ {2}(\w+): \{/gm)].map(match => match[1]).sort(), [...POOL_IDS].sort());
});

test('no source file retypes the pool list', () => {
  const list = new RegExp(`${quotedPool}(?:\\s*,\\s*(['"])(?:${POOL_IDS.join('|')})\\2){2,}`);
  const files = execFileSync('git', ['ls-files', '*.js', '*.mjs', '*.ts', '*.tsx'], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter(file => file && !/(^|\/)(tests?|dist|generated)\/|^(prototype|zcg|public)\//.test(file) && fs.existsSync(path.join(root, file)));
  const copies = files.filter(file => list.test(read(file)));
  assert.deepEqual(copies.filter(file => !NOT_A_POOL_LIST[file]), [], 'Use server/lib/pools.js, lib/shielded-pools.ts or lib/pool-registry.json');
  assert.deepEqual(Object.keys(NOT_A_POOL_LIST).filter(file => !copies.includes(file)), [], 'exceptions that no longer apply');
});

/** The pools the newest CHECK of each table accepts, reading migrations in order. */
function poolChecks() {
  const checks = {};
  for (const dir of ['server/deploy/sql', 'server/deploy/migrations']) {
    for (const file of fs.readdirSync(path.join(root, dir)).filter(name => name.endsWith('.sql')).sort()) {
      let table = null;
      const sql = read(`${dir}/${file}`).replace(/--.*$/gm, '');
      for (const [, named, values] of sql.matchAll(/(?:CREATE|ALTER) TABLE (?:IF (?:NOT )?EXISTS )?(?:ONLY )?(?:public\.)?(\w+)|CHECK \(pool IN \(([^)]*)\)\)/gi)) {
        if (named) table = named;
        else checks[table] = [...values.matchAll(/'([^']*)'/g)].map(match => match[1]);
      }
    }
  }
  return checks;
}

test('database constraints accept every pool they should', () => {
  const checks = poolChecks();
  assert.deepEqual(Object.keys(checks).sort(), ['post_quantum_flow_amounts', 'shielded_flows', 'shielded_pool_source_daily'], 'decide which pools a new constraint needs');
  assert.deepEqual([...checks.shielded_pool_source_daily].sort(), [...POOL_IDS].sort());
  assert.deepEqual([...checks.shielded_flows].sort(), [...POOL_IDS, 'mixed'].sort());
  assert.deepEqual([...checks.post_quantum_flow_amounts].sort(), ['', ...FLOW_POOL_IDS, 'mixed'].sort());
});

test('the analytics host scripts recognise every pool', () => {
  for (const file of ['server/api/scripts/ask-core-admission.js', 'server/api/scripts/audit-ask-data-confidence.js']) {
    const [, values] = read(file).match(/f\.pool NOT IN\s*\(([^)]*)\)/) || [];
    assert.ok(values, file);
    assert.deepEqual([...values.matchAll(/'([^']*)'/g)].map(match => match[1]).sort(), [...POOL_IDS, 'mixed'].sort(), file);
  }
});
