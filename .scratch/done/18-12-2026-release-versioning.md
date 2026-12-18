# release-versioning

## Status
to-ship

## Branch
feat/installer

## Worktree path
none

## Goal
The framework has no version today: no git tag, no release. The installer (`task-skills-installer`) needs a stable, resolvable notion of "latest release". Introduce semantic versioning, publish a first release on the public GitHub repository, and document how a release is cut so the installer can resolve "latest release" without guessing.

Scope:
- Versioning scheme: semver tags `vMAJOR.MINOR.PATCH`, first tag `v0.1.0` (pre-1.0: the skill contracts may still change).
- Release procedure documented once in `.buildit/guidelines/team-practices.md` (when to bump, how to tag from `main` after the tests pass, `gh release create` with generated notes) and linked from the README.
- Decide and document how a project's installed version is recorded (consumed by `task-skills-installer`), without duplicating that decision in two places.

Out of scope: automating releases in CI, a CHANGELOG file (generated release notes are enough, YAGNI), publishing to a package registry.

Plan task: `.scratch/plan/task-release-versioning.md` (status owned by the orchestrator).

## Acceptance Tests
1. `.buildit/guidelines/team-practices.md` describes the semver scheme and the release procedure (tag format, branch, pre-release checks, `gh release create`).
2. The README links to the release procedure and tells users which version they get by default.
3. A first tag `v0.1.0` exists on `main` and a GitHub Release is published for it (verified with `gh release view v0.1.0`). **MANUAL / post-merge**: no phase may push, tag or publish (user constraint); to be run by the maintainer after this branch is merged into `main`, following the documented procedure.
4. `gh release view --json tagName` (or the GitHub `releases/latest` endpoint) returns `v0.1.0` as the latest release. **MANUAL / post-merge**: same reason, verified right after step 3.
5. `bash tests/run-all.sh` passes, with an assertion covering the documented release procedure.

## Plan
Constraints read from `.scratch/shared-context.md`: empty, nothing to integrate. Work stays on `feat/installer` (user constraint); no worktree. No push, no tag, no release in any phase.

### Decisions
- **Where the decision lives.** One new top-level section `## Releases and versioning` in `.buildit/guidelines/team-practices.md` (anchor `#releases-and-versioning`), placed after `## Branches`. It holds the scheme, the bump rules, the release procedure and the installed-version record. The README and the installer only link to it and never restate its content (DRY, single source of truth, as the guideline-reference rule already requires).
- **Scheme.** Annotated tags `vMAJOR.MINOR.PATCH`, always created on `main`. First tag `v0.1.0`. Pre-1.0: MINOR for a change to a skill contract (skill names or triggers, tracking-file headings, `.buildit/config.md` headings, shared block wording), PATCH for fixes and additive changes. From 1.0.0: standard semver (MAJOR = breaking contract change). "Skill contract" is defined once in that section.
- **Release procedure (documented, run by the maintainer).** (1) check out `main`, up to date with `origin/main`, clean tree; (2) `bash tests/run-all.sh` passes and CI is green on `main`; (3) pick the next version from the bump rules; (4) `git tag -a vX.Y.Z -m "vX.Y.Z"` then `git push origin vX.Y.Z`; (5) `gh release create vX.Y.Z --verify-tag --generate-notes --title vX.Y.Z`; (6) verify with `gh release view --json tagName` (must print the new tag). Rules: a published tag is never moved or deleted (fix forward with a new PATCH); do not pass `--prerelease` or `--draft` (the GitHub `releases/latest` endpoint skips both, which would break "latest release"); no CHANGELOG file, generated notes are the changelog.
- **Latest release contract (for the installer).** "Latest release" = the release GitHub returns from `releases/latest` (`gh release view --json tagName`), whose tag matches `^v[0-9]+\.[0-9]+\.[0-9]+$`; the installer's `git ls-remote --tags` fallback uses the same pattern. Stated in one sentence, the resolution mechanics stay in `task-skills-installer`.
- **Installed version record.** One file in the consuming project: `.buildit/installed-version`, two lines `tag=<vX.Y.Z or none>` and `sha=<full 40-character commit sha>` (`tag=none` when installed from a branch or a sha). A separate file, not a `.buildit/config.md` heading, because `config.md` holds user-edited values read with the "first non-empty line under the heading" rule and bootstrap rewrites it, while this file is machine-written and rewritten whole. The installer writes it and reads it for "already up to date" and `--check`; the format is documented only in the guideline.
- **README.** New top-level section `## Versioning and releases` after `## Setup`: states that users get the latest GitHub Release by default (first release `v0.1.0`, `main` is unreleased and may change skill contracts), links to the latest release page (`https://github.com/loickaczmarek/buildit-framework/releases/latest`) and to `.buildit/guidelines/team-practices.md#releases-and-versioning` for the procedure. Does not restate the procedure or the record format.

