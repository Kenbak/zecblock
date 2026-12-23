'use strict';

// Scheduled jobs on each host against jobs.json. The host sends hashes, never
// contents: the report is public and a crontab can hold secrets.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const MANIFEST = require('./jobs.json').hosts;

/** Same rule as job_hash in host.sh: comments and blank lines do not count. */
function jobHash(text) {
  const lines = text.split('\n').filter(line => !/^\s*([#;]|$)/.test(line));
  return createHash('sha256').update(lines.map(line => `${line}\n`).join('')).digest('hex');
}

function parseJobLine(line, jobs) {
  const unit = line.match(/^unit=(\S+) hash=(\S*) enabled=(\S*) active=(\S*) dropins=(\S*)$/);
  if (unit) {
    const [, name, hash, enabled, active, dropins] = unit;
    jobs.units[name] = { hash, enabled, active, dropins: dropins ? dropins.split(',') : [] };
    return true;
  }
  const copy = line.match(/^copy=(\S+) dir=(\S+) differs=(\S*)$/);
  if (copy) jobs.copies[copy[1]] = { dir: copy[2], differs: copy[3] ? copy[3].split(',') : [] };
  const crontab = line.match(/^crontab=(\S+)$/);
  if (crontab) jobs.crontab = crontab[1];
  return Boolean(copy || crontab);
}

function evaluateJobs(host, jobs, { manifest = MANIFEST, read = file => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8') } = {}) {
  const want = manifest[host];
  if (!want) return ['no entry in jobs.json'];
  const problems = [];
  if (jobs.crontab === 'unavailable' || !jobs.crontab) problems.push('crontab could not be read');
  else if (jobs.crontab !== jobHash(want.crontab ? read(want.crontab) : '')) {
    problems.push(want.crontab ? `crontab differs from ${want.crontab}` : 'has a crontab, expected none');
  }
  for (const file of want.units) {
    const name = path.basename(file);
    const unit = jobs.units[name];
    if (!unit) { problems.push(`${name} is not installed`); continue; }
    if (unit.hash !== jobHash(read(file))) problems.push(`${name} differs from ${file}`);
    if (name.endsWith('.timer')) {
      const off = (want.disabled || []).includes(name);
      if ((unit.enabled === 'enabled') === off || (unit.active === 'active') === off) {
        problems.push(`${name} is ${unit.enabled}/${unit.active}, expected ${off ? 'off' : 'on'}`);
      }
    }
    const extra = unit.dropins.filter(dropin => !(want.dropins?.[name] || []).includes(dropin));
    if (extra.length) problems.push(`${name} has unlisted drop-ins ${extra.join(', ')}`);
  }
  const wanted = new Set(want.units.map(file => path.basename(file)));
  for (const [name, { differs }] of Object.entries(jobs.copies)) {
    if (!wanted.has(name) || !differs.length) continue;
    const more = differs.length > 3 ? ` and ${differs.length - 3} more` : '';
    problems.push(`${name} runs a copy of the code that differs in ${differs.slice(0, 3).join(', ')}${more}`);
  }
  return problems;
}

module.exports = { MANIFEST, jobHash, parseJobLine, evaluateJobs };
