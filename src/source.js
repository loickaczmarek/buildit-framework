'use strict';

// Where the framework comes from: the latest release and a ref's archive.
// Downloaded content is untrusted data: this module only fetches bytes.
//
// Test seams (default: the public GitHub endpoints of the repository), internal and
// not user-facing:
//   BUILDIT_API_URL      JSON of the latest release (reads "tag_name")
//   BUILDIT_GIT_URL      repository used by `git ls-remote --tags` when the API fails
//   BUILDIT_ARCHIVE_URL  tar.gz archive URL; {ref} is replaced by the ref
//
// "Latest release" is defined once in
// .buildit/guidelines/team-practices.md#releases-and-versioning

const { execFileSync } = require('node:child_process');
const { FatalError } = require('./errors');

const REPO_SLUG = 'loickaczmarek/buildit-framework';
const RELEASE_RE = /^v\d+\.\d+\.\d+$/;
const TIMEOUT_MS = 30000;

const apiUrl = (env) => env.BUILDIT_API_URL || `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;
const gitUrl = (env) => env.BUILDIT_GIT_URL || `https://github.com/${REPO_SLUG}.git`;
const archiveUrl = (env, ref) => (env.BUILDIT_ARCHIVE_URL || `https://codeload.github.com/${REPO_SLUG}/tar.gz/{ref}`).replace(/\{ref\}/g, ref);

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'buildit-cli', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

async function tagFromApi(env) {
  try {
    const json = await (await get(apiUrl(env), { Accept: 'application/vnd.github+json' })).json();
    return json.tag_name;
  } catch {
    return null;
  }
}

function tagsFromGit(env) {
  let out;
  try {
    out = execFileSync('git', ['ls-remote', '--tags', '--refs', gitUrl(env)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: TIMEOUT_MS });
  } catch {
    return [];
  }
  return out.split('\n').map((line) => line.replace(/^.*refs\/tags\//, '')).filter((tag) => RELEASE_RE.test(tag));
}

const semver = (tag) => tag.slice(1).split('.').map(Number);
const compareSemver = (a, b) => {
  const [x, y] = [semver(a), semver(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
const highest = (tags) => tags.sort(compareSemver).pop() || null;

// releaseTagOf(ref): the tag recorded for ref: itself when it is a release tag, else none.
const releaseTagOf = (ref) => (RELEASE_RE.test(ref) ? ref : 'none');

async function resolveLatest(env) {
  const apiTag = await tagFromApi(env);
  const tag = RELEASE_RE.test(apiTag) ? apiTag : highest(tagsFromGit(env));
  if (!tag) throw new FatalError(`Could not determine the latest release of ${REPO_SLUG}: pass --ref <tag|branch|sha>`);
  return tag;
}

// downloadArchive(ref): the gzip bytes of the ref's archive, kept in memory.
async function downloadArchive(ref, env) {
  const url = archiveUrl(env, ref);
  try {
    return Buffer.from(await (await get(url)).arrayBuffer());
  } catch {
    throw new FatalError(`Download failed for ref '${ref}' (unknown ref or network error): ${url}`);
  }
}

module.exports = { resolveLatest, downloadArchive, releaseTagOf, RELEASE_RE };
