'use strict';
// Unit tests for the minimal tar reader (src/tar.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { parseTar } = require('../../src/tar');
const { makeTar, FAKE_SHA } = require('./fixture');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'buildit-tar-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const byPath = (entries) => Object.fromEntries(entries.map((e) => [e.path, e]));

test('regular files, directories and their types', () => {
  const { entries } = parseTar(makeTar([
    { name: 'top/', type: '5' },
    { name: 'top/a.txt', data: 'hello' },
    { name: 'top/link', type: '2', linkname: 'a.txt' },
    { name: 'top/hard', type: '1', linkname: 'top/a.txt' },
    { name: 'top/fifo', type: '6' },
  ]));
  const e = byPath(entries);
  assert.equal(e.top.type, 'dir');
  assert.equal(e['top/a.txt'].type, 'file');
  assert.equal(e['top/a.txt'].data.toString(), 'hello');
  assert.equal(e['top/link'].type, 'symlink');
  assert.equal(e['top/hard'].type, 'hardlink');
  assert.equal(e['top/fifo'].type, 'special');
});

test('the commit id comes from the global pax header', () => {
  assert.equal(parseTar(makeTar([{ name: 'a', data: 'x' }], { commit: FAKE_SHA })).commitId, FAKE_SHA);
  assert.equal(parseTar(makeTar([{ name: 'a', data: 'x' }])).commitId, null);
});

test('a real git archive: global header commit id and pax long path', () => {
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-q');
  const long = `${'y'.repeat(120)}.md`;
  fs.writeFileSync(path.join(repo, long), 'long');
  fs.writeFileSync(path.join(repo, 'short.md'), 'short');
  git('add', '-A');
  git('commit', '-qm', 'c');
  const out = path.join(tmp, 'a.tar');
  git('archive', '--prefix=p/', '-o', out, 'HEAD');
  const { commitId, entries } = parseTar(fs.readFileSync(out));
  assert.equal(commitId, git('rev-parse', 'HEAD'));
  assert.equal(byPath(entries)[`p/${long}`].data.toString(), 'long');
  assert.equal(byPath(entries)['p/short.md'].data.toString(), 'short');
});

test('ustar prefix field and GNU long names', () => {
  const dir = path.join(tmp, 'src');
  const deep = path.join(dir, 'd'.repeat(60), 'e'.repeat(60), 'file.txt'); // 125+ chars, splits on "/"
  fs.mkdirSync(path.dirname(deep), { recursive: true });
  fs.writeFileSync(deep, 'deep');
  const rel = path.relative(dir, deep);
  for (const format of ['ustar', 'gnu']) {
    const out = path.join(tmp, `${format}.tar`);
    execFileSync('tar', ['--format', format, '-cf', out, '-C', dir, rel]);
    const found = parseTar(fs.readFileSync(out)).entries.find((e) => e.type === 'file');
    assert.equal(found.path, rel, format);
    assert.equal(found.data.toString(), 'deep', format);
  }
});

test('a corrupted header checksum is rejected', () => {
  const tar = makeTar([{ name: 'a', data: 'x' }]);
  tar[0] ^= 0xff;
  assert.throws(() => parseTar(tar), /checksum/);
});

test('truncated and non-tar input is rejected', () => {
  const tar = makeTar([{ name: 'a', data: 'x'.repeat(2000) }]);
  assert.throws(() => parseTar(tar.subarray(0, 700)), /truncated/);
  assert.throws(() => parseTar(tar.subarray(0, 300)), /truncated|checksum/);
  assert.throws(() => parseTar(Buffer.from('this is definitely not a tar archive'.repeat(30))), /checksum|truncated/);
});

test('gunzip of a tar built here round-trips (sanity of the helper)', () => {
  const gz = zlib.gzipSync(makeTar([{ name: 'a', data: 'x' }]));
  assert.equal(parseTar(zlib.gunzipSync(gz)).entries[0].path, 'a');
});
