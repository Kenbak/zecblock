'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const { MANIFEST, jobHash, parseJobLine, evaluateJobs } = require('../deploy/release/jobs');
const { parseStatus } = require('../deploy/release/drift-report');
const { RULES, UNCHECKED, jobFreshness } = require('../lib/job-freshness');

const ROOT = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** Runs a fixed bash script; paths reach it as environment variables, never as code. */
const bash = (script, env, input = '') => spawnSync('bash', ['-c', script], { cwd: ROOT, env: { ...process.env, ...env }, input, encoding: 'utf8' });

/** A host that matches its jobs.json entry exactly. */
function matching(host) {
  const want = MANIFEST[host];
  const jobs = { units: {}, copies: {}, crontab: jobHash(want.crontab ? read(want.crontab) : '') };
  for (const file of want.units) {
    const name = path.basename(file);
    const off = !name.endsWith('.timer') || (want.disabled || []).includes(name);
    jobs.units[name] = { hash: jobHash(read(file)), enabled: off ? 'disabled' : 'enabled', active: off ? 'inactive' : 'active', dropins: want.dropins?.[name] || [] };
  }
  return jobs;
}

test('every deploy target lists its jobs and every listed file exists', () => {
  const targets = JSON.parse(read('server/deploy/release/targets.json')).targets.map(target => target.name);
  assert.deepEqual(Object.keys(MANIFEST).sort(), [...targets].sort());
  for (const [host, want] of Object.entries(MANIFEST)) {
    for (const file of [...want.units, ...(want.crontab ? [want.crontab] : [])]) assert.ok(fs.existsSync(path.join(ROOT, file)), `${host}: ${file}`);
    const names = want.units.map(file => path.basename(file));
    for (const name of [...(want.disabled || []), ...Object.keys(want.dropins || {})]) assert.ok(names.includes(name), `${host}: ${name} is not in units`);
  }
});

