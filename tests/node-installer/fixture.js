'use strict';
// Offline fixture for the installer tests: a local git repository with tagged
// releases, `git archive` tarballs, hostile tarballs built by hand, and a
// loopback HTTP server standing in for GitHub. The CLI is pointed at it with
// the BUILDIT_* seams; no test reaches github.com.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const BIN = path.join(ROOT, 'bin', 'buildit.js');
const LONG_NAME = `${'x'.repeat(110)}.md`; // > 100 chars: forces a pax extended header
const FAKE_SHA = '0123456789abcdef0123456789abcdef01234567';

// --- Hand-built tar archives (hostile cases) ------------------------------------

function octal(value, width) {
  return value.toString(8).padStart(width - 1, '0') + '\0';
}

function tarHeader({ name, type = '0', size = 0, linkname = '', mode = 0o644 }) {
  const b = Buffer.alloc(512);
  b.write(name, 0, 100);
  b.write(octal(mode, 8), 100);
  b.write(octal(0, 8), 108);
  b.write(octal(0, 8), 116);
  b.write(octal(size, 12), 124);
  b.write(octal(0, 12), 136);
  b.write('        ', 148);
  b.write(type, 156);
  b.write(linkname, 157, 100);
  b.write('ustar\0', 257);
  b.write('00', 263);
  const sum = b.reduce((acc, byte) => acc + byte, 0);
  b.write(octal(sum, 7).slice(0, 6) + '\0 ', 148);
  return b;
}

function padded(data) {
  return Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = body.length + 1;
  while (String(len).length + body.length !== len) len = String(len).length + body.length;
  return `${len}${body}`;
}

// makeTar(entries, { commit }) -> raw tar buffer. entry: { name, type, data, linkname, mode }
function makeTar(entries, { commit } = {}) {
  const blocks = [];
  if (commit) {
    const data = Buffer.from(paxRecord('comment', commit));
    blocks.push(tarHeader({ name: 'pax_global_header', type: 'g', size: data.length }), padded(data));
  }
  for (const e of entries) {
    const data = Buffer.from(e.data || '');
    blocks.push(tarHeader({ ...e, size: e.type === '5' ? 0 : data.length }), padded(data));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

function goodEntries(top) {
  return [
    { name: `${top}/`, type: '5' },
    { name: `${top}/skills/`, type: '5' },
    { name: `${top}/skills/buildit-alpha/`, type: '5' },
    { name: `${top}/skills/buildit-alpha/SKILL.md`, data: 'alpha\n' },
  ];
}

// --- Snapshots -------------------------------------------------------------------

function walk(dir, rel = '') {
  const out = [];
  for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    const st = fs.lstatSync(path.join(dir, r));
    let detail = '';
    if (st.isSymbolicLink()) detail = fs.readlinkSync(path.join(dir, r));
    else if (st.isFile()) detail = crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, r))).digest('hex');
    out.push({ rel: r, st, detail });
    if (st.isDirectory()) out.push(...walk(dir, r));
  }
  return out;
}

// Every path with type, size, mtime and content hash: any write changes it.
function snapshot(dir) {
  return walk(dir).map(({ rel, st, detail }) => `${rel}|${st.mode.toString(8)}|${st.size}|${st.mtimeMs}|${detail}`).join('\n');
}

// Same without sizes and times: "the same files with the same bytes".
function contentSnapshot(dir) {
  return walk(dir).map(({ rel, st, detail }) => `${rel}|${st.isDirectory() ? 'd' : 'f'}|${detail}`).join('\n');
}

// --- Fixture ---------------------------------------------------------------------

