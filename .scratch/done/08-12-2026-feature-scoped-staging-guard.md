# feature-scoped-staging-guard

## Status
to-ship

## Branch
feature/2026-12-08-feature-scoped-staging-guard

## Worktree path
/home/loic-kaczmarek/mission/build-it-framework/.worktrees/feature/2026-12-08-feature-scoped-staging-guard

## Goal
Scope the staging contract between `buildit-feature-build` and `buildit-feature-validate` to the files the feature actually touches, so local work-in-progress or temporary files outside the feature no longer stop the flow (they were never at risk: the review reads only `git diff --cached` and ship's `git commit` commits only the index).
- Feature manifest: the tracking file gets a `## Files` section (empty in start's template). Build appends, deduplicated, every repo-relative path it created/modified/deleted/renamed in the cycle (rename: both paths; `.scratch/` excluded), in TDD and fix mode. Validate 5a appends the rules/guideline files it stages. A tracking file without the section (pre-existing) gets it created by build.
- Shared named block `**Staging guard criteria**`, verbatim in build §5 and validate §2a, registered in `tests/test-cross-skill-contracts.sh`. Based on `git [-C <worktree-path>] status --porcelain`: **blocking** = a `## Files` path that is untracked (`??`) or has unstaged changes (second column non-blank, incl. ` D`); **warning only** = untracked/unstaged paths outside `## Files` and outside `.scratch/`; staged paths outside `## Files` ("will be committed with the feature"); untracked paths whose path or basename appears in the staged diff ("possibly forgotten feature file").
- Build §5: stage `## Files` paths by explicit path, check with the criteria, stage any listed path still flagged. The `unrelated files block validation` stop is removed, together with build's Deliberate stop procedure (it no longer has any stop). Build's end message lists warnings, if any.
- Validate §2a: NO-GO only on blocking entries, or when `## Files` is missing/empty ("run build: no feature files recorded"). Warnings go into a "Warnings" part of the validation report, without affecting the verdict. When `## Worktree path` is `none` and out-of-feature changes exist, the report notes that the test suite ran on the working tree and its result may depend on them; suggest worktree mode.

## Acceptance Tests
- [ ] The start tracking template contains an empty `## Files` section; the tracking-sections list in `team-practices.md` and in the bootstrap template includes `Files`.
- [ ] Build §5 appends every created/modified/deleted/renamed path (both rename paths, `.scratch/` excluded, deduplicated) to `## Files` before staging, in TDD and fix mode, creating the section if missing.
- [ ] Build §5 and validate §2a carry an identical `**Staging guard criteria**` block, checked by `tests/test-cross-skill-contracts.sh`.
- [ ] The criteria block only on `## Files` paths that are untracked or have unstaged changes; paths outside the list are warnings.
- [ ] Build no longer contains the `unrelated files block validation` stop nor a Deliberate stop procedure; AT-7 of the contract test, the Last error writers list in `team-practices.md` and README line ~145 drop build as a writer.
- [ ] Validate returns NO-GO when `## Files` is missing or empty; with an untracked file outside the list and all listed paths staged, validate does not NO-GO at the staging guard and the file appears under the report's Warnings.
- [ ] The report flags an untracked file whose path or basename appears in the staged diff as a possibly forgotten feature file, without changing the verdict.
- [ ] The report flags staged paths outside `## Files` as "will be committed with the feature".
- [ ] Without a worktree, when out-of-feature changes exist, the report states that tests ran on the working tree and suggests worktree mode.
- [ ] Validate 5a appends the files it stages to `## Files`.
- [ ] The staging rule in `.claude/CLAUDE.md`, the bootstrap rules template and the README (build step 6, validate staging guard) describe the feature-scoped guard; the superseded wording (any untracked or unstaged file outside `.scratch/` as immediate NO-GO) no longer appears anywhere.
- [ ] `bash tests/run-all.sh` passes; obsolete assertions (AT-LE-2) are replaced by assertions on the new behaviour.

## Plan

All skill edits go in `skills/` only (`.claude/skills` is a tracked symlink to `../skills`). All work happens in the worktree; tests run with `cd <worktree> && bash tests/run-all.sh`. One coherent commit (core build↔validate contract + start, bootstrap, README, rules file, guidelines, tests).

### Step 1 — Failing tests first

1. `tests/test-cross-skill-contracts.sh`
   - AT-4: expected start template headings become `Status|Branch|Worktree path|Goal|Acceptance Tests|Plan|Progress|Files|` (`## Files` is the last template section, after `## Progress`). `TRACKING_HEADINGS` stays "template + Problems to fix + Last error", so the lists in team-practices and bootstrap must read `Status · Branch · Worktree path · Goal · Acceptance Tests · Plan · Progress · Files · Problems to fix · Last error`.
   - AT-6: add `check_named_block '**Staging guard criteria**' "$VALIDATE" "$BUILD" "$VALIDATE"` (reference = validate, min carriers = build + validate). Additionally assert the block lives inside the right step: `named_block` text found in `section "$BUILD" '### 5. '` and in `section "$VALIDATE" '### 2a.'`.
   - AT-6 content assertions on the block (whitespace-normalised): mentions `status --porcelain`, `## Files`, `??`, `second status column non-blank`, ` D`, `.scratch/`, `will be committed with the feature`, `possibly forgotten feature file`, and the words **Blocking** / **Warning**.
   - AT-7: the writer set becomes `"$VALIDATE" "$SHIP"`; build moves to the "is not a Last error writer" loop (it is a `buildit-feature-*` skill, so the existing loop covers it once the `case` excludes only validate and ship). Delete the build entry-status/unrelated-files assertions (lines ~267–272: `B52`, `stop_ref "AT-7: build unrelated-files stop"`, "restore the entry status", "no longer leaves the status at building"); keep "build step 1 records the entry status" only if the entry status is still used — it is not after the stop is removed (see step 3), so replace it with `absent_in_text` on `**entry status**` in build step 1.
   - AT-7 run: run step 5.3 must no longer reference build's `## Last error` (build never writes one): replace the three R53 assertions with `absent_in_text "AT-7: run 5.3 no longer reports a build Last error" "$R53" 'build stopped deliberately'` and keep `in_text` on `possible subagent failure`. Keep the 4 `[Clear a stale Last error …]` references in run unchanged (clearing before build is harmless and keeps a stale validate line from being misreported later) — the AT-7 count of 4 stays.
   - AT-7 docs: in the `TP_TPL_LE`/`TEAM_LE` loop, remove `build` from the required words and add an `absent_in_text` for `unrelated-files` (check the actual loop variable names when editing). README lifecycle: replace `in_text_re "AT-7: README lifecycle has build's deliberate stop"` with `absent_in_text` on `buildit-feature-build\` deliberate stop` and on `unrelated files block validation`.
   - New repo-wide absence check: for `"$S"/*/SKILL.md README.md .buildit/guidelines/*.md .claude/CLAUDE.md` → `require_absent` on `unrelated files block validation` and on the superseded validate wording `any untracked or unstaged file outside` (case-insensitive regex on the phrase, so both README and build/validate variants are caught).
2. `tests/test-buildit-feature-build.sh`
   - Replace AT-LE-2 with: build has no `**Deliberate stop procedure**` and no `## Deliberate stops` heading; step 5 has no `Last error`.
   - New AT-FILES-*: step 5 (section `### 5. `, normalised) contains: append to `## Files`; `created, modified, deleted or renamed`; `both the old and the new path`; `.scratch/` excluded; `deduplicated` / "already listed"; "create the section" when missing; "TDD and fix mode"; stages `## Files` paths by explicit path (`git [-C <worktree-path>] add`); never `git add -A`/`git add .`; the `**Staging guard criteria**` heading present in step 5; end message mentions warnings (section `## End of skill` contains `Warnings`).
   - `before_in` ordering: "append … `## Files`" appears before the `git [-C <worktree-path>] add` instruction in step 5.
3. `tests/test-buildit-feature-validate.sh`
   - Replace AT-STAGE-2 (NO-GO listing untracked/unstaged files) with: §2a NO-GO on blocking entries only; NO-GO when `## Files` is missing or empty with the reason text `run build: no feature files recorded`; warnings "do not affect the verdict"; warnings recorded under a `Warnings` part of the validation report; worktree-`none` note contains `test suite ran on the working tree` and suggests worktree mode. Keep AT-STAGE-1 and AT-STAGE-3.
   - New: §2a carries the `**Staging guard criteria**` heading; 5a (section `### 5a.`) appends each staged file to `## Files`; both end-of-skill messages (GO and NO-GO) include the `Warnings` part.
4. `tests/test-buildit-feature-start.sh`: template has `## Files` after `## Progress` with an empty body (no placeholder line other than an HTML comment or nothing — pick: empty body; assert the next non-empty line after `## Files` is the closing fence).
5. `tests/test-buildit-project-bootstrap.sh`: AT-TB-2 full list includes `Files`; rules-file template line asserts feature-scoped wording (`## Files`) and absence of `no relevant untracked or unstaged file remain`.
6. `tests/test-readme.sh`: README tracking template has `## Files`; build step 6 mentions `## Files`; validate "Staging guard" paragraph mentions `## Files`, `Warnings`, and NO-GO on missing/empty `## Files`; lifecycle table has no build deliberate-stop row; the `## Last error` template placeholder lists `(validate, ship)` not `(build, validate, ship)`.

Run `bash tests/run-all.sh` → the new assertions must fail for the right reason (text absent), not on shell errors.

### Step 2 — Start (`skills/buildit-feature-start/SKILL.md`)
- Step 3 template: append `## Files` as the last section after `## Progress`, empty body. Add one sentence after the `## Branch` contract: "**`## Files` contract** — the feature manifest: repo-relative paths, one per line as `- <path>`, appended by build (step 5) and validate (5a), read by the **Staging guard criteria** in build and validate. Start leaves it empty."

### Step 3 — Build (`skills/buildit-feature-build/SKILL.md`)
- Remove the whole `## Deliberate stops` section (procedure + paragraph). Build no longer writes `## Last error`.
- Step 1: remove the "entry status" recording sentence (no longer used once the stop is gone); keep "set the status to `building`".
- Step 5 rewritten:
  1. **Record** — append to `## Files` every repo-relative path created, modified, deleted or renamed during this cycle (TDD or fix mode): for a rename, both the old and the new path; skip paths under `.scratch/`; skip paths already listed (deduplicated); one `- <path>` line each. If the tracking file has no `## Files` section (created before this contract), create it after `## Progress`.
  2. **Stage** each `## Files` path that still exists or was deleted, by explicit path: `git [-C <worktree-path>] add -- <path>...` (`git add` on a deleted tracked path stages the deletion) — never `git add -A`/`git add .`.
  3. **Check** with `git [-C <worktree-path>] status --porcelain` against the criteria block below; stage any listed path still flagged as blocking. Collect warnings.
  4. Set status `to-validate`, clear "Problems to fix".
  - Insert the verbatim `**Staging guard criteria**` block inside step 5.
- End of skill: add "If the staging check produced warnings, list them: `Warnings: [path — reason]…` — they never block validation."

### Step 4 — Validate (`skills/buildit-feature-validate/SKILL.md`)
- §2a rewritten: (a) read `## Files`; missing or no path entry → NO-GO with blocking issue `run build: no feature files recorded` (skip tests/review/acceptance, go to "If NO-GO or FAIL"); (b) run porcelain, apply the verbatim **Staging guard criteria** block; any blocking entry → NO-GO listing them (same skip); (c) warnings → kept for the "Warnings" part of the validation report, verdict unaffected; (d) if `## Worktree path` is `none` and any untracked/unstaged path outside `## Files` (and outside `.scratch/`) exists, add a warning: "the test suite ran on the working tree, its result may depend on out-of-feature changes — consider worktree mode (`buildit-feature-start` with a worktree)".
- **Staging guard criteria** block (canonical text, verbatim in both skills):
  > Run `git [-C <worktree-path>] status --porcelain` and compare each path with the `## Files` list of the tracking file (for a rename line `R  old -> new`, consider both paths). Paths under `.scratch/` are workflow state and always ignored.
  > - **Blocking** — a `## Files` path that is untracked (`??`) or has unstaged changes (second status column non-blank, e.g. ` M`, `MM`, ` D`).
  > - **Warning** — an untracked or unstaged path outside `## Files`: local work outside the feature, never staged.
  > - **Warning** — a staged path outside `## Files`: "will be committed with the feature".
  > - **Warning** — an untracked path whose path or basename appears in the staged diff (`git [-C <worktree-path>] diff --cached`): "possibly forgotten feature file".
  > Warnings never block.
- Define the validation report: add a short paragraph before "If GO + PASS overall": "**Validation report** — the final message states the verdict and, when the staging guard produced any, a `Warnings` part listing each path with its reason; warnings never change the verdict." Add `[Warnings part — see "Validation report"]` reference in both end-of-skill messages (GO and NO-GO).
- 5a: after staging each touched rules/guideline file, append it to `## Files` (deduplicated). Fix the existing sentence "unstaged, the next cycle's staging guard would NO-GO" → now: listed in `## Files` so it is tracked by the guard and reaches the feature commit.
- Remove the old sentence "Files updated by step 5a in a previous cycle were staged by 5a, so they pass the guard" (replaced by the manifest).

### Step 5 — Feature-run (`skills/buildit-feature-run/SKILL.md`)
- Step 5.3: remove the `## Last error` branch (build never writes one); status unchanged → "possible subagent failure" message directly. Keep the stale-Last-error clear before build launch.

### Step 6 — Rules, guidelines, bootstrap, README
- `.claude/CLAUDE.md` staging rule → "Before setting status to `to-validate`, record every path created/modified/deleted/renamed during the build in the tracking file's `## Files` section (outside `.scratch/`), stage those paths explicitly, and check `git status --porcelain` with the Staging guard criteria — only a listed path left untracked or unstaged blocks validation; other local changes are warnings."
- Bootstrap rules template (line ~340): same rule text adapted (no backticks style as the current template uses). Bootstrap tracking-sections list (~385) and Last error line (~388) — must stay identical to team-practices (AT-7 `same`).
- `team-practices.md`: tracking sections list with `Files`; add a `Files:` line describing the manifest contract (writers build step 5 and validate 5a, read by the Staging guard criteria); Last error writers: validate, ship only (drop "build (unrelated-files stop …)"). Mirror the `Files:` line in the bootstrap team-practices template if that template carries the other per-section lines (check: it carries Branch/Progress/Last error lines → add `Files:` identically).
- `README.md`: tracking template gets `## Files` (+ placeholder `[feature manifest — paths appended by build and validate 5a; read by the staging guard]`); `## Last error` placeholder → `(validate, ship)`; lifecycle table: delete the build deliberate-stop row; build "What it does" step 6 → records paths in `## Files`, stages them, feature-scoped guard, warnings listed; add the same note under Fix mode (records + stages in fix mode too); validate "Staging guard" paragraph rewritten (NO-GO on missing/empty `## Files` or listed paths untracked/unstaged; other cases are Warnings in the report; no-worktree note); NO-GO step 1 (5a) mentions appending to `## Files`; feature-run section — check for any mention of build's Last error and drop it.
- `language-framework.md`: grep for staging/tracking mentions; update only if it restates the old guard.

### Step 7 — Verify
- `bash tests/run-all.sh` all green.
- `grep -rn "unrelated files block validation\|any untracked or unstaged file outside\|no relevant untracked or unstaged" skills README.md .buildit .claude/CLAUDE.md` → empty.
- `diff -q -r skills .claude/skills` sanity check.
- Record this feature's own `## Files` (dogfooding) and stage by explicit path.

### Self-critique (applied to the plan above)
- **Feature-run 5.3 was missing from the brief**: run reports "build stopped deliberately" from `## Last error`; once build never writes it, that branch is dead and an AT-7 assertion pins it. Added Step 5 + test changes. The 4 stale-clear references stay (count assertion unchanged) — clearing before build still prevents a stale validate/ship line from being misread.
- **Entry status becomes dead**: it existed only for the unrelated-files stop; remove it from build step 1 (YAGNI) and invert the AT-7 assertion. Check README/team-practices for "entry status" mentions (README lifecycle row being deleted is the only one known).
- **Rename parsing**: porcelain v1 prints `R  old -> new`; the criteria explicitly say to consider both paths. Paths with spaces are quoted by porcelain — out of scope, agent-interpreted; not tested.
- **Deleted files**: ` D` on a listed path is blocking; `git add -- <deleted path>` stages the deletion (git ≥ 2.0). A deleted file not listed → warning "untracked or unstaged path outside `## Files`" — acceptable.
- **5a staged files and cycle 2**: previously 5a files passed because staged; now they must also be in `## Files`, otherwise they would be "staged outside `## Files`" warnings (not blocking). 5a appends them, so no warning.
- **Missing/empty `## Files` NO-GO** is the migration path for in-flight tracking files: validate NO-GOs once with "run build: no feature files recorded", build then creates the section. Make sure validate's NO-GO path (5b) writes it to "Problems to fix" so build in fix mode reads it, and build fix mode still runs step 5 (it does: step 5 is shared by both modes).
- **"Empty"** must be defined: no line starting with `- ` under `## Files` (comments/blank lines ignored).
- **Heuristic false positives** (basename match, e.g. `index.js`): warning only, stated in the block. Basename match on very short names can be noisy — acceptable per brief.
- **Warnings visibility under feature-run**: validate's final message is the report, but feature-run does not relay subagent messages, so warnings may be invisible in a full run. Out of scope for this feature (not in the brief); record in Progress as a follow-up candidate rather than expanding scope.
- **Named block placement**: `check_named_block` discovers carriers via exact heading line in all SKILL.md and guidelines — the block must not also be quoted in README/team-practices with the exact heading line (README is not scanned, guidelines are: do not put the heading line alone in team-practices).
- **Block identity**: the block must not contain mode-specific wording (e.g. "build" vs "validate"); keep it neutral so it is verbatim in both.
- **README ↔ SKILL coupling** (team-practices "README consistency on structural changes"): build step 5 and validate 2a change structurally → README updated in the same commit (Step 6).
- **`.claude/skills` symlink**: edit `skills/` only, never write via `.claude/skills/`.
- **Test helper limits**: `named_block` ends at the next blank line / heading — check its definition in `tests/lib/assertions.sh` before writing the multi-line block (bullets must be contiguous, no blank line inside the block).

## Progress
- Build 08-12-2026: TDD cycle done, `bash tests/run-all.sh` 1443/1443. Follow-up candidate (out of scope): feature-run does not relay validate's final message, so staging Warnings may be invisible in a full run.
- Ship 08-12-2026 retro: single cycle, validate GO + PASS first pass; plan precise (self-critique caught the run 5.3 dead branch); no missing configuration. README validate NO-GO step 1 comma nit fixed at ship.

## Files
- .buildit/guidelines/team-practices.md
- .claude/CLAUDE.md
- README.md
- skills/buildit-feature-build/SKILL.md
- skills/buildit-feature-run/SKILL.md
- skills/buildit-feature-start/SKILL.md
- skills/buildit-feature-validate/SKILL.md
- skills/buildit-project-bootstrap/SKILL.md
- tests/test-buildit-feature-build.sh
- tests/test-buildit-feature-start.sh
- tests/test-buildit-feature-validate.sh
- tests/test-buildit-project-bootstrap.sh
- tests/test-cross-skill-contracts.sh
- tests/test-readme.sh
