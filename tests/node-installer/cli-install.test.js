'use strict';
// AT-N1, AT-N2, AT-N3, AT-N7: the `install` command, offline.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createFixture, ROOT, LONG_NAME, read, exists, record, savedDirs } = require('./fixture');

let fx;
test.before(async () => { fx = await createFixture(); });
test.after(async () => { await fx.close(); });

const skill = (project, dir, name, file = 'SKILL.md') => read(path.join(project, dir, name, file));

// --- AT-N1 -----------------------------------------------------------------------

test('AT-N1: package.json declares bin, engines >= 18 and no dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.bin.buildit, 'bin/buildit.js');
  assert.match(pkg.engines.node, /^>=\s*18(\.\d+){0,2}$/);
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.version, '0.1.0');
  assert.ok(fs.existsSync(path.join(ROOT, pkg.bin.buildit)));
  assert.match(fs.readFileSync(path.join(ROOT, pkg.bin.buildit), 'utf8'), /^#!\/usr\/bin\/env node\n/);
});

test('AT-N1: --help lists install, update and status and works outside any project', async () => {
  const r = await fx.run(fx.dir, ['--help']);
  assert.equal(r.code, 0);
  for (const word of ['install', 'update', 'status', '--ref', '--target', '--dry-run']) assert.ok(r.out.includes(word), word);
});

// --- AT-N2: version resolution ----------------------------------------------------

test('AT-N2: default ref is the latest release (API), tag and sha printed and recorded', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(record(p, 'tag'), 'v0.2.0');
  assert.equal(record(p, 'sha'), fx.sha2);
  assert.ok(r.out.includes('v0.2.0') && r.out.includes(fx.sha2));
  assert.equal(read(path.join(p, '.buildit/installed-version')).split('\n').filter(Boolean).length, 2);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha v2\n');
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha', LONG_NAME), 'long name\n', 'pax long path survives');
  assert.ok(!exists(path.join(p, '.claude/skills/buildit-beta')), 'skill removed in the release is absent');
  assert.ok(!exists(path.join(p, '.claude/skills/other-skill')), 'non-buildit skills are never installed');
});

test('AT-N2: ls-remote fallback when the API fails: highest numeric semver, pre-releases ignored', async () => {
  const p = fx.newProject();
  fx.setApi(500, 'boom');
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  fx.setApi(200, JSON.stringify({ tag_name: 'v0.2.0' }));
  assert.equal(r.code, 0, r.out);
  assert.equal(record(p, 'tag'), 'v0.10.0', 'v0.10.0 > v0.9.0, v1.0.0-rc1 ignored');
});

test('AT-N2: ls-remote fallback when the API tag is not a release tag', async () => {
  const p = fx.newProject();
  fx.setApi(200, JSON.stringify({ tag_name: 'nightly' }));
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  fx.setApi(200, JSON.stringify({ tag_name: 'v0.2.0' }));
  assert.equal(r.code, 0, r.out);
  assert.equal(record(p, 'tag'), 'v0.10.0');
});

test('AT-N2: no release at all aborts with a hint and writes nothing', async () => {
  const p = fx.newProject();
  fx.setApi(404, '{}');
  const r = await fx.run(p, ['install', '--target', '.claude/skills'], { seams: { BUILDIT_GIT_URL: fx.empty } });
  fx.setApi(200, JSON.stringify({ tag_name: 'v0.2.0' }));
  assert.equal(r.code, 1);
  assert.match(r.stderr, /latest release.*--ref|--ref/s);
  assert.deepEqual(fs.readdirSync(p), ['.git']);
});

test('AT-N2: --ref tag installs exactly that tag', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install', '--ref', 'v0.1.0', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(record(p, 'tag'), 'v0.1.0');
  assert.equal(record(p, 'sha'), fx.sha1);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha v1\n');
  assert.equal(skill(p, '.claude/skills', 'buildit-beta', 'sub/deep.txt'), 'beta deep\n');
});

test('AT-N2: --ref main installs the latest commit with tag=none', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install', '--ref', 'main', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(record(p, 'tag'), 'none');
  assert.equal(record(p, 'sha'), fx.sha3);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha main\n');
});

test('AT-N2: --ref sha installs that commit with tag=none', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install', '--ref', fx.sha2, '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(record(p, 'tag'), 'none');
  assert.equal(record(p, 'sha'), fx.sha2);
});

// --- AT-N3: targets, prompt, saved config -----------------------------------------

test('AT-N3: two --target receive every buildit skill and are saved', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install', '--target', '.claude/skills', '--target', '.agents/skills']);
  assert.equal(r.code, 0, r.out);
  for (const d of ['.claude/skills', '.agents/skills']) {
    assert.equal(skill(p, d, 'buildit-alpha'), 'alpha v2\n');
    assert.equal(skill(p, d, 'buildit-gamma'), 'gamma v2\n');
    assert.ok(!exists(path.join(p, d, 'other-skill')));
    assert.deepEqual(fs.readdirSync(path.join(p, d)).filter((n) => n.startsWith('.buildit-')), []);
  }
  assert.equal(savedDirs(p), '.claude/skills, .agents/skills');
  const cfg = read(path.join(p, '.buildit/config.md'));
  assert.ok(cfg.startsWith('# Project Configuration\n'));
  assert.ok(cfg.includes('## Skills directories'));
});

