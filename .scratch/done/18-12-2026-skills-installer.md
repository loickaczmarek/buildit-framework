# skills-installer

## Status
to-ship

## Branch
feat/installer

## Worktree path
none

## Goal
Provide an installer script that deploys the buildit skills into a target project at the right place and the right version, replacing manual copying. The GitHub repository is public, so no token is needed to download.

Behaviour:
- Language and form: a bash script `install.sh` at the repository root, consistent with `scripts/` and `tests/`. It can be run from a clone or fetched and piped to bash (`curl -fsSL <url> | bash -s -- [options]`); the documented one-liner points at a release asset or tag, never at a moving branch.
- Version resolution: without `--ref`, install the **latest release** (GitHub `releases/latest`, with a `git ls-remote --tags` semver fallback). `--ref <tag|branch|sha>` installs that exact ref, which covers "latest commit" (`--ref main`) and pinning. The resolved tag or commit sha is always printed and recorded.
- Download: fetch the archive of the resolved ref into a new, empty temporary directory (downloaded files are untrusted data; scripts are not run from inside it), extract only `skills/`, never execute anything from the archive.
- Target directories are chosen **at launch**: `--target <dir>` (repeatable) or an interactive prompt when none is given, with `.claude/skills/` (Claude mode) and `.agents/skills/` (Generic mode) proposed. The chosen directories are saved in `.buildit/config.md` under a dedicated heading (Config value rule: first non-empty, non-comment line under the heading) and reused on later runs, so an update needs no flags.
- Copy only the `buildit-*` skill directories from the archive; replace each one atomically on update; never touch other skills or other files in the target directory; report added, updated and removed (no longer shipped) skills.
- Record the installed version (tag and sha) in one file inside the project so a rerun can tell "already up to date", and offer `--check` (report installed vs latest, change nothing) and `--dry-run`. The file name and format are defined once in `.buildit/guidelines/team-practices.md` (section "Releases and versioning"); reference it, do not restate it.
- Do not create or edit `.claude/CLAUDE.md`, guidelines or `.buildit/config.md` values other than its own heading: after install it points the user to `/buildit-project-bootstrap` for the project configuration.

Depends on `task-release-versioning` (shipped: commit b8735d1 on this branch) for the default path; implementation and tests use local fixtures. The real v0.1.0 release does not exist yet (manual, post-merge).

Plan task: `.scratch/plan/task-skills-installer.md` (status owned by the orchestrator, not edited here). User constraints: stay on `feat/installer`; never push, tag or publish a release; no network call to GitHub in tests.

## Acceptance Tests
1. Without `--ref`, the installer resolves the latest release tag and installs that version; the resolved tag and sha are printed and recorded.
2. With `--ref <tag>`, `--ref main` and `--ref <sha>`, it installs exactly that ref.
3. With `--target .claude/skills` and `--target .agents/skills`, all `buildit-*` skills are copied to each; with no `--target` it prompts, and the chosen directories are saved in `.buildit/config.md` and reused by the next run without prompting.
4. Rerunning on an up-to-date install changes nothing and says so; rerunning after a newer release updates the skills and removes a `buildit-*` skill no longer shipped; a non-buildit skill in the target directory is never modified or deleted.
5. `--check` and `--dry-run` write nothing.
6. A failed download, an unknown ref, an unwritable target or an archive without `skills/` aborts with a clear message and leaves the existing install untouched.
7. The README documents the one-liner, the default (latest release), `--ref`, `--target`, `--check`, and the next step `/buildit-project-bootstrap`.
8. `tests/test-install.sh` covers the cases above offline, using a local git repository or tarball as fixture, and `bash tests/run-all.sh` passes.

## Plan
Constraints read from `.scratch/shared-context.md`: empty (template only), nothing to integrate. Work stays on `feat/installer`, no worktree. Read-only context used: `.scratch/done/18-12-2026-release-versioning.md` (not reused, not modified) and `.buildit/guidelines/team-practices.md` section "Releases and versioning" (installed-version record, latest-release contract).

