const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText, { exports, require: name => dependencies[name] ?? require(name) });
  return exports;
}

const grantUtils = load('lib/newsletter/grant-utils.ts');
const parser = load('lib/newsletter/parser.ts', {
  './grant-utils': grantUtils,
  './tables': load('lib/newsletter/tables.ts'),
});

// Values come from a vm context; copy them into this realm for deepEqual.
function governance(body) {
  const section = parser.parseNewsletterContent(`## Governance & Grants\n\n${body}`).find((s) => s.kind === 'governance');
  return JSON.parse(JSON.stringify(section));
}

test('a block grant label keeps every listed item, not only the first', () => {
  const section = governance('**New this week:**\n- [Alpha](https://example.com/a)\n- [Beta](https://example.com/b)\n- Gamma');
  assert.deepEqual(section.grantGroups.map((g) => [g.label, g.items]), [
    ['New this week:', ['[Alpha](https://example.com/a)', '[Beta](https://example.com/b)', 'Gamma']],
  ]);
});

test('lists outside grant groups stay in the prose', () => {
  const section = governance([
    '**Approved:** Konclave',
    '',
    '**The treasuries.** As of block 1:',
    '- ZCG: 95,170.30 ZEC',
    '- Coinholder fund: 147,998.25 ZEC',
  ].join('\n'));
  assert.deepEqual(section.grantGroups.map((g) => [g.label, g.items]), [['Approved:', ['Konclave']]]);
  assert.match(section.prose, /95,170\.30 ZEC/);
  assert.match(section.prose, /147,998\.25 ZEC/);
});

test('a grant group ends at the first blank line', () => {
  const section = governance('**Declined:**\n- One\n- Two\n\nClosing note.');
  assert.deepEqual(section.grantGroups[0].items, ['One', 'Two']);
  assert.match(section.prose, /Closing note\./);
});

test('one comma-separated line under a label still splits into items', () => {
  const section = governance('**Declined:**\n\n- weave-zec (#233), QSTN V2 (#235) — all declined.');
  assert.deepEqual(section.grantGroups[0].items, ['weave-zec (#233)', 'QSTN V2 (#235) — all declined.']);
});

test('every published issue keeps each grant item it lists', () => {
  const dir = 'content/newsletter';
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const body = fs.readFileSync(`${dir}/${file}`, 'utf8').split(/^---$/m).slice(2).join('---');
    const section = parser.parseNewsletterContent(body).find((s) => s.kind === 'governance');
    if (!section) continue;
    for (const group of section.grantGroups) {
      assert.ok(group.items.length > 0, `${file}: "${group.label}" has no items`);
    }
  }
});
