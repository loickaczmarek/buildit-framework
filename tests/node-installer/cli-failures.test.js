'use strict';
// AT-N6 and the usage errors: every failure leaves the existing install untouched.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { BIN, createFixture, contentSnapshot, snapshot, read } = require('./fixture');

let fx;
let p; // a project with v0.2.0 installed into .claude/skills
test.before(async () => {
  fx = await createFixture();
  p = fx.newProject();
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  fs.mkdirSync(path.join(p, '.claude/skills/other-skill'));
  fs.writeFileSync(path.join(p, '.claude/skills/other-skill/SKILL.md'), 'mine\n');
  fs.writeFileSync(path.join(p, 'blocked'), 'not a directory\n');
  fs.mkdirSync(path.join(p, 'ro'));
});
test.after(async () => {
  fs.chmodSync(path.join(p, 'ro'), 0o755);
  await fx.close();
});

// Runs the CLI and checks exit code, message and that the project did not change.
async function fails(args, code, message, options) {
  const before = contentSnapshot(p);
  const r = await fx.run(p, args, options);
  assert.equal(r.code, code, r.out);
  assert.match(r.stderr, message);
  assert.equal(contentSnapshot(p), before, 'existing install untouched');
  assert.deepEqual(fs.readdirSync(fx.tmp), [], 'no temporary directory left behind');
  return r;
}

// --- AT-N6: runtime failures (exit 1) ------------------------------------------------

test('AT-N6: a download that fails (network error)', () =>
  fails(['install', '--ref', 'main'], 1, /Download failed/, { seams: { BUILDIT_ARCHIVE_URL: 'http://127.0.0.1:1/{ref}.tgz' } }));

test('AT-N6: an unknown ref', () => fails(['install', '--ref', 'nope-ref'], 1, /Download failed.*nope-ref/));

test('AT-N6: a body that is not gzip', () => fails(['install', '--ref', 'bad-garbage'], 1, /not a gzip archive/));

test('AT-N6: a truncated archive', () => fails(['install', '--ref', 'bad-truncated'], 1, /cannot be read|truncated/i));

test('AT-N6: a decompression bomb is refused', () => fails(['install', '--ref', 'bad-bomb'], 1, /expands to more than 100 MiB/));

