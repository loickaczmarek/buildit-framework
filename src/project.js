'use strict';

// The project the skills are installed into: its root, `.buildit/config.md`
// (`## Skills directories`), the installed version record and the target
// directories. Formats are defined once in .buildit/guidelines/:
//   - the record (name, keys, "tag=none" rule): team-practices.md#releases-and-versioning
//   - the heading and the Config value rule: language-framework.md
//
// Test seam: BUILDIT_TTY, a file read for the one-line answer of the prompt.

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');
const { FatalError } = require('./errors');
const { RELEASE_RE } = require('./source');

const CONFIG_FILE = path.join('.buildit', 'config.md');
const RECORD_FILE = path.join('.buildit', 'installed-version');
const CONFIG_HEADING = '## Skills directories';
const DEFAULT_TARGETS = { 1: '.claude/skills', 2: '.agents/skills' };

// --- Validation of command-line and config input ------------------------------------

const validRef = (ref) => /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref) && !ref.includes('..');

// normalizeTarget(dir): the project-relative directory, or null when unsafe.
function normalizeTarget(dir) {
  const t = dir.replace(/\/+$/, '').replace(/^(\.\/)+/, '');
  if (t === '' || t === '.' || t.startsWith('/') || t.includes(',') || /[\x00-\x1f\x7f]/.test(t)) return null;
  return t.split('/').includes('..') ? null : t;
}

// --- Project root ---------------------------------------------------------------------

function projectRoot() {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return process.cwd();
  }
}

// --- Files ----------------------------------------------------------------------------

const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// --- `## Skills directories` ------------------------------------------------------------

const trimEnd = (line) => line.replace(/[ \t\r]+$/, '');
const isHeading = (line) => /^##[ \t]/.test(line);
const isValueLine = (line) => !/^[ \t\r]*$/.test(line) && !line.startsWith('#');

// configDirs(text): the first non-empty, non-comment line under the heading, read only
// within the heading (the Config value rule); '' when absent.
function configDirs(text) {
  let on = false;
  for (const raw of (text || '').split('\n')) {
    const line = trimEnd(raw);
    if (isHeading(line)) {
      if (on) break;
      on = line === CONFIG_HEADING;
    } else if (on && isValueLine(line)) {
      return line;
    }
  }
  return '';
}

// withConfigDirs(text, value): the config with the heading's value set; every other
// line is kept as is. `text` is null when the file does not exist.
function withConfigDirs(text, value) {
  if (text === null) return `# Project Configuration\n\n${CONFIG_HEADING}\n${value}\n`;
  const lines = text.split('\n');
  const start = lines.findIndex((l) => trimEnd(l) === CONFIG_HEADING);
  if (start < 0) {
    let out = text.endsWith('\n') ? text : `${text}\n`;
    if (/\S/.test(out.slice(0, -1).split('\n').pop())) out += '\n';
    return `${out}${CONFIG_HEADING}\n${value}\n`;
  }
  let end = lines.findIndex((l, i) => i > start && isHeading(trimEnd(l)));
  if (end < 0) end = lines.length;
  const at = lines.findIndex((l, i) => i > start && i < end && isValueLine(trimEnd(l)));
  if (at < 0) lines.splice(start + 1, 0, value);
  else lines[at] = value;
  const out = lines.join('\n');
  return out.endsWith('\n') ? out : `${out}\n`;
}

// --- Installed version record -------------------------------------------------------------

// parseRecord(text) -> { tag, sha } or null when absent or malformed.
function parseRecord(text) {
  const field = (key) => ((text || '').match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1];
  const [tag, sha] = [field('tag'), field('sha')];
  return /^[0-9a-f]{40}$/.test(sha || '') && (tag === 'none' || RELEASE_RE.test(tag || '')) ? { tag, sha } : null;
}

const readRecord = () => parseRecord(readText(RECORD_FILE));
const writeRecord = (tag, sha) => writeAtomic(RECORD_FILE, `tag=${tag}\nsha=${sha}\n`);

// --- Targets ---------------------------------------------------------------------------------

// splitTargets(raw, source): "a, b" -> normalized directories; `source` names the origin in errors.
function splitTargets(raw, source) {
  return raw.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const dir = normalizeTarget(part);
    if (!dir) throw new FatalError(`Invalid directory '${part}' in ${source}`);
    return dir;
  });
}

const readSavedTargets = () => splitTargets(configDirs(readText(CONFIG_FILE)), CONFIG_FILE);
const saveTargets = (targets) => writeAtomic(CONFIG_FILE, withConfigDirs(readText(CONFIG_FILE), targets.join(', ')));

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.once('close', () => resolve(''));
    rl.question(question, (answer) => { resolve(answer); rl.close(); });
  });
}

// readAnswer(env, question): one line from BUILDIT_TTY (test seam) or from the terminal;
// null when there is neither.
async function readAnswer(env, question) {
  if (env.BUILDIT_TTY) {
    try {
      const answer = fs.readFileSync(env.BUILDIT_TTY, 'utf8').split('\n')[0];
      process.stderr.write(`${question}${answer}\n`);
      return answer;
    } catch {
      return null;
    }
  }
  return process.stdin.isTTY ? ask(question) : null;
}

async function promptTargets(env) {
  const answer = await readAnswer(env, [
    'Where should the skills be installed?',
    `  1) ${DEFAULT_TARGETS[1]} (Claude mode)`,
    `  2) ${DEFAULT_TARGETS[2]} (Generic mode)`,
    'Choose 1, 2, "1,2" or type directories, comma-separated [1]: ',
  ].join('\n'));
  if (answer === null) throw new FatalError('No target given and no terminal to ask on: pass --target <dir> (for example --target .claude/skills)');
  const parts = answer.split(',').map((part) => part.trim()).map((part) => DEFAULT_TARGETS[part] || part);
  return splitTargets(parts.join(',') || DEFAULT_TARGETS[1], 'the answer');
}

// realPath(p): the physical path; a missing tail is appended as is.
function realPath(p) {
  const rest = [];
  let head = p;
  while (!fs.existsSync(head) && !isLink(head)) {
    rest.unshift(path.basename(head));
    head = path.dirname(head);
  }
  return path.join(fs.realpathSync(head), ...rest);
}

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

// checkTargets(targets): fails unless every target can be created; drops duplicates.
function checkTargets(targets) {
  const own = fs.existsSync('skills') ? fs.realpathSync('skills') : null;
  const seen = new Set();
  const kept = [];
  for (const t of targets) {
    let nearest = t;
    while (!fs.existsSync(nearest) && !isLink(nearest)) nearest = path.dirname(nearest);
    try {
      if (!fs.statSync(nearest).isDirectory()) throw new Error('not a directory');
      fs.accessSync(nearest, fs.constants.W_OK | fs.constants.X_OK);
    } catch {
      throw new FatalError(`Target not writable: ${t}`);
    }
    const real = realPath(t);
    if (real === own) throw new FatalError(`Target ${t} is this project's own skills/ directory: installing would overwrite the skill sources`);
    if (!seen.has(real)) {
      seen.add(real);
      kept.push(t);
    }
  }
  return kept;
}

module.exports = {
  validRef, normalizeTarget, projectRoot, configDirs, withConfigDirs, parseRecord, readRecord, writeRecord,
  readSavedTargets, saveTargets, promptTargets, checkTargets,
};
