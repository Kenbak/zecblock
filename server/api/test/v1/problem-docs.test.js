'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PROBLEM_TYPES, buildProblem } = require('../../v1/lib/problem');

const page = fs.readFileSync(path.join(__dirname, '../../../../app/docs/page.tsx'), 'utf8');
const documented = new Map(
  [...page.matchAll(/\['([a-z-]+)', (\d{3}), '/g)].map(([, slug, status]) => [slug, Number(status)]),
);

test('every problem type URI resolves to a documented anchor on zecblock.com/docs', () => {
  assert.match(page, /id=\{`error-\$\{slug\}`\}/);
  for (const [slug, { status }] of Object.entries(PROBLEM_TYPES)) {
    assert.equal(buildProblem(slug).type, `https://zecblock.com/docs#error-${slug}`);
    assert.equal(documented.get(slug), status, `${slug} is missing or has the wrong status in app/docs/page.tsx`);
  }
  assert.deepEqual([...documented.keys()].sort(), Object.keys(PROBLEM_TYPES).sort());
});

test('problem types never point at the retired CipherScan docs host', () => {
  assert.doesNotMatch(buildProblem('not-found').type, /cipherscan/);
});

test('the short HTTP table covers exactly the registered problem statuses', () => {
  const summary = page.slice(page.indexOf('<dl className={styles.errorList}'), page.indexOf('<h3>Problem types'));
  const statuses = [...summary.matchAll(/\['([\d/]+)', '/g)].flatMap(([, group]) => group.split('/').map(Number));
  assert.deepEqual(new Set(statuses), new Set(Object.values(PROBLEM_TYPES).map(problem => problem.status)));
});
