// The public API runs as zecblock-api (server/deploy/api-user). These tests
// keep the env split fail-closed, the unit's secret masks in step with
// apply.sh, and dependency install scripts on an explicit allowlist.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '../..');
const dir = path.join(repo, 'server/deploy/api-user');
const { split, quote } = require(path.join(dir, 'split-env.js'));

// Fake credentials, assembled at runtime so secret scanners see no literal URL login.
const fakePw = ['api', 'pw', '0123456789'].join('');
const apiDb = `DB_USER=zecblock_api\nDB_PASSWORD=${fakePw}\n`;
const withLogin = (scheme, user, pass, rest) => `${scheme}://${user}${':'}${pass}${'@'}${rest}`;

test('split drops the writer login and keeps API settings', () => {
  const { text, dropped } = split('DB_HOST=localhost\nDB_NAME=zcash\nDB_USER=zcash_user\nDB_PASSWORD=writer-S3cret\nNODE_PATH=/x\nSERVICE_API_KEYS=a,b\nPORT=3001\n', apiDb);
  assert.deepEqual(dropped.sort(), ['DB_PASSWORD', 'DB_USER', 'NODE_PATH']);
  assert.match(text, /^DB_HOST=localhost$/m);
  assert.match(text, /^SERVICE_API_KEYS=a,b$/m);
  assert.doesNotMatch(text, /writer-S3cret|zcash_user|^DB_USER=|^DB_PASSWORD=/m);
});

test('split rewrites the replica login to zecblock_api', () => {
  const { text } = split(`DB_USER=zcash_user\nDB_PASSWORD=wr/it:er\nREPLICA_DATABASE_URL=${withLogin('postgres', 'zcash_user', 'wr%2Fit%3Aer', '10.0.0.2:5432/zcash')}\n`, apiDb);
  const url = new URL(text.match(/^REPLICA_DATABASE_URL=(.*)$/m)[1]);
  assert.equal(url.username, 'zecblock_api');
  assert.equal(decodeURIComponent(url.password), fakePw);
  assert.equal(url.host, '10.0.0.2:5432');
  assert.doesNotMatch(text, /wr%2Fit|wr\/it/);
});

test('split fails closed when any other value carries the writer password', () => {
  assert.throws(() => split(`DB_USER=zcash_user\nDB_PASSWORD=writerpw99\nOTHER_URL=${withLogin('postgres', 'zcash_user', 'writerpw99', 'h/db')}\n`, apiDb), /OTHER_URL contains the writer password/);
  assert.throws(() => split('DB_USER=zcash_user\nDB_PASSWORD=x\n', 'DB_USER=zcash_user\nDB_PASSWORD=x\n'), /zecblock_api/);
});

test('overrides replace a value for the API only and still pass the leak check', () => {
  const env = 'DB_USER=zcash_user\nDB_PASSWORD=writerpw99\nZEBRA_RPC_COOKIE_FILE=/root/.cache/zakura/.cookie\n';
  const { text } = split(env, apiDb, { ZEBRA_RPC_COOKIE_FILE: '/run/zecblock-api-cookie/cookie' });
  assert.match(text, /^ZEBRA_RPC_COOKIE_FILE=\/run\/zecblock-api-cookie\/cookie$/m);
  assert.throws(() => split(env, apiDb, { SOME_URL: withLogin('x', 'u', 'writerpw99', 'h') }), /SOME_URL contains the writer password/);
});

test('values are quoted for systemd EnvironmentFile', () => {
  assert.equal(quote('plain-value_1.2:3/4,5@6'), 'plain-value_1.2:3/4,5@6');
  assert.equal(quote('has space $HOME'), "'has space $HOME'");
  assert.equal(quote(`it's "q" \\ $x`), '"it\'s \\"q\\" \\\\ \\$x"');
  assert.throws(() => quote('a\nb'), /multi-line/);
});

test('the unit masks exactly the secret files apply.sh locks down', () => {
  const unit = fs.readFileSync(path.join(dir, '70-unprivileged.conf'), 'utf8');
  const masked = unit.match(/^InaccessiblePaths=(.*)$/m)[1].split(/\s+/).map((p) => p.replace(/^-\/root\/cipherscan\//, ''));
  const apply = fs.readFileSync(path.join(dir, 'apply.sh'), 'utf8');
  const secrets = apply.match(/^SECRETS=\(([^)]*)\)/m)[1].split(/\s+/).filter(Boolean);
  assert.deepEqual(masked.sort(), secrets.sort());
  for (const line of ['User=zecblock-api', 'TemporaryFileSystem=/root:ro /home:ro', 'BindReadOnlyPaths=/root/cipherscan', 'NoNewPrivileges=true',
    'CapabilityBoundingSet=', 'EnvironmentFile=/etc/zecblock/api.env', 'EnvironmentFile=/etc/zecblock/api-db.env']) {
    assert.ok(unit.split('\n').includes(line), `70-unprivileged.conf lacks ${line}`);
  }
  // api-db.env must come after api.env so the zecblock_api login wins.
  assert.ok(unit.indexOf('EnvironmentFile=/etc/zecblock/api-db.env') > unit.indexOf('EnvironmentFile=/etc/zecblock/api.env'));
});

// Dependencies whose install script is skipped on purpose, with the reason.
const SKIPPED = {
  'server/api/package-lock.json': { protobufjs: 'postinstall only checks optional CLI dependency versions' },
  'package-lock.json': {},
};

test('only allowlisted dependency install scripts run on deploy', () => {
  const host = fs.readFileSync(path.join(repo, 'server/deploy/release/host.sh'), 'utf8');
  assert.match(host, /npm ci --omit=dev --no-audit --no-fund --ignore-scripts\n/);
  assert.match(host, /\(cd server\/api && npm ci --omit=dev --no-audit --no-fund --ignore-scripts\)/);
  const rebuilt = host.match(/^ROOT_INSTALL_SCRIPTS=\(([^)]*)\)/m)[1].split(/\s+/).filter(Boolean);
  for (const [lockfile, skipped] of Object.entries(SKIPPED)) {
    const lock = JSON.parse(fs.readFileSync(path.join(repo, lockfile), 'utf8'));
    const allowed = new Set([...Object.keys(skipped), ...(lockfile === 'package-lock.json' ? rebuilt : [])]);
    const scripted = Object.entries(lock.packages).filter(([, p]) => p.hasInstallScript && !p.dev)
      .map(([k]) => k.replace(/^.*node_modules\//, ''));
    const unknown = scripted.filter((name) => !allowed.has(name));
    assert.deepEqual(unknown, [], `${lockfile}: new install scripts; add to ROOT_INSTALL_SCRIPTS in host.sh or SKIPPED here`);
  }
});

test('deploy targets name their SSH user', () => {
  const { targets } = JSON.parse(fs.readFileSync(path.join(repo, 'server/deploy/release/targets.json'), 'utf8'));
  for (const t of targets) assert.ok(['root', 'zecblock-deploy'].includes(t.sshUser), `${t.name} sshUser`);
  const config = fs.readFileSync(path.join(repo, 'server/deploy/release/write-ssh-config.sh'), 'utf8');
  assert.match(config, /User \$user/);
});