test('every timer in the repository is on a host or has a reason not to be', () => {
  // name: why no host in targets.json runs it.
  const ELSEWHERE = require('../deploy/release/jobs.json').elsewhere;
  const listed = new Set(Object.values(MANIFEST).flatMap(want => want.units));
  const timers = spawnSync('git', ['ls-files', 'server/*.timer'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split('\n');
  assert.ok(timers.length > 20);
  assert.deepEqual(timers.filter(file => !listed.has(file) && !ELSEWHERE[path.basename(file)]), []);
  for (const name of Object.keys(ELSEWHERE)) assert.ok(timers.some(file => path.basename(file) === name), `${name} no longer exists`);
});

test('a host that matches its files has no problems', () => {
  for (const host of Object.keys(MANIFEST)) assert.deepEqual(evaluateJobs(host, matching(host)), [], host);
});

test('each kind of job drift is reported', () => {
  const jobs = matching('mainnet-primary');
  jobs.crontab = 'other';
  delete jobs.units['cipherscan-prices.service'];
  jobs.units['cipherscan-prices.timer'].active = 'inactive';
  jobs.units['cipherscan-signals-v3.service'].hash = 'other';
  jobs.units['cipherscan-crosschain-backfill.timer'].enabled = 'enabled';
  jobs.units['cipherscan-supply-archive.service'].dropins = ['override.conf'];
  jobs.copies['cipherscan-attestations.service'] = { dir: '/opt/x', differs: ['a.js', 'b.js', 'c.js', 'd.js'] };
  jobs.copies['cipherscan-not-listed.service'] = { dir: '/opt/y', differs: ['a.js'] };
  assert.deepEqual(evaluateJobs('mainnet-primary', jobs).sort(), [
    'cipherscan-attestations.service runs a copy of the code that differs in a.js, b.js, c.js and 1 more',
    'cipherscan-crosschain-backfill.timer is enabled/inactive, expected off',
    'cipherscan-prices.service is not installed',
    'cipherscan-prices.timer is enabled/inactive, expected on',
    'cipherscan-signals-v3.service differs from server/deploy/cipherscan-signals-v3.service',
    'cipherscan-supply-archive.service has unlisted drop-ins override.conf',
    'crontab differs from server/deploy/crontab.production',
  ]);
  assert.deepEqual(evaluateJobs('mainnet-standby', { ...matching('mainnet-standby'), crontab: 'x' }), ['has a crontab, expected none']);
  assert.deepEqual(evaluateJobs('testnet', { ...matching('testnet'), crontab: 'unavailable' }), ['crontab could not be read']);
  assert.deepEqual(evaluateJobs('new-host', { units: {}, copies: {} }), ['no entry in jobs.json']);
});

test('host lines are parsed and the hash rule is the same in shell and JavaScript', () => {
  const text = '# note\n\n[Timer]\n  ; note\nOnCalendar=*:0/5\nPersistent=true';
  const helper = read('server/deploy/release/host.sh').match(/^job_hash\(\).*$/m)[0];
  const shell = spawnSync('bash', ['-c', `sha256sum() { shasum -a 256; }; ${helper}; job_hash`], { input: text, encoding: 'utf8' });
  assert.equal(shell.stdout.trim(), jobHash(text), shell.stderr);
  const empty = spawnSync('bash', ['-c', `set -euo pipefail; sha256sum() { shasum -a 256; }; ${helper}; job_hash`], { input: '', encoding: 'utf8' });
  assert.equal(empty.stdout.trim(), jobHash(''));
  const { jobs } = parseStatus(['head=abc', 'unit=a.timer hash=h enabled=enabled active=active dropins=', 'unit=a.service hash=h enabled=static active=inactive dropins=x.conf,y.conf',
    'crontab=c', 'copy=a.service dir=/opt/a differs=server/lib/x.js', 'copy=b.service dir=/opt/b differs='].join('\n'));
  assert.deepEqual(jobs.units['a.service'], { hash: 'h', enabled: 'static', active: 'inactive', dropins: ['x.conf', 'y.conf'] });
  assert.deepEqual(jobs.units['a.timer'].dropins, []);
  assert.equal(jobs.crontab, 'c');
  assert.deepEqual(jobs.copies, { 'a.service': { dir: '/opt/a', differs: ['server/lib/x.js'] }, 'b.service': { dir: '/opt/b', differs: [] } });
  assert.equal(parseJobLine('head=abc', jobs), false);
});

test('jobs_status reports a copied job, without a lib folder too', () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'jobs-status-'));
  try {
    const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
    write('units/cipherscan-a.service', '[Service]\n');
    write('checkout/server/jobs/a.js', 'new'); write('checkout/server/lib/b.js', 'same');
    write('copy/server/jobs/a.js', 'old'); write('copy/server/lib/b.js', 'same'); write('copy/server/lib/only-here.js', 'x');
    const host = read('server/deploy/release/host.sh');
    const body = host.slice(host.indexOf('job_hash()'), host.indexOf('# Tracked modifications'))
      .replaceAll('/etc/systemd/system', '"$TEST_DIR"/units').replace('/opt/*', '"$TEST_DIR"/*');
    const script = `set -euo pipefail; CHECKOUT="$TEST_DIR/checkout"; sha256sum() { shasum -a 256; }; priv() { echo hash; }
systemctl() { case "$*" in *WorkingDirectory*) echo "$TEST_DIR/copy" ;; is-enabled*) echo static; return 1 ;; is-active*) echo inactive; return 3 ;; *) echo ;; esac; }
${body}
jobs_status`;
    const run = bash(script, { TEST_DIR: dir });
    assert.equal(run.status, 0, run.stderr);
    const { jobs } = parseStatus(run.stdout);
    assert.deepEqual(jobs.copies['cipherscan-a.service'].differs, ['server/jobs/a.js']);
    assert.equal(jobs.units['cipherscan-a.service'].hash, jobHash('[Service]\n'));
    assert.equal(jobs.crontab, 'hash');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the crontab never leaves the host, only its hash', () => {
  const line = read('server/deploy/api-user/zecblock-deploy-priv').split('\n').find(l => l.includes('crontab-hash)'));
  assert.match(line, /sha256sum \| cut -d' ' -f1 ;;$/);
});

