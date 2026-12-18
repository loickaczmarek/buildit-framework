'use strict';

// The three commands. `install` and `update` share one flow (update is install with
// the saved targets and no prompt); `status` only reads.
//
// Everything after the last await (extract, apply, record) is synchronous, and
// bin/buildit.js handles SIGINT/SIGTERM on the event loop: an interruption during the
// download exits at once with nothing on disk, and one during that synchronous section
// is held until it has finished and cleaned up its temporary and backup directories.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FatalError } = require('./errors');
const { resolveLatest, downloadArchive, releaseTagOf } = require('./source');
const { readArchive, extractSkills } = require('./archive');
const { planTarget, formatPlan, applyPlans } = require('./apply');
const project = require('./project');

function enterProject() {
  const root = project.projectRoot();
  process.chdir(root);
  console.log(`Project: ${root}`);
}

// matchesRecord(record, ref): ref is the recorded tag or the recorded full sha.
const matchesRecord = (record, ref) => Boolean(record) && ((record.tag !== 'none' && ref === record.tag) || ref === record.sha);
const sameTargets = (a, b) => b.length > 0 && a.join(', ') === b.join(', ');

async function targetsFor({ mode, cliTargets, saved, record, env }) {
  if (mode === 'update') {
    if (!record || saved.length === 0) throw new FatalError('Nothing is installed in this project: run `install` first');
    return saved;
  }
  if (cliTargets.length > 0) return cliTargets;
  return saved.length > 0 ? saved : project.promptTargets(env);
}

// install({ mode: 'install' | 'update', ref, cliTargets, dryRun, env })
async function install(opts) {
  const { ref, dryRun, env } = opts;
  enterProject();
  const record = project.readRecord();
  const saved = project.readSavedTargets();
  let targets = await targetsFor({ ...opts, saved, record });
  const wanted = ref || await resolveLatest(env);
  const upToDate = (tag, sha) => { console.log(`Already up to date: ${tag} (${sha})`); };
  if (matchesRecord(record, wanted) && sameTargets(targets, saved)) return upToDate(record.tag, record.sha);

  const archive = readArchive(await downloadArchive(wanted, env), wanted);
  const tag = releaseTagOf(wanted);
  console.log(`Resolved ${wanted}: tag=${tag} sha=${archive.sha}`);
  if (record && record.sha === archive.sha && record.tag === tag && sameTargets(targets, saved)) return upToDate(tag, archive.sha);

  targets = project.checkTargets(targets);
  const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildit-install-'));
  try {
    extractSkills(archive, extractDir);
    const plans = targets.map((t) => planTarget(t, archive.skills, extractDir));
    for (const plan of plans) console.log(formatPlan(plan));
    if (dryRun) return console.log('Dry run: nothing written');
    applyPlans(plans, extractDir);
  } finally {
    fs.rmSync(extractDir, { recursive: true, force: true });
  }

  if (!sameTargets(targets, saved)) project.saveTargets(targets);
  project.writeRecord(tag, archive.sha);
  for (const dropped of saved.filter((t) => !targets.includes(t))) console.log(`No longer managed (left untouched): ${dropped}`);
  console.log(`Installed ${tag} (${archive.sha}) into: ${targets.join(', ')}`);
  console.log('Next step: run /buildit-project-bootstrap in your agent to configure the project.');
  console.log('(buildit did not touch CLAUDE.md, guidelines or any other configuration value.)');
  return undefined;
}

// status({ ref, env }): reports installed vs latest and writes nothing.
async function status({ ref, env }) {
  enterProject();
  const record = project.readRecord();
  let latest;
  let sha;
  if (ref) {
    sha = matchesRecord(record, ref) ? record.sha : readArchive(await downloadArchive(ref, env), ref).sha;
    console.log(`ref: ${ref} (${sha})`);
  } else {
    latest = await resolveLatest(env);
    console.log(`latest: ${latest}`);
  }
  if (!record) {
    console.log('installed: none');
    return console.log('Status: not installed');
  }
  console.log(`installed: ${record.tag} (${record.sha})`);
  const current = ref ? sha === record.sha : latest === record.tag;
  return console.log(`Status: ${current ? 'up to date' : 'update available'}`);
}

module.exports = { install, status };
