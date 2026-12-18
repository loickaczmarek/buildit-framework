'use strict';

// Plans and applies the installation of the extracted skills into target directories.
// Per skill, the replacement is atomic (rename) with rollback; only directories named
// buildit-* are ever replaced or removed, everything else in a target is left alone.
// Stage and backup directories are removed in all cases.

const fs = require('node:fs');
const path = require('node:path');
const { FatalError } = require('./errors');

const SKILL_DIR_RE = /^buildit-[a-z0-9-]+$/;

const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// tree(dir): every path below dir with its type and content, for comparison and copy.
function tree(dir, rel = '') {
  const out = [];
  for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    const st = fs.lstatSync(path.join(dir, r));
    out.push({ rel: r, type: st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other' });
    if (st.isDirectory()) out.push(...tree(dir, r));
  }
  return out;
}

function sameTree(a, b) {
  const [ta, tb] = [tree(a), tree(b)];
  return ta.length === tb.length && ta.every((e, i) => e.rel === tb[i].rel && e.type === tb[i].type
    && (e.type !== 'file' || fs.readFileSync(path.join(a, e.rel)).equals(fs.readFileSync(path.join(b, e.rel)))));
}

function copyTree(from, to) {
  fs.mkdirSync(to);
  for (const { rel, type } of tree(from)) {
    if (type === 'dir') fs.mkdirSync(path.join(to, rel));
    else fs.copyFileSync(path.join(from, rel), path.join(to, rel));
  }
}

// planTarget(target, skills, extractDir) -> { target, added, updated, removed, unchanged }
function planTarget(target, skills, extractDir) {
  const plan = { target, added: [], updated: [], removed: [], unchanged: [] };
  for (const skill of skills) {
    const st = lstat(path.join(target, skill));
    if (!st) plan.added.push(skill);
    else if (st.isDirectory() && sameTree(path.join(target, skill), path.join(extractDir, skill))) plan.unchanged.push(skill);
    else plan.updated.push(skill);
  }
  if (isDir(target)) {
    plan.removed = fs.readdirSync(target).filter((n) => SKILL_DIR_RE.test(n) && !skills.includes(n) && isDir(path.join(target, n))).sort();
  }
  return plan;
}

function formatPlan({ target, added, updated, removed, unchanged }) {
  const line = (label, names) => (names.length ? [`  ${label} (${names.length}): ${names.join(' ')}`] : []);
  return [target, ...line('Added', added), ...line('Updated', updated), ...line('Removed', removed), ...line('Unchanged', unchanged)].join('\n');
}

const writes = (plan) => [...plan.added, ...plan.updated];
const stagePath = (plan, skill) => path.join(plan.target, `.buildit-new-${skill}`);
const backupPath = (plan, skill) => path.join(plan.target, `.buildit-old-${skill}`);

function swap(plan, skill) {
  const live = path.join(plan.target, skill);
  const backup = backupPath(plan, skill);
  fs.rmSync(backup, { recursive: true, force: true });
  const hadPrevious = lstat(live) !== null;
  try {
    if (hadPrevious) fs.renameSync(live, backup);
    fs.renameSync(stagePath(plan, skill), live);
  } catch (err) {
    if (hadPrevious && lstat(backup) && !lstat(live)) fs.renameSync(backup, live);
    throw new FatalError(`Could not install ${live} (previous version restored): ${err.message}`);
  }
}

// applyPlans(plans, extractDir): stages every skill first, then swaps and removes.
function applyPlans(plans, extractDir) {
  try {
    for (const plan of plans) {
      try {
        fs.mkdirSync(plan.target, { recursive: true });
        for (const skill of writes(plan)) {
          fs.rmSync(stagePath(plan, skill), { recursive: true, force: true });
          copyTree(path.join(extractDir, skill), stagePath(plan, skill));
        }
      } catch (err) {
        throw new FatalError(`Target not writable: ${plan.target} (${err.message})`);
      }
    }
    for (const plan of plans) {
      for (const skill of writes(plan)) swap(plan, skill);
      for (const skill of plan.removed) fs.rmSync(path.join(plan.target, skill), { recursive: true, force: true });
    }
  } finally {
    for (const plan of plans) {
      for (const skill of writes(plan)) {
        fs.rmSync(stagePath(plan, skill), { recursive: true, force: true });
        fs.rmSync(backupPath(plan, skill), { recursive: true, force: true });
      }
    }
  }
}

module.exports = { planTarget, formatPlan, applyPlans };