### Steps (TDD)
1. Failing tests first: create `tests/test-release-versioning.sh` (sources `tests/lib/assertions.sh`, fence-aware extractors, no local awk). Assertions, all scoped to the `## Releases and versioning` section of team-practices.md (via `section`) unless noted:
   - AT-RV1: the section exists exactly once (`count_outside_fences`), is placed after `## Branches`.
   - AT-RV2: documents the tag format `vMAJOR.MINOR.PATCH`, first tag `v0.1.0`, the pre-1.0 rule, tags created on `main`.
   - AT-RV3: pre-release checks: `bash tests/run-all.sh`, clean tree / up to date with `origin/main`.
   - AT-RV4: `gh release create` with `--generate-notes` and `--verify-tag`, ordering `git tag` before `git push` before `gh release create` (`before_in`), `--prerelease`/`--draft` forbidden, verification with `gh release view --json tagName`.
   - AT-RV5: scope exclusions stated (no CHANGELOG file, no CI automation).
   - AT-RV6: installed version record: `.buildit/installed-version`, `tag=` and `sha=` keys; the file name appears in no other tracked doc than the guideline and the plan/tracking files (README, skills: `require_absent`), so the decision lives once.
   - AT-RV7 (README): section `## Versioning and releases` exists once, links to `team-practices.md#releases-and-versioning`, mentions the latest release by default and `v0.1.0`, links the releases/latest page.
   - Not asserted: tag and release existence (acceptance tests 3 and 4 are post-merge, and the suite must stay offline).
   Run it and confirm it fails (red).
2. Write the `## Releases and versioning` section in `.buildit/guidelines/team-practices.md` (English, same tone as neighbours).
3. Write the README `## Versioning and releases` section after `## Setup` (separated by `---` like its neighbours).
4. Check `tests/test-readme.sh` and `tests/test-cross-skill-contracts.sh` still pass (top-level section uniqueness); run `bash tests/run-all.sh` (green). Mention the new test file in the README "Running tests" prose only if it lists test files explicitly (it does not, skip).
5. Record every created or modified path in `## Files`, stage by explicit path, check `git status --porcelain`.

### Manual post-merge steps (not performed by any phase)
After the merge into `main`: follow the documented procedure for `v0.1.0` (acceptance tests 3 and 4): `git tag -a v0.1.0 -m "v0.1.0"`, `git push origin v0.1.0`, `gh release create v0.1.0 --verify-tag --generate-notes --title v0.1.0`, `gh release view --json tagName`. The installer task needs this release for its default path (implementation and offline tests can proceed earlier with fixtures).

### Self-critic
- *Assumption: the tag is made on `main` after merge, but this work sits on `feat/installer`.* The release cannot be cut from this branch; the procedure is documented here and executed post-merge. Validation must mark tests 3 and 4 as MANUAL, not FAIL.
- *Risk: `gh release create` creates a missing tag from the default branch.* Hence the explicit tag and push first, and `--verify-tag` so a missing tag aborts instead of tagging an arbitrary commit.
- *Risk: the pre-push hook runs the whole suite on a tag push.* Harmless but slow; the procedure runs the tests once beforehand and the hook re-runs them. No need to bypass with `--no-verify`.
- *Risk: 0.x releases mistaken for pre-releases.* GitHub's `releases/latest` ignores `--prerelease`; the guideline forbids the flag so `v0.1.0` stays resolvable as latest.
- *Vague point: "skill contract".* Defined once in the section (skill names and triggers, tracking-file headings, config.md headings, shared block wording) so bump decisions are not subjective.
- *DRY risk: installed-version format restated in README or in the installer task.* AT-RV6 forbids the file name in the README and skills; the installer task will link to the guideline instead of repeating it (its plan file belongs to the orchestrator, so the pointer is flagged in the report, not edited here).
- *README consistency rule.* README top-level headings must stay unique; the new heading is checked by `tests/test-readme.sh` (generic) and AT-RV7 (specific). Documentation table row "Framework change" applies: README required because the setup/workflow changes.
- *YAGNI.* No release script, no version file in the framework repo itself (the tag is the version), no CHANGELOG.

## Progress

## Files
- tests/test-release-versioning.sh
- .buildit/guidelines/team-practices.md
- README.md