test('drift workflows cannot hide a failing report behind tee', () => {
  for (const file of ['drift.yml', 'deploy.yml']) {
    const text = read(`.github/workflows/${file}`);
    const step = text.slice(0, text.indexOf('drift-report.js')).split('- name:').pop();
    assert.match(step, /^ +shell: bash$/m, file);
  }
});

test('every job in crontab.production has a freshness rule or a reason', () => {
  const jobs = read('server/deploy/crontab.production').split('\n').filter(line => /^[0-9*]/.test(line))
    .map(line => line.includes('pgbackrest') ? 'pgbackrest' : line.match(/node ([\w-]+\.js)/)?.[1] || line.match(/([\w-]+\.sh)/)?.[1]);
  assert.ok(jobs.length > 15 && jobs.every(Boolean), jobs.join());
  const known = new Set([...RULES.map(rule => rule.job), ...Object.keys(UNCHECKED)]);
  assert.deepEqual([...new Set(jobs)].filter(job => !known.has(job)), []);
  assert.deepEqual([...known].filter(job => !jobs.includes(job)), []);
});

test('old, missing and unreadable data are stale; fresh data is not', async () => {
  const now = Date.parse('2026-12-23T12:00:00Z');
  const rules = ['fresh', 'old', 'empty', 'broken'].map(job => ({ job, maxHours: 3, sql: job }));
  const answers = { fresh: [{ at: new Date(now - 2 * 36e5) }], old: [{ at: '2026-12-08T03:00:00Z' }], empty: [{ at: null }] };
  const result = await jobFreshness({ query: async sql => { if (!answers[sql]) throw new Error('no table'); return { rows: answers[sql] }; } }, { now, rules });
  assert.deepEqual(result.stale, ['old', 'empty', 'broken']);
  assert.equal(result.healthy, false);
  assert.equal(result.jobs.fresh.ageHours, 2);
  assert.equal(result.jobs.broken.error, 'no table');
});

test('a job counts as failing only after failing for the whole grace period', () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'job-failures-'));
  const assess = (now, ...units) => {
    const run = bash('set -euo pipefail; source server/deploy/lib/job-failures.sh; assess_job_failures "$TEST_DIR/state" "$TEST_NOW" 180',
      { TEST_DIR: dir, TEST_NOW: String(now) }, units.map(unit => `${unit}\n`).join(''));
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  try {
    const start = 1_798_000_000;
    assert.equal(assess(start, 'a.service', '~b.service'), '');
    assert.equal(assess(start + 3600, '~a.service', 'b.service'), '');
    assert.equal(assess(start + 10_800, 'a.service', 'b.service'), 'a.service|180');
    assert.equal(assess(start + 11_000), '', 'recovered');
    assert.equal(assess(start + 11_600, 'a.service'), '', 'a new failure starts a new period');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('failed timer jobs are listed, running ones marked, disabled and own ones skipped', () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'job-units-'));
  try {
    for (const name of ['cipherscan-ok', 'cipherscan-bad', 'cipherscan-running', 'cipherscan-off', 'cipherscan-ops-health', 'zecblock-t@']) fs.writeFileSync(path.join(dir, `${name}.timer`), '');
    const script = `set -euo pipefail; source server/deploy/lib/job-failures.sh
systemctl() {
  if [[ "$1" == is-enabled ]]; then [[ "$2" == cipherscan-off.timer ]] && { echo disabled; return 1; }; echo enabled; return; fi
  local unit="\${*: -1}"
  case "$3" in
    Unit) echo "\${unit%.timer}.service" ;;
    ActiveState) case "$unit" in *running*) echo activating ;; *bad*) echo failed ;; *) echo inactive ;; esac ;;
    Result) [[ "$unit" == *ok* || "$unit" == *running* ]] && echo success || echo exit-code ;;
  esac
}
JOB_UNIT_DIR="$TEST_DIR" list_failed_jobs`;
    const run = bash(script, { TEST_DIR: dir });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.stdout.trim().split('\n').sort(), ['cipherscan-bad.service', '~cipherscan-running.service']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