test('AT-N6: an archive without skills/', () => fails(['install', '--ref', 'bad-noskills'], 1, /no skills\//));

test('AT-N6: an archive with only non-buildit skills', () => fails(['install', '--ref', 'bad-nobuildit'], 1, /no buildit skills/));

test('AT-N6: an archive with a symlink under skills/', () => fails(['install', '--ref', 'bad-symlink'], 1, /symlink or special file/));

test('AT-N6: an archive with a hardlink under skills/', () => fails(['install', '--ref', 'bad-hardlink'], 1, /symlink or special file/));

test('AT-N6: an archive with a special file under skills/', () => fails(['install', '--ref', 'bad-special'], 1, /symlink or special file/));

test('AT-N6: an archive with a ../ path', () => fails(['install', '--ref', 'bad-parent'], 1, /unsafe paths/));

test('AT-N6: an archive with an absolute path', () => fails(['install', '--ref', 'bad-absolute'], 1, /unsafe paths/));

test('AT-N6: an archive with two top-level directories', () => fails(['install', '--ref', 'bad-twotop'], 1, /unexpected layout/));

test('AT-N6: an archive that carries no commit id', () => fails(['install', '--ref', 'bad-nocommit'], 1, /commit id/));

test('AT-N6: a target whose parent is a regular file (second target is not installed either)', () =>
  fails(['install', '--ref', 'main', '--target', 'blocked/skills', '--target', '.claude/skills'], 1, /not writable/));

test('AT-N6: a read-only target parent', { skip: process.getuid && process.getuid() === 0 ? 'running as root' : false }, async () => {
  fs.chmodSync(path.join(p, 'ro'), 0o555);
  await fails(['install', '--ref', 'main', '--target', 'ro/skills', '--target', '.claude/skills'], 1, /not writable/);
});

test('AT-N6: a target that resolves to the project own skills/ directory', async () => {
  const own = fx.newProject();
  fs.mkdirSync(path.join(own, 'skills/buildit-own'), { recursive: true });
  fs.writeFileSync(path.join(own, 'skills/buildit-own/SKILL.md'), 'own\n');
  fs.mkdirSync(path.join(own, '.claude'));
  fs.symlinkSync('../skills', path.join(own, '.claude/skills'));
  const before = snapshot(own);
  const r = await fx.run(own, ['install', '--ref', 'main', '--target', '.claude/skills']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /own skills\/|would overwrite/);
  assert.equal(snapshot(own), before);
});

test('AT-N6: a failure on the second target leaves the record and config as they were', async () => {
  const q = fx.newProject();
  await fx.run(q, ['install', '--ref', 'v0.1.0', '--target', '.claude/skills']);
  fs.writeFileSync(path.join(q, 'blocked'), 'x');
  const before = contentSnapshot(q);
  const r = await fx.run(q, ['install', '--ref', 'main', '--target', '.claude/skills', '--target', 'blocked/skills']);
  assert.equal(r.code, 1);
  assert.equal(contentSnapshot(q), before);
  assert.match(read(path.join(q, '.buildit/installed-version')), /tag=v0\.1\.0/);
});

// --- Usage errors (exit 2) ------------------------------------------------------------

const usage = [
  [['install', '--ref', '../x'], /Invalid --ref/],
  [['install', '--ref=-x'], /Invalid --ref/],
  [['install', '--ref', 'a..b'], /Invalid --ref/],
  [['install', '--target', '../x'], /Invalid --target/],
  [['install', '--target', '/tmp/x'], /Invalid --target/],
  [['install', '--target', '.'], /Invalid --target/],
  [['install', '--target', 'a,b'], /Invalid --target/],
  [['install', '--ref'], /ref/],
  [['install', '--target'], /target/],
  [['install', '--frobnicate'], /[Uu]nknown option/],
  [['frobnicate'], /[Uu]nknown command/],
  [[], /[Mm]issing command/],
  [['install', 'extra'], /unexpected|[Uu]nknown/i],
  [['status', '--dry-run'], /--dry-run/],
  [['status', '--target', '.claude/skills'], /--target/],
  [['update', '--target', '.claude/skills'], /--target/],
];
for (const [args, message] of usage) {
  test(`usage error (exit 2): ${args.join(' ') || '(no arguments)'}`, async () => {
    const r = await fails(args, 2, message);
    assert.match(r.stderr, /Run with --help for usage\./);
  });
}

test('exit code 0 for --help even next to invalid options', async () => {
  const r = await fx.run(p, ['install', '--help', '--ref', '../x']);
  assert.equal(r.code, 0);
});

// --- Interruption ---------------------------------------------------------------------

// A server that accepts the connection and never answers: the CLI is stuck in the download.
function hangingServer() {
  const server = net.createServer((socket) => { socket.on('error', () => {}); });
  const connected = new Promise((resolve) => server.once('connection', resolve));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, connected, port: server.address().port })));
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  test(`${signal} during the download exits ${code} and leaves the install and the temp directory untouched`, async () => {
    const before = contentSnapshot(p);
    const { server, connected, port } = await hangingServer();
    const child = spawn(process.execPath, [BIN, 'install', '--ref', 'main'], {
      cwd: p,
      env: { PATH: process.env.PATH, HOME: fx.dir, TMPDIR: fx.tmp, ...fx.seams, BUILDIT_ARCHIVE_URL: `http://127.0.0.1:${port}/{ref}.tgz` },
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    const closed = new Promise((resolve) => child.on('close', (c, s) => resolve({ c, s })));
    await connected;
    child.kill(signal);
    const { c, s } = await closed;
    server.close();
    assert.equal(s, null, 'handled, not killed by the signal');
    assert.equal(c, code);
    assert.match(stderr, /interrupted/);
    assert.equal(contentSnapshot(p), before, 'existing install untouched');
    assert.deepEqual(fs.readdirSync(fx.tmp), [], 'no temporary directory left behind');
  });
}