for (const [answer, saved] of [['1', '.claude/skills'], ['2', '.agents/skills'], ['1,2', '.claude/skills, .agents/skills'], ['', '.claude/skills'], ['tools/skills', 'tools/skills']]) {
  test(`AT-N3: prompt answer '${answer}' installs, is saved and is reused by update without a prompt`, async () => {
    const p = fx.newProject();
    const tty = fx.answerFile(`${answer}\n`);
    const r = await fx.run(p, ['install'], { env: { BUILDIT_TTY: tty } });
    assert.equal(r.code, 0, r.out);
    assert.equal(savedDirs(p), saved);
    assert.equal(skill(p, saved.split(',')[0], 'buildit-alpha'), 'alpha v2\n');
    const u = await fx.run(p, ['update']);
    assert.equal(u.code, 0, u.out);
    assert.match(u.out, /Already up to date/);
  });
}

test('AT-N3: the prompt proposes Claude and Generic mode directories', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install'], { env: { BUILDIT_TTY: fx.answerFile('1\n') } });
  assert.ok(r.out.includes('.claude/skills (Claude mode)'));
  assert.ok(r.out.includes('.agents/skills (Generic mode)'));
});

test('AT-N3: no target, no saved target and no terminal fails clearly and writes nothing', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--target/);
  assert.deepEqual(fs.readdirSync(p), ['.git']);
});

test('AT-N3: install reuses the saved directories without flags', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--ref', 'v0.1.0', '--target', '.claude/skills', '--target', '.agents/skills']);
  const r = await fx.run(p, ['install']);
  assert.equal(r.code, 0, r.out);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha v2\n');
  assert.equal(skill(p, '.agents/skills', 'buildit-alpha'), 'alpha v2\n');
});

test('AT-N3: an existing config.md keeps every other line byte for byte', async () => {
  const p = fx.newProject();
  fs.mkdirSync(path.join(p, '.buildit'));
  const original = '# Project Configuration\n\n## Test command\nbash tests/run-all.sh\n\n## Base branch\nmain';
  fs.writeFileSync(path.join(p, '.buildit/config.md'), original);
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  const cfg = read(path.join(p, '.buildit/config.md'));
  assert.ok(cfg.startsWith(original));
  assert.equal(savedDirs(p), '.claude/skills');
});

test('AT-N3: an empty existing heading gets its value, neighbours untouched', async () => {
  const p = fx.newProject();
  fs.mkdirSync(path.join(p, '.buildit'));
  fs.writeFileSync(path.join(p, '.buildit/config.md'), '# Project Configuration\n\n## Skills directories\n\n## Base branch\ndevelop\n');
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  const cfg = read(path.join(p, '.buildit/config.md'));
  assert.equal(savedDirs(p), '.claude/skills');
  assert.equal((cfg.match(/^## Skills directories/gm) || []).length, 1);
  assert.ok(cfg.endsWith('## Base branch\ndevelop\n'));
});

test('AT-N3: a comment line under the heading is not a value and is preserved', async () => {
  const p = fx.newProject();
  fs.mkdirSync(path.join(p, '.buildit'));
  fs.writeFileSync(path.join(p, '.buildit/config.md'), '## Skills directories\n# one directory per skills folder\n\n## Base branch\nmain\n');
  assert.equal((await fx.run(p, ['install'])).code, 1, 'no value: no terminal');
  const r = await fx.run(p, ['install'], { env: { BUILDIT_TTY: fx.answerFile('2\n') } });
  assert.equal(r.code, 0, r.out);
  assert.equal(savedDirs(p), '.agents/skills');
  assert.ok(read(path.join(p, '.buildit/config.md')).includes('# one directory per skills folder'));
});

test('AT-N3: --target replaces the saved list and reports the dropped directory', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--target', '.claude/skills']);
  const r = await fx.run(p, ['install', '--target', '.agents/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(savedDirs(p), '.agents/skills');
  assert.match(r.out, /[Nn]o longer managed.*\.claude\/skills/);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha v2\n', 'dropped directory left untouched');
});

test('AT-N3: the same version with a new target still installs', async () => {
  const p = fx.newProject();
  await fx.run(p, ['install', '--target', '.claude/skills']);
  const r = await fx.run(p, ['install', '--ref', 'v0.2.0', '--target', '.agents/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(skill(p, '.agents/skills', 'buildit-alpha'), 'alpha v2\n');
});

test('AT-N3: install prints the next step and what it did not touch', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  assert.ok(r.out.includes('/buildit-project-bootstrap'));
  assert.match(r.out, /Installed v0\.2\.0/);
  assert.match(r.out, /CLAUDE\.md/);
});

// --- AT-N7: stdin and working directory -------------------------------------------

test('AT-N7: runs with a piped, non-terminal stdin', async () => {
  const p = fx.newProject();
  const r = await fx.run(p, ['install', '--target', '.claude/skills'], { input: 'ignored input\n' });
  assert.equal(r.code, 0, r.out);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha v2\n');
});

test('AT-N7: from a subdirectory the git top-level is the project root', async () => {
  const p = fx.newProject();
  const sub = path.join(p, 'sub', 'dir');
  fs.mkdirSync(sub, { recursive: true });
  const r = await fx.run(sub, ['install', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha v2\n');
  assert.deepEqual(fs.readdirSync(sub), []);
  assert.ok(r.out.includes(`Project: ${p}`));
});

test('AT-N7: outside any git repository the current directory is the project root', async () => {
  const p = fx.newProject({ git: false });
  const r = await fx.run(p, ['install', '--target', '.claude/skills']);
  assert.equal(r.code, 0, r.out);
  assert.equal(skill(p, '.claude/skills', 'buildit-alpha'), 'alpha v2\n');
});