async function createFixture() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'buildit-fx-')));
  const tmp = path.join(dir, 'tmp');
  const archives = path.join(dir, 'archives');
  const repo = path.join(dir, 'repo');
  const empty = path.join(dir, 'empty');
  fs.mkdirSync(tmp);
  fs.mkdirSync(archives);
  fs.mkdirSync(repo);

  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim();
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), content);
  };

  git(repo, 'init', '-q');
  git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  write('skills/buildit-alpha/SKILL.md', 'alpha v1\n');
  write(`skills/buildit-alpha/${LONG_NAME}`, 'long name\n');
  write('skills/buildit-beta/SKILL.md', 'beta v1\n');
  write('skills/buildit-beta/sub/deep.txt', 'beta deep\n');
  write('skills/other-skill/SKILL.md', 'other\n');
  write('README.md', 'readme\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'release 1');
  git(repo, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
  const sha1 = git(repo, 'rev-parse', 'HEAD');

  write('skills/buildit-alpha/SKILL.md', 'alpha v2\n');
  git(repo, 'rm', '-rq', 'skills/buildit-beta');
  write('skills/buildit-gamma/SKILL.md', 'gamma v2\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'release 2');
  for (const t of ['v0.2.0', 'v0.9.0', 'v0.10.0']) git(repo, 'tag', '-a', t, '-m', t);
  const sha2 = git(repo, 'rev-parse', 'HEAD');

  write('skills/buildit-alpha/SKILL.md', 'alpha main\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'unreleased');
  git(repo, 'tag', '-a', 'v1.0.0-rc1', '-m', 'rc1');
  const sha3 = git(repo, 'rev-parse', 'HEAD');

  for (const ref of ['v0.1.0', 'v0.2.0', 'v0.9.0', 'v0.10.0', 'main', sha1, sha2, sha3]) {
    git(repo, 'archive', '--format=tar.gz', `--prefix=buildit-framework-${ref}/`, '-o', path.join(archives, `${ref}.tgz`), ref);
  }

  // A repository without any release tag: the ls-remote fallback finds nothing.
  fs.mkdirSync(empty);
  git(empty, 'init', '-q');
  git(empty, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(empty, 'tag', '-a', 'v1.0.0-rc1', '-m', 'rc');

  // Hostile and broken archives, served as refs named bad-<case>.
  const top = 'bad-1';
  const add = (name, entries, opts = { commit: FAKE_SHA }) => {
    fs.writeFileSync(path.join(archives, `bad-${name}.tgz`), zlib.gzipSync(makeTar(entries, opts)));
  };
  add('noskills', [{ name: `${top}/`, type: '5' }, { name: `${top}/README.md`, data: 'r' }]);
  add('nobuildit', [...goodEntries(top).slice(0, 2), { name: `${top}/skills/other-skill/SKILL.md`, data: 'o' }]);
  add('symlink', [...goodEntries(top), { name: `${top}/skills/buildit-alpha/link`, type: '2', linkname: '/etc/passwd' }]);
  add('hardlink', [...goodEntries(top), { name: `${top}/skills/buildit-alpha/link`, type: '1', linkname: `${top}/skills/buildit-alpha/SKILL.md` }]);
  add('special', [...goodEntries(top), { name: `${top}/skills/buildit-alpha/fifo`, type: '6' }]);
  add('parent', [...goodEntries(top), { name: `${top}/skills/../../evil.txt`, data: 'x' }]);
  add('absolute', [...goodEntries(top), { name: '/tmp/evil.txt', data: 'x' }]);
  add('twotop', [...goodEntries(top), { name: 'other-top/file', data: 'x' }]);
  add('nocommit', goodEntries(top), {});
  add('good', goodEntries(top));
  fs.writeFileSync(path.join(archives, 'bad-garbage.tgz'), 'this is not an archive');
  // A decompression bomb: ~100 KB on the wire, 101 MiB once gunzipped (limit: 100 MiB).
  fs.writeFileSync(path.join(archives, 'bad-bomb.tgz'), zlib.gzipSync(Buffer.alloc(101 * 1024 * 1024)));
  const tarGz = zlib.gzipSync(makeTar(goodEntries(top), { commit: FAKE_SHA }).subarray(0, 1000));
  fs.writeFileSync(path.join(archives, 'bad-truncated.tgz'), tarGz);

  // Loopback server standing in for api.github.com and codeload.github.com.
  const state = { api: { status: 200, body: JSON.stringify({ tag_name: 'v0.2.0' }) }, archiveHits: [] };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/latest') {
      res.writeHead(state.api.status, { 'Content-Type': 'application/json' });
      return res.end(state.api.body);
    }
    if (pathname.startsWith('/archive/') && pathname.endsWith('.tgz')) {
      const ref = decodeURIComponent(pathname.slice('/archive/'.length, -4));
      state.archiveHits.push(ref);
      const file = path.join(archives, `${ref}.tgz`);
      if (!ref.includes('..') && fs.existsSync(file)) {
        res.writeHead(200);
        return res.end(fs.readFileSync(file));
      }
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  let counter = 0;
  const fx = {
    dir, tmp, repo, empty, sha1, sha2, sha3, base, LONG_NAME, FAKE_SHA,
    seams: {
      BUILDIT_API_URL: `${base}/api/latest`,
      BUILDIT_GIT_URL: repo,
      BUILDIT_ARCHIVE_URL: `${base}/archive/{ref}.tgz`,
    },
    setApi(status, body) { state.api = { status, body }; },
    archiveHits: () => state.archiveHits,
    clearHits: () => { state.archiveHits.length = 0; },
    newProject({ git: inGit = true } = {}) {
      counter += 1;
      const p = path.join(dir, `proj${counter}`);
      fs.mkdirSync(p);
      if (inGit) execFileSync('git', ['init', '-q'], { cwd: p });
      return p;
    },
    // Runs the CLI with the seams set. Resolves to { code, stdout, stderr, out }.
    run(cwd, args, { input = '', env = {}, seams = {} } = {}) {
      const child = spawn(process.execPath, [BIN, ...args], {
        cwd,
        env: { PATH: process.env.PATH, HOME: dir, TMPDIR: tmp, ...fx.seams, ...seams, ...env },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.stdin.on('error', () => {});
      child.stdin.end(input);
      return new Promise((resolve) => {
        child.on('close', (code) => resolve({ code, stdout, stderr, out: stdout + stderr }));
      });
    },
    answerFile(text) {
      const f = path.join(dir, `answer-${counter += 1}`);
      fs.writeFileSync(f, text);
      return f;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return fx;
}

// --- Readers over a project --------------------------------------------------------

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

function record(project, key) {
  const m = (read(path.join(project, '.buildit', 'installed-version')) || '').match(new RegExp(`^${key}=(.*)$`, 'm'));
  return m ? m[1] : null;
}

// First non-empty, non-comment line under "## Skills directories".
function savedDirs(project) {
  let on = false;
  for (const line of (read(path.join(project, '.buildit', 'config.md')) || '').split('\n')) {
    if (/^##[ \t]/.test(line)) { on = line.trim() === '## Skills directories'; continue; }
    if (on && line.trim() !== '' && !line.startsWith('#')) return line.trim();
  }
  return null;
}

module.exports = {
  ROOT, BIN, LONG_NAME, FAKE_SHA, createFixture, makeTar, goodEntries, snapshot, contentSnapshot, read, exists, record, savedDirs,
};