### Existing contracts the installer must respect
- **Installed version record**: file name, keys (`tag=`, `sha=`) and the `tag=none` rule are defined once in `team-practices.md#releases-and-versioning`. `install.sh` writes that file; no doc other than the guideline may name it (`tests/test-release-versioning.sh` AT-RV6 asserts the README and every skill file are free of that file name). Therefore the README says "records the installed version (see the guideline)" with a link, never the file name; `install.sh` and `tests/test-install.sh` may carry the path since they are code, with a comment pointing at the guideline section.
- **Config value rule** (`language-framework.md`): value = first non-empty, non-comment line under the heading, read only within the heading. The installer reads and writes its own heading with exactly that rule and preserves every other heading and line byte for byte (bootstrap already preserves unknown headings: "update only the headings whose values changed and preserve every other heading").
- **Operating mode rule**: the mode is never persisted. The installer persists directories, not a mode; the prompt proposes `.claude/skills` and `.agents/skills` as labelled choices and never infers a mode from the presence of `.claude/` or `.agents/`.
- **AT-RV6 / README uniqueness**: README top-level headings stay unique (`tests/test-readme.sh`).

### Decisions
1. **Files.** `install.sh` (repo root, executable bit set), `tests/test-install.sh` (new), `README.md` (new `## Installation` section placed before `## Setup`, plus one row in the "Project configuration" table), `.buildit/guidelines/language-framework.md` (one short paragraph on the new heading, next to the other headings: single source for the heading's meaning).
2. **Config heading**: `## Skills directories`, value = one line of comma-separated, project-relative directories, e.g. `.claude/skills, .agents/skills` (a single line keeps the Config value rule intact). Written by `install.sh`. Absent or empty = unconfigured: a run without `--target` then prompts. `--target` given: overrides the saved list for this run and replaces it after a successful install (directories dropped from the list are no longer managed and left untouched, and the output says so).
3. **Source resolution and download** (all via overridable defaults so tests stay offline; the defaults are the public GitHub endpoints of `loickaczmarek/buildit-framework`):
   - `BUILDIT_API_URL` (default `https://api.github.com/repos/<repo>/releases/latest`): JSON, tag read with `sed` from `"tag_name"` (no `jq` dependency); accepted only if it matches `^v[0-9]+\.[0-9]+\.[0-9]+$`.
   - Fallback when the API call fails or returns a non-matching tag: `git ls-remote --tags --refs "$BUILDIT_GIT_URL"` (default `https://github.com/<repo>.git`), keep tags matching the same pattern, `sort -V | tail -1`. None found: abort telling the user to pass `--ref`.
   - `BUILDIT_ARCHIVE_URL` (default `https://codeload.github.com/<repo>/tar.gz/{ref}`, `{ref}` substituted): one URL form that works for a tag, a branch and a sha. `curl -fsSL`.
   - `BUILDIT_TTY` (default `/dev/tty`): where the prompt reads, so `curl | bash` (stdin = the script) can still prompt and tests can feed answers.
   These four overrides are test seams, documented in the script header only (not in the README: YAGNI for end users).
4. **Commit sha** comes from the archive itself: `gzip -dc archive | git get-tar-commit-id` (git archive and GitHub tarballs both embed the commit id in the pax header). One mechanism for tag, branch and sha refs, no extra API call. No commit id found: abort ("not a git archive"), because the record requires a 40-character sha.
5. **Extraction** (untrusted data): `mktemp -d` gives a new empty directory holding `archive.tgz` and `extract/`; nothing in it is ever executed or sourced and the installer never `cd`s into it. List members with `tar -tzf`, take the single top-level directory, require a member `<top>/skills/`, extract only `<top>/skills` with `--strip-components=1` (literal member name, no `--wildcards`, so GNU tar and bsdtar behave the same). Then validate before any write: reject symlinks and non-regular, non-directory entries anywhere under the extracted `skills/`; keep only top-level directories named `buildit-[a-z0-9-]+` that contain `SKILL.md`; zero such skill: abort "archive has no buildit skills".
6. **Argument validation**: `--ref` must match `^[A-Za-z0-9][A-Za-z0-9._/-]*$` without `..` (it is placed in a URL); `--target` must be a relative path without `..` components, not empty, after stripping a trailing `/`; the same checks apply to values read from `config.md`. A target whose real path equals the real path of `<project>/skills` is refused (running in the framework repo itself, where `.claude/skills` is a symlink to `../skills`, would overwrite the source), duplicates (same real path) are collapsed. Unknown option or missing value: usage error, exit 2.
7. **Project root**: `git rev-parse --show-toplevel` when inside a git work tree, else the current directory; printed on the first line. All writes are relative to it.
8. **Flow** (preflight-then-apply so any failure before the apply phase leaves the project untouched):
   1. parse args; resolve project root;
   2. read saved targets from `config.md`; `--target` overrides; none and not `--check`: prompt (numbered choices `1) .claude/skills (Claude mode)`, `2) .agents/skills (Generic mode)`, or typed directories, comma-separated; empty answer = 1); no tty and no targets: abort asking for `--target`;
   3. resolve ref: `--ref` or latest release; read the record (`tag=`, `sha=`) when present;
   4. **short-circuit without download** when a record exists and the requested ref equals the recorded tag, or equals the recorded 40-hex sha, and the effective targets equal the saved ones: print "Already up to date: <tag or none> (<sha>)" and exit 0 (published tags are immutable by the release rules, so tag equality implies same content);
   5. `--check`: no prompt, no write; default ref compares resolved latest tag with the recorded tag; with `--ref` it downloads to the temp dir to learn the sha; prints "installed: ... / latest|ref: ... / up to date | update available | not installed"; exit 0;
   6. download + validate (decisions 4 and 5); after download, record sha equal to the archive sha and same tag and same targets: "Already up to date", nothing written;
   7. check every target is creatable/writable (nearest existing ancestor is a directory with `-w -x`; also try the non-root-proof case where an ancestor is a regular file); abort before writing;
   8. plan per target: for each shipped skill added (absent), updated (`diff -r` differs or the entry is a symlink/file), unchanged; removed = existing `buildit-*` directories in the target not shipped. Print the report (counts and names);
   9. `--dry-run`: print "Dry run: nothing written" after the report, exit 0;
   10. apply, phase A: for every changed skill copy into a hidden staging directory inside the target (`.buildit-new-<skill>`, same filesystem, `cp -R`); a failure removes all staging and aborts with nothing changed. Phase B: rename old aside (`.buildit-old-<skill>`), rename new into place, then delete asides and removed skills (on a rename failure restore the aside). Other entries of the target are never read for modification;
   11. write the `config.md` heading (create the file with `# Project Configuration` when absent, replace the value line when the heading exists, append the heading otherwise; write to a temp file in `.buildit/` then `mv`), then rewrite the record whole (temp file + `mv`);
   12. print the resolved tag/sha again as "Installed ...", and the next step: run `/buildit-project-bootstrap` to configure the project (installer touched no `CLAUDE.md`, guideline or other config value).
9. **Piped-run safety**: all logic in functions, with `main "$@"` as the last line, so a truncated download executes nothing. `set -euo pipefail`, an `EXIT` trap removes the temp directory and any staging directories. Bash 3.2 compatible (no associative arrays, no `mapfile`, empty arrays expanded with `${a[@]+"${a[@]}"}`), POSIX `awk`, `sed`, `sort -V`, `curl`, `tar`, `git` as the only external dependencies, checked up front with a clear message.
10. **Exit codes**: 0 success / up to date / check / dry run; 1 runtime failure (download, ref, target, archive, write); 2 usage error. `--help` prints usage.
11. **One-liner** in the README: `curl -fsSL https://raw.githubusercontent.com/loickaczmarek/buildit-framework/v0.1.0/install.sh | bash -s -- --target .claude/skills`, i.e. pinned to a tag (never `main`), with a note to use the tag shown on the latest release page; the script itself installs the latest release by default. A release asset would require changing the release procedure (out of scope), the tag URL needs no change.

### Steps (TDD)
1. **Fixture + failing tests first**: create `tests/test-install.sh` (sources `tests/lib/assertions.sh`, `set -uo pipefail`, one `mktemp -d` root cleaned by `trap`). Fixture builder creates a local git repo with `skills/buildit-alpha`, `skills/buildit-beta` (nested file), `skills/other-skill`, `README.md`; commit 1 tagged `v0.1.0`; commit 2 tagged `v0.2.0` (alpha changed, beta removed, `buildit-gamma` added) and `v0.10.0` plus a `v1.0.0-rc1` tag later where the fallback test needs it; a `main` branch ahead of the last tag; per-ref `git archive --format=tar.gz --prefix=buildit-framework-<ref>/` tarballs in `$FIX/archive/`, `$FIX/api/latest.json` for the API. Each case runs in its own fresh empty project directory with the four seams set to file paths. Cases (all offline; also a guard asserting `install.sh` defaults point only at github.com / codeload / api.github.com hosts and tests never unset the seams):
   - AT-I1: no `--ref` installs v0.2.0 (API JSON), output and record show tag and 40-char sha equal to `git rev-parse v0.2.0^{commit}`; record has exactly the two keys; API unavailable then `ls-remote` fallback picks `v0.10.0` over `v0.9.0` and ignores `v1.0.0-rc1`; no release at all aborts.
   - AT-I2: `--ref v0.1.0` installs exactly v0.1.0 content; `--ref main` records `tag=none` and main's sha; `--ref <full sha>` installs that commit and records `tag=none`.
   - AT-I3: `--target .claude/skills --target .agents/skills` fills both with every `buildit-*` skill and no `other-skill`; config heading holds `.claude/skills, .agents/skills`; second run with no flags reuses them (no prompt, `BUILDIT_TTY` pointing at an empty file proves no read); no target and no tty: abort asking for `--target`; prompt answers `1`, `2`, `1,2`, a typed directory are saved and reused; existing `config.md` with `## Test command` and `## Base branch` keeps those headings byte for byte; an existing empty `## Skills directories` heading gets its value filled; a comment line under the heading is never taken as the value.
   - AT-I4: rerun up to date prints "Already up to date" and changes nothing (file tree checksum + mtime of the record unchanged, no download: `BUILDIT_ARCHIVE_URL` set to a missing file proves it); rerun after v0.2.0 updates alpha, adds gamma, removes beta and reports each; a pre-existing `other-skill` and a stray file in the target survive with identical bytes; `--ref <sha-of-installed>` and same tag with changed targets paths.
   - AT-I5: `--check` (default ref, and `--ref`) and `--dry-run` leave the project tree identical (checksum of every file incl. config and record, no new file) and report installed vs latest / the planned added-updated-removed.
   - AT-I6: failure cases leave a previously installed project byte-identical and print a clear message with exit 1: archive missing (failed download), unknown ref, archive without `skills/`, archive with only non-buildit skills, archive containing a symlink under `skills/`, target whose parent is a regular file, read-only target parent (skipped when running as root), `--ref` with `..`/leading `-`, `--target ../x` or absolute, missing option value (exit 2), unknown option (exit 2).
   - AT-I7 (README): `## Installation` appears once, before `## Setup`; contains the `curl -fsSL` one-liner pinned to a `v` tag and never `/main/`, `latest release`, `--ref`, `--target`, `--check`, `--dry-run`, `/buildit-project-bootstrap`, link to `team-practices.md#releases-and-versioning`; does not contain the record file name; Project configuration table has a `## Skills directories` row; guideline `language-framework.md` mentions the heading once.
   - AT-I8: `install.sh` is executable, starts with `#!/usr/bin/env bash`, ends with `main "$@"`, never executes archive content (no `source`, `eval`, `bash` of extracted paths: regex absent assertions), references `team-practices.md#releases-and-versioning` in a comment, `bash -n` passes.
   Run it and confirm it fails (red) because `install.sh` does not exist.
2. Write `install.sh` to make the tests pass, section by section (args, project root, config read/write, resolution, download/validate, plan/report, apply, record). Context7 not needed: only POSIX tools and git archive/get-tar-commit-id (verify the pax-header assumption in the shell, not from memory, with a local `git archive` fixture).
3. README `## Installation` (before `## Setup`, separated by `---`) and the config table row; `language-framework.md` paragraph.
4. Run `bash tests/test-install.sh`, then `bash tests/run-all.sh` (full green, including `test-release-versioning.sh` AT-RV6, `test-readme.sh`, `test-skills-invariants.sh`). Manual smoke test of the piped mode with the local fixture: `cat install.sh | bash -s -- --target ...` (stdin = script, prompt via `BUILDIT_TTY`).
5. Record every created or modified path in `## Files`, stage by explicit path (`chmod +x install.sh` before `git add`), check `git status --porcelain`.

### Self-critic
- *Assumption: GitHub codeload tarballs embed the commit id so `git get-tar-commit-id` works.* True for GitHub archives (same mechanism as `git archive`, widely used), but not verifiable offline here. Mitigation: absence aborts with a clear message instead of recording a bad sha; the test fixture uses real `git archive` output, and the README/limitations make no claim beyond GitHub. Flag as a post-merge manual check against the real `v0.1.0` release.
- *Assumption: tag equality implies identical content (short-circuit without download).* Holds by the release rule "a published tag is never moved or deleted"; for branches and shas the sha comparison after download is authoritative.
- *Edge: `--ref` that is both a branch and tag name, or a short sha.* codeload resolves a short sha too, but the record gets the full sha from the archive, so the short-circuit by sha only triggers on a full 40-hex ref; a short sha just downloads once and then reports up to date. Acceptable.
- *Edge: user-authored `buildit-*` skill in the target gets removed as "no longer shipped".* That is the specified behaviour (only `buildit-*` is managed); the README states the `buildit-` prefix is reserved for the framework.
- *Edge: `.claude/skills` being a symlink (this repo).* Guarded by the real-path equality with `<project>/skills`; a symlinked target elsewhere is followed (copy lands in the real directory), which is what a user who symlinked it expects. Entries that are themselves symlinks inside the target are replaced, not followed.
- *Edge: `curl | bash` has no stdin for the prompt.* Prompt reads `/dev/tty`; when absent (CI) the run aborts asking for `--target` instead of hanging.
- *Edge: truncated pipe download.* `main "$@"` as the final line.
- *Edge: no `jq`, no `realpath` on old macOS.* JSON tag read with `sed`; real paths via `cd -P` in a subshell, not `realpath`.
- *Edge: `sort -V` unavailable on very old systems.* Fallback path only; failure there aborts with "pass `--ref`" rather than guessing.
- *Edge: applying to several targets, failure on the second.* Two-phase apply (stage everything, then rename) keeps the window for a partial install to rename failures only; documented as best effort, not a transaction.
- *Risk: tests that chmod or run as root.* The read-only-directory case is skipped when `EUID` is 0, the "parent is a regular file" case covers the unwritable path for every user.
- *Risk: config rewrite corrupting user content.* Only the value line of the own heading is replaced (awk, within the heading boundary), a missing heading is appended, everything else is copied verbatim; test compares the other headings byte for byte, including a file without trailing newline.
- *Risk: DRY.* Record format is only in the guideline; README does not name the record file (AT-RV6 would fail otherwise) and does not repeat the bump or release rules; the heading semantics live in `language-framework.md`, the README table only summarizes like its neighbours do.
- *YAGNI.* No `--force`, no `--uninstall`, no global (`~`) target, no checksum/signature verification (HTTPS to github.com is the trust anchor; stated as a limitation in the README), no `jq`, no version file in the repo. Known limitation: to repair a manually deleted skill, rerun with another `--ref` or delete the record file; not documented unless validation asks for it.
- *Out of scope / manual post-merge:* cutting `v0.1.0`, checking the real one-liner and the real `releases/latest` endpoint, and checking that the real tarball carries the commit id.

## Progress

## Files
- install.sh
- tests/test-install.sh
- README.md
- .buildit/guidelines/language-framework.md
- tests/run-all.sh

## Retro
- Slowdown: none significant; the offline-fixture design (four BUILDIT_* seams) was settled in the plan, so build and validation did not loop on it.
- Configuration gap: the seam convention for installer tests was only in the script header; migrated to `team-practices.md` (Testing, "Offline installer tests"). The `## Skills directories` heading was already documented in `language-framework.md`.
- Plan precision: precise enough; the post-merge manual checks (real v0.1.0 release, `releases/latest`, real codeload tarball carrying the commit id) remain open.
