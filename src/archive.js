'use strict';

// Validates and extracts a release archive. The archive is untrusted data: it is
// parsed in memory, validated completely before anything is written, and only the
// regular files and directories of the buildit-* skills are ever extracted. Nothing
// from the archive is executed or sourced.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { parseTar } = require('./tar');
const { FatalError } = require('./errors');

const SKILL_NAME_RE = /^buildit-[a-z0-9-]+$/;
// The skills are a few hundred KB; this only bounds a decompression bomb.
const MAX_TAR_BYTES = 100 * 1024 * 1024;
const UNSAFE_PATH_RE = /^\/|(^|\/)\.\.(\/|$)|\\/;

// readArchive(gzipBuffer, ref) -> { sha, skills: [name], files: [{ rel, type, mode, data }] }
// where rel is relative to <top>/skills/.
function readArchive(gz, ref) {
  const fail = (message) => new FatalError(`Archive for '${ref}' ${message}`);
  if (gz[0] !== 0x1f || gz[1] !== 0x8b) throw new FatalError(`Download failed for ref '${ref}': not a gzip archive`);
  let parsed;
  try {
    parsed = parseTar(zlib.gunzipSync(gz, { maxOutputLength: MAX_TAR_BYTES }));
  } catch (err) {
    const reason = err.code === 'ERR_BUFFER_TOO_LARGE' ? 'expands to more than 100 MiB' : err.message;
    throw new FatalError(`Archive for '${ref}' cannot be read: ${reason}`);
  }
  const { commitId, entries } = parsed;
  if (!/^[0-9a-f]{40}$/.test(commitId || '')) throw fail('carries no commit id (not a git archive): refusing to record an unknown version');
  if (entries.some((e) => UNSAFE_PATH_RE.test(e.path))) throw fail('contains unsafe paths');
  const tops = new Set(entries.map((e) => e.path.split('/')[0]));
  if (tops.size !== 1) throw fail('has an unexpected layout');

  const prefix = `${[...tops][0]}/skills`;
  const inSkills = entries.filter((e) => e.path.startsWith(`${prefix}/`) || (e.path === prefix && e.type === 'dir'));
  if (inSkills.length === 0) throw fail('has no skills/ directory');
  if (entries.some((e) => (e.path === prefix || e.path.startsWith(`${prefix}/`)) && e.type !== 'file' && e.type !== 'dir')) {
    throw fail('contains a symlink or special file under skills/: refusing to install');
  }

  const files = inSkills.filter((e) => e.path !== prefix).map((e) => ({ ...e, rel: e.path.slice(prefix.length + 1) }));
  const skills = [...new Set(files.map((f) => f.rel.split('/')[0]))]
    .filter((name) => SKILL_NAME_RE.test(name) && files.some((f) => f.rel === `${name}/SKILL.md` && f.type === 'file'))
    .sort();
  if (skills.length === 0) throw fail('has no buildit skills under skills/');
  return { sha: commitId, skills, files: files.filter((f) => skills.includes(f.rel.split('/')[0])) };
}

// extractSkills(archive, dir): writes the buildit skills to <dir>/<skill>/...
function extractSkills(archive, dir) {
  try {
    for (const file of archive.files) {
      const dest = path.join(dir, file.rel);
      if (file.type === 'dir') {
        fs.mkdirSync(dest, { recursive: true, mode: 0o755 });
      } else {
        fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o755 });
        fs.writeFileSync(dest, file.data, { flag: 'wx', mode: file.mode & 0o111 ? 0o755 : 0o644 });
      }
    }
  } catch (err) {
    throw new FatalError(`Archive cannot be extracted: ${err.message}`);
  }
}

module.exports = { readArchive, extractSkills };
