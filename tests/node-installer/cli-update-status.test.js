'use strict';
// AT-N4, AT-N5: `update`, `status`, `--dry-run`, offline.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createFixture, read, exists, record, snapshot, contentSnapshot } = require('./fixture');

let fx;
test.before(async () => { fx = await createFixture(); });
test.after(async () => { await fx.close(); });

const alpha = (p, d = '.claude/skills') => read(path.join(p, d, 'buildit-alpha', 'SKILL.md'));

// --- AT-N4 -------------------------------------------------------------------------

test('AT-N4: update on an up-to-date install changes nothing, downloads nothing and says so', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--target', '.claude/skills']);
  const before = snapshot(p);
  fx.clearHits();
  const r = await fx.run(p, ['update']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Already up to date/);
  assert.equal(snapshot(p), before);
  assert.deepEqual(fx.archiveHits(), []);
});

test('AT-N4: install --ref on the recorded tag or sha is up to date without a download', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--target', '.claude/skills']);
  const before = snapshot(p);
  fx.clearHits();
  for (const ref of ['v0.2.0', fx.sha2]) {
    const r = await fx.run(p, ['install', '--ref', ref]);
    assert.match(r.out, /Already up to date/, ref);
  }
  assert.equal(snapshot(p), before);
  assert.deepEqual(fx.archiveHits(), []);
});

test('AT-N4: after a newer release, update refreshes skills, adds new ones and removes the ones no longer shipped', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--ref', 'v0.1.0', '--target', '.claude/skills']);
  const target = path.join(p, '.claude/skills');
  fs.mkdirSync(path.join(target, 'other-skill'));
  fs.mkdirSync(path.join(target, 'my-own'));
  fs.writeFileSync(path.join(target, 'other-skill/SKILL.md'), 'mine\n');
  fs.writeFileSync(path.join(target, 'my-own/SKILL.md'), 'mine too\n');
  fs.writeFileSync(path.join(target, 'notes.txt'), 'stray\n');
  const foreign = ['other-skill', 'my-own'].map((n) => contentSnapshot(path.join(target, n))).join('|') + read(path.join(target, 'notes.txt'));

  const r = await fx.run(p, ['update']);
  assert.equal(r.code, 0, r.out);
  assert.equal(record(p, 'tag'), 'v0.2.0');
  assert.equal(alpha(p), 'alpha v2\n');
  assert.equal(read(path.join(target, 'buildit-gamma/SKILL.md')), 'gamma v2\n');
  assert.ok(!exists(path.join(target, 'buildit-beta')));
  assert.match(r.out, /Added.*buildit-gamma/);
  assert.match(r.out, /Updated.*buildit-alpha/);
  assert.match(r.out, /Removed.*buildit-beta/);
  const after = ['other-skill', 'my-own'].map((n) => contentSnapshot(path.join(target, n))).join('|') + read(path.join(target, 'notes.txt'));
  assert.equal(after, foreign, 'non-buildit skills and stray files keep their bytes');
  assert.deepEqual(fs.readdirSync(target).filter((n) => n.startsWith('.buildit-')), []);
});

test('AT-N4: a symlinked buildit skill is replaced, never followed', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--ref', 'v0.1.0', '--target', '.claude/skills']);
  const outside = path.join(fx.dir, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'SKILL.md'), 'keep\n');
  const link = path.join(p, '.claude/skills/buildit-alpha');
  fs.rmSync(link, { recursive: true });
  fs.symlinkSync(outside, link);
  const r = await fx.run(p, ['update']);
  assert.equal(r.code, 0, r.out);
  assert.equal(read(path.join(outside, 'SKILL.md')), 'keep\n');
  assert.ok(fs.lstatSync(link).isDirectory() && !fs.lstatSync(link).isSymbolicLink());
  assert.equal(alpha(p), 'alpha v2\n');
});

test('AT-N4: update before any install fails clearly and writes nothing', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['update']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Nothing is installed.*install/s);
  assert.deepEqual(fs.readdirSync(p), ['.git']);
});

test('AT-N4: update with a record but no saved targets fails clearly', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--target', '.claude/skills']);
  fs.rmSync(path.join(p, '.buildit/config.md'));
  const r = await fx.run(p, ['update']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Nothing is installed/);
});

test('AT-N4: update never prompts, even on a terminal seam', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['update'], { env: { BUILDIT_TTY: fx.answerFile('1\n') } });
  assert.equal(r.code, 1);
  assert.ok(!r.out.includes('Where should the skills be installed'));
});

// --- AT-N5 -------------------------------------------------------------------------

test('AT-N5: status on a fresh project writes nothing and reports not installed', async () => {
  const p = fx.newProject({ git: false });
  const before = snapshot(p);
  const r = await fx.run(p, ['status']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /latest: v0\.2\.0/);
  assert.match(r.out, /installed: none/);
  assert.match(r.out, /Status: not installed/);
  assert.equal(snapshot(p), before);
});

test('AT-N5: status reports installed vs latest and writes nothing', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--ref', 'v0.1.0', '--target', '.claude/skills']);
  const before = snapshot(p);
  const r = await fx.run(p, ['status']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /latest: v0\.2\.0/);
  assert.match(r.out, new RegExp(`installed: v0\\.1\\.0 \\(${fx.sha1}\\)`));
  assert.match(r.out, /Status: update available/);
  const main = await fx.run(p, ['status', '--ref', 'main']);
  assert.ok(main.out.includes(fx.sha3));
  assert.match(main.out, /Status: update available/);
  assert.equal(snapshot(p), before);
  await fx.run(p, ['update']);
  const after = await fx.run(p, ['status']);
  assert.match(after.out, /Status: up to date/);
});

test('AT-N5: --dry-run lists the changes and writes nothing (fresh project)', async () => {
  const p = fx.newProject();
  const before = snapshot(p);
  const r = await fx.run(p, ['install', '--dry-run', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Added.*buildit-alpha/);
  assert.match(r.out, /Dry run: nothing written/);
  assert.equal(snapshot(p), before);
});

test('AT-N5: --dry-run on an installed project (install and update) writes nothing', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--ref', 'v0.1.0', '--target', '.claude/skills']);
  const before = snapshot(p);
  for (const args of [['update', '--dry-run'], ['install', '--dry-run']]) {
    const r = await fx.run(p, args);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Updated.*buildit-alpha/);
    assert.match(r.out, /Removed.*buildit-beta/);
    assert.equal(snapshot(p), before, args.join(' '));
  }
});

test('AT-N5: status and --dry-run leave no temporary directory behind', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--dry-run', '--target', '.claude/skills']);
  await fx.run(p, ['status', '--ref', 'main']);
  assert.deepEqual(fs.readdirSync(fx.tmp), []);
});
