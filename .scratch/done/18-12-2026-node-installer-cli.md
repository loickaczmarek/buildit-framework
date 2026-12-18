# node-installer-cli

## Status
to-ship

## Branch
feat/installer

## Worktree path
none

## Goal
Replace the unreleased `install.sh` with a Node CLI (`bin: buildit`) run through npx straight from GitHub, with three commands: `install`, `update`, `status`.
- **Command:** `npx github:loickaczmarek/buildit-framework <command>`. The short form `npx buildit` needs an npm publication and stays out of scope. The `package.json` `bin` field is declared now so that publication later needs no redesign.
- **Version resolution:** npx without a ref runs `main`, so the CLI cannot rely on the ref used to launch it. Like `install.sh`, it resolves the latest release itself (GitHub `releases/latest`, then a `git ls-remote --tags` semver fallback). It downloads that release archive into a fresh empty temporary directory and copies only the `buildit-*` skill directories. `--ref <tag|branch|sha>` installs an exact ref.
- **Commands:**
  - `install` asks for the target directories on a terminal (`.claude/skills`, `.agents/skills`) unless `--target` is given. It then saves them under `## Skills directories` in `.buildit/config.md` and records the version.
  - `update` is `install` with the saved targets and no prompt. It fails with a clear message if nothing is installed.
  - `status` compares the installed version with the latest release and writes nothing.
  - `--dry-run` on install/update writes nothing.
- **Compatibility:** behaviour is the one `install.sh` already specifies: atomic per-skill replace with rollback; only `buildit-*` directories touched and removed skills deleted; symlinks and special files rejected, nothing from the archive executed, `..` and absolute-path guards on `--ref` and `--target`; exit codes 0, 1 and 2.
- **Unchanged contracts:** the `.buildit/installed-version` format is defined in `team-practices.md#releases-and-versioning` and the `## Skills directories` heading in `language-framework.md`. The README still must not name the version-record file (`tests/test-release-versioning.sh`, AT-RV6, allows it only in the installer's own files). Zero runtime dependencies (Node 18+: built-in `fetch`, `zlib`, `util.parseArgs`, `readline`), with `engines.node >= 18` in `package.json`.
- **Removal:** `install.sh` and `tests/test-install.sh` are deleted. README, the offline-test convention in `team-practices.md` and the one-liner are rewritten for npx.

Source: plan task `.scratch/plan/task-node-installer-cli.md` (confirmed by the user as-is; supersedes `task-skills-installer`).

## Acceptance Tests
- AT-N1: `package.json` declares `bin.buildit`, `engines.node >= 18`, no `dependencies`; `node bin/buildit.js --help` lists `install`, `update`, `status`.
- AT-N2: `install` without `--ref` resolves the latest release, installs it, and prints and records the tag and commit sha. `--ref <tag>`, `--ref main` and `--ref <sha>` install exactly that ref.
- AT-N3: With `--target .claude/skills --target .agents/skills`, all `buildit-*` skills are copied to each. With no `--target` on a terminal it prompts. With no terminal and no saved targets it fails with a clear message. The choice is saved under `## Skills directories` and reused by `update` without a prompt.
- AT-N4: `update` on an up-to-date install changes nothing and says so. After a newer release it updates the skills and removes a `buildit-*` skill no longer shipped. A non-buildit skill in the target is never modified or deleted. `update` before any `install` fails clearly.
- AT-N5: `status` and `--dry-run` write nothing (byte and mtime unchanged); `status` reports installed vs latest.
- AT-N6: A failed download, an unknown ref, an unwritable target, an archive without `skills/`, or an archive with a symlink aborts with a clear message and leaves the existing install untouched.
- AT-N7: The CLI can be run through a piped, non-terminal stdin and from a subdirectory of the project (the git top-level is the project root).
- AT-N8: `install.sh` and `tests/test-install.sh` no longer exist; no file references them.
- AT-N9: README documents `npx github:loickaczmarek/buildit-framework install|update|status`, the default (latest release), `--ref`, `--target`, `--dry-run`, the Node 18+ prerequisite, and the next step `/buildit-project-bootstrap`.
- AT-N10: Offline tests use a local git repository and tarball fixture, with the existing `BUILDIT_*` seams so no real network call is made. They are run by `bash tests/run-all.sh` through a `tests/test-*.sh` wrapper that runs `node --test` and prints the `Results: N passed, M failed` line the aggregator requires. `bash tests/run-all.sh` passes.

## Plan
Context checked: `.scratch/shared-context.md` has no entries (no contracts, constraints or decisions from other branches). Reference behaviour is `install.sh` (475 lines) and `tests/test-install.sh` (431 lines, ~200 checks); parity is re-expressed in Node, not redesigned. Node on the dev machine is v22.19.0.

### Layout (zero runtime dependency, CommonJS, `src/` to avoid clashing with `tests/lib/`)
- `package.json`: `name: buildit-framework`, `version: "0.1.0"` (the first release tag, see `team-practices.md#releases-and-versioning`), `bin: { "buildit": "bin/buildit.js" }`, `engines: { "node": ">=18.3.0" }` (see critic 1), `license` as the repo, `private: true` not set (npx from git needs no flag; publication is a later task), no `dependencies`/`devDependencies`, `scripts.test: "bash tests/run-all.sh"`.
- `bin/buildit.js`: shebang `#!/usr/bin/env node`, requires `src/cli.js`, calls `main(process.argv.slice(2), process.env)` and sets `process.exitCode` (never `process.exit` while output is pending).
- `src/cli.js`: arg parsing (`util.parseArgs`, strict), help text, command dispatch, mapping errors to exit codes. `UsageError` -> 2, `FatalError` -> 1, anything else -> 1 with the message.
- `src/tar.js`: minimal read-only tar parser, `parseTar(buffer) -> { commitId, entries: [{ path, type, data }] }`.
- `src/source.js`: `resolveLatest()`, `downloadArchive(ref)`, endpoint seams from env (`BUILDIT_API_URL`, `BUILDIT_GIT_URL`, `BUILDIT_ARCHIVE_URL` with `{ref}`).
- `src/archive.js`: validate the archive (layout, unsafe paths, `skills/` present, symlinks/special files under `skills/`, `buildit-*` names with `SKILL.md`) and extract `skills/` into a fresh `mkdtemp` directory.
- `src/project.js`: project root (`git rev-parse --show-toplevel`, fallback `process.cwd()`), `normalizeTarget`, `validRef`, `.buildit/config.md` heading read/write, installed-version record read/write, target checks (writable, own `skills/`, duplicates by real path).
- `src/apply.js`: plan per target (added/updated/removed/unchanged), report, stage, swap with rollback, delete removed.
- `src/commands.js`: `install`, `update`, `status` flows composing the above.
Keep it to these modules; merge any that end up under ~30 lines (KISS).

### Behaviour decisions (parity with install.sh unless stated)
- Arg parsing: commands `install|update|status`; options `--ref`, `--target` (repeatable), `--dry-run`, `-h/--help`. No command or unknown command or option -> usage error (exit 2, "Run with --help for usage."). `--help` exit 0, lists the three commands. `--dry-run` on `status` and `--target` on `status` -> usage error. `--target` on `update` -> usage error (update only uses the saved targets; to change them run `install --target`). `--ref` accepted on all three (status with `--ref` mirrors `install.sh --check --ref`).
- `validRef`: `^[A-Za-z0-9][A-Za-z0-9._/-]*$` and no `..` substring. `normalizeTarget`: strip trailing `/` and leading `./`; reject empty, `.`, absolute, `..` segments, comma, control characters. Both throw `UsageError` for CLI input; for the saved config value or prompt answer an invalid directory is a `FatalError` naming the source.
- Project root: `git rev-parse --show-toplevel` (execFileSync, no shell), fallback `process.cwd()`; `process.chdir(root)`; print `Project: <root>`.
- Latest release: `fetch(API_URL)` (headers `Accept: application/vnd.github+json`, `User-Agent: buildit-cli`, timeout via `AbortSignal.timeout`), read `tag_name`; if missing or not `^v\d+\.\d+\.\d+$`, fall back to `git ls-remote --tags --refs <GIT_URL>` (execFileSync), keep matching tags, numeric semver sort (NOT lexical: `v0.10.0 > v0.9.0`), highest wins. None found -> `FatalError("Could not determine the latest release ... pass --ref")`.
- Download: `fetch(url)` where `{ref}` is replaced by `encodeURI`-safe ref (ref already validated); non-2xx or network error -> `FatalError("Download failed for ref '<ref>' (unknown ref or network error): <url>")`; `zlib.gunzipSync` failure -> "not a gzip archive". The archive is held as a buffer, never written to disk before validation; extraction writes only validated `skills/` entries into a fresh `fs.mkdtempSync(os.tmpdir()/buildit-install-)` removed in `finally`.
- Tar parser: 512-byte blocks, stop at two zero blocks; fields name(0..100), size (octal, 124..136), typeflag (156), prefix (345..500, ustar), magic check `ustar`; typeflags handled: `0`/`\0` file, `5` directory, `x` pax per-entry header (read `path=` override), `g` global pax header (read `comment=<40 hex>` = commit sha written by `git archive`), `L` GNU long name (cheap, also handled); `1`/`2` (links), `3`/`4`/`6` (special) and unknown flags are returned with their type so the validator decides. Verify header checksum (sum of bytes with the checksum field as spaces) so a truncated or non-tar input fails cleanly. Pax record format `<len> <key>=<value>\n` parsed by length, not by splitting on newline.
- Validation order (all before any write): gunzip -> parse -> commit id present (`^[0-9a-f]{40}$`, else "not a git archive: refusing to record an unknown version") -> single top-level directory -> no absolute or `..` path anywhere -> a `<top>/skills/` entry exists -> no entry under `<top>/skills/` other than regular file or directory (symlink, hardlink, special -> "contains a symlink or special file under skills/") -> at least one `buildit-[a-z0-9-]+` directory with a `SKILL.md`. Entries outside `skills/` are parsed but never extracted.
- Extraction: files written with mode 0644, directories 0755 (all skill files are plain markdown, no exec bits today), `fs.writeFileSync(..., { flag: 'wx' })` so a duplicate entry cannot overwrite silently; `fs.mkdirSync(recursive)`.
- Record file: `read_record` regexes as in `install.sh`: `tag=` is `none` or a release tag, `sha=` is 40 hex, otherwise treated as no record. Written atomically (temp file in `.buildit/` then `rename`). Format defined in `team-practices.md#releases-and-versioning`, not restated elsewhere except in the installer's own files.
- Config heading `## Skills directories`: port the awk logic: read = first non-empty, non-comment line under the heading, read only within the heading; write = create file with `# Project Configuration` if absent, replace the value line in place if the heading exists (keep other lines and sections byte-identical), else append heading and value, with a blank-line separator. Written atomically; line endings `\r` tolerated on read. Other config values are never touched.
- Targets: CLI `--target` wins, else saved, else prompt. Prompt: if `BUILDIT_TTY` is set (test seam: a file or fifo) read one line from it, else if `process.stdin.isTTY` use `readline` on stdin/stderr; otherwise `FatalError("No target given and no terminal to ask on: pass --target <dir> (for example --target .claude/skills)")`. Choices `1` = `.claude/skills`, `2` = `.agents/skills`, `1,2`, or typed directories; empty answer = `.claude/skills`. (The `/dev/tty` default of `install.sh` is dropped: with npx stdin is the terminal; piping the CLI is not a prompt case.)
- Target checks: nearest existing ancestor must be a writable directory ("Target not writable: <t>"), real-path dedupe, and refuse the project's own `skills/` directory ("this project's own skills/ directory: installing would overwrite the skill sources"). Writability is checked with `fs.accessSync(W_OK|X_OK)` plus the real attempt (stage creation) since root and ACLs make `access` unreliable.
- `install` flow: read record -> resolve targets -> ref = `--ref` or latest -> if ref matches the record (tag or full sha) and targets equal saved targets -> "Already up to date: <tag> (<sha>)" without downloading -> download + validate -> print `Resolved <ref>: tag=<tag> sha=<sha>` (`tag` is the ref itself when it matches the release regex, else `none`) -> if sha, tag and targets equal the record -> "Already up to date" -> check targets -> plan and report per target (Added/Updated/Removed/Unchanged) -> `--dry-run`: "Dry run: nothing written", exit 0 -> apply -> save targets if changed -> write record -> report dropped saved targets ("No longer managed (left untouched)") -> print `Installed <tag> (<sha>) into: <targets>` and the next step `/buildit-project-bootstrap`, plus the note that CLAUDE.md, guidelines and other config values are untouched.
- `update` flow: same function with `mode=update`: needs a valid record AND saved targets, else `FatalError("Nothing is installed in this project: run `install` first")` (exit 1); never prompts; same up-to-date and apply path.
- `status` flow: read record, resolve latest (or `--ref` sha via download only when it does not match the record, as in `install.sh --check`), print `latest:`, `installed:`, and `Status: up to date | update available | not installed`; writes nothing and creates no directory (no mkdir of `.buildit/`, no temp file in the project; the temp dir lives in `os.tmpdir()`).
- Apply (atomic per skill with rollback): phase 1 stage every added/updated skill as `<target>/.buildit-new-<skill>` (recursive copy from the extract dir; stale stage removed first); phase 2 per skill: rename existing to `.buildit-old-<skill>`, rename stage into place, on failure restore old and fail ("previous version restored"); phase 3 delete removed `buildit-*` dirs that are not shipped; finally remove all `.buildit-old-*`/`.buildit-new-*` leftovers in a `finally`. Only directories named `^buildit-[a-z0-9-]+$` are ever candidates for update or removal; a `buildit-*` symlink in a target is replaced, never followed. Any failure before phase 2 leaves the existing install untouched (AT-N6). Config and record are written only after all targets succeeded.
- Output: informational lines to stdout, errors as `buildit: error: <message>` to stderr with exit 1; usage errors `buildit: <message>` + `Run with --help for usage.` exit 2. Exit codes: 0 success/up to date/status/dry-run, 1 runtime failure, 2 usage error. SIGINT -> cleanup then exit 130.
- Windows: no POSIX-only calls (no `/dev/tty` default, `path.join`/`path.posix` where archive paths are concerned); not tested here.

### Tests (offline, `node --test`)
- `tests/node-installer/` holds the node test files (not named `test-*.sh`, so the aggregator ignores them) plus a `fixture.js` helper: builds a local git repo with three commits and tags (v0.1.0, v0.2.0, v0.9.0, v0.10.0, `v1.0.0-rc1`), produces `git archive --format=tar.gz` tarballs per ref (the real pax commit id is exercised), hostile tarballs (symlink under `skills/`, `../` path, absolute path, no `skills/`, no commit id, two top-level dirs, hardlink) built with system `tar` in the test only, and a local `http.createServer` on `127.0.0.1:0` serving the release JSON (`/api/latest`), the archives (`/archive/<ref>.tgz`, 404 for unknown refs, truncated/garbage bodies for failure cases). `BUILDIT_GIT_URL` points at the local repo path for the ls-remote fallback. Rationale: `fetch` does not support `file:` URLs, and adding a `file:` branch to production code only for tests is worse than a loopback server.
- Seams (same names as before, documented in `src/source.js` header only, not user-facing): `BUILDIT_API_URL`, `BUILDIT_GIT_URL`, `BUILDIT_ARCHIVE_URL` (with `{ref}`), `BUILDIT_TTY`.
- CLI tests spawn `node bin/buildit.js` (`child_process.spawnSync`, `cwd` = a temp project dir with `git init`, stdin piped, stdout/stderr captured, env seams set) so exit codes, streams, git top-level resolution, piped stdin and subdirectory runs are exercised for real; `tar.js` and config read/write get direct unit tests (pax long path, `prefix` field, bad checksum, truncated input, `g` header commit id, rewriting config heading in the middle/end/absent, CRLF).
- Files: `tests/node-installer/{fixture,tar,config,cli-install,cli-update-status,cli-failures}.test.js`; wrapper `tests/test-node-installer.sh`: runs `node --test tests/node-installer/` (skips with a failing check if `node` < 18, never silently), parses the TAP/spec summary (`# pass N`, `# fail M`) and prints `Results: N passed, M failed`; exits non-zero when M > 0 or no summary was parsed. Pass count = number of `node --test` tests (subtests included), so the aggregator total stays meaningful.
- Test list maps to the ATs: AT-N1 (package.json fields via JSON parse in the wrapper-run test, `--help` output), AT-N2 (latest via API, latest via ls-remote fallback with API returning 500 and with an invalid `tag_name`, `v0.10.0 > v0.9.0`, `--ref v0.1.0|main|<sha>`, `v1.0.0-rc1` ignored by latest, record tag=none for main/sha), AT-N3 (two targets, prompt via `BUILDIT_TTY` answers `1`, `2`, `1,2`, typed dir, empty, no terminal -> exit 1 message, saved + reused by update, `--target` replaces saved and reports dropped), AT-N4 (up-to-date no-op with mtimes unchanged, upgrade v0.1.0 -> v0.2.0 removes `buildit-beta` and adds `buildit-gamma`, `other-skill` untouched, update before install exits 1, update with a record but no saved targets exits 1), AT-N5 (byte and mtime snapshot of the whole project before/after `status` and `--dry-run`), AT-N6 (404 ref, garbage body, no `skills/`, symlink, hardlink, `../`, no commit id, read-only target via chmod (skipped when running as root), failure in the middle of a multi-target install leaves the previous skills and record intact, no `.buildit-new-*`/`.buildit-old-*` or temp leftovers), AT-N7 (stdin piped with `--target`, run from `project/sub/dir` in a git repo, run outside any git repo falls back to cwd), AT-N8 (`tests/test-node-installer.sh` asserts `install.sh` and `tests/test-install.sh` absent and `grep -rn 'install\.sh\|test-install'` over tracked files excluding `.scratch/` and `.git/` is empty), AT-N9 (README assertions added to `tests/test-readme.sh`), AT-N10 (wrapper itself + final `bash tests/run-all.sh`).
- TDD order: write `tests/node-installer/*` and the wrapper first (red), then implement module by module (tar -> archive validation -> project/config -> source -> apply -> commands/cli -> package.json) until green.

### Removal and documentation
- `git rm install.sh tests/test-install.sh`.
- README: replace the install section (lines 7-22) with the npx form: `npx github:loickaczmarek/buildit-framework install|update|status`, default = latest release, `--ref`, `--target` (repeatable), `--dry-run`, Node 18+ prerequisite (git also required), run from the project (git top-level is the root), saved `## Skills directories`, only `buildit-*` managed, aborts leave the install untouched, trust note (HTTPS to github.com, no checksum), next step `/buildit-project-bootstrap`; update the `## Skills directories` table row (line ~268, "written by the installer" without `install.sh`). The README must still not contain `installed-version` (AT-RV6) and must not mention `install.sh`.
- `language-framework.md` line 50: `written by install.sh` -> `written by the buildit installer CLI`.
- `team-practices.md` line 126 ("Offline installer tests"): rewrite for `tests/test-node-installer.sh` + `node --test`, the seams read by `src/source.js` and `src/project.js` (`BUILDIT_API_URL`, `BUILDIT_GIT_URL`, `BUILDIT_ARCHIVE_URL`, `BUILDIT_TTY`), loopback http server and `git archive` fixtures; line 174 ("resolution mechanics live in `task-skills-installer`") -> point to the CLI; line 176 keeps the record format unchanged. Add a one-line note in the README/Setup that Node is only needed for the installer, not for the skills.
- Do not edit `.scratch/plan/*` or `.scratch/done/*` (historical; they still mention `install.sh` and are outside the AT-N8 grep scope, which excludes `.scratch/`). Update `tests/test-release-versioning.sh` only if it names `install.sh` (currently it does not).
- `.gitignore`: add nothing (no build output). `package.json` `files` field not needed for a git spec.

### Manual post-merge checks (recorded for ship, not automated)
Real `releases/latest`, real codeload tarball and its pax commit id, and a real `npx github:loickaczmarek/buildit-framework status` run, all after `v0.1.0` exists; also verify the npx cache serves a current `main` (`npx --yes github:...#main` vs a stale cached clone).

### Self-critic (corrections applied above)
1. **`util.parseArgs` needs Node 18.3.0**, not 18.0: `engines.node` set to `>=18.3.0`, which still satisfies "Node 18+" (AT-N1 test asserts the range parses to a minimum major of 18). Alternative (hand-rolled parser) rejected: more code than parseArgs for the same result. README says "Node 18.3 or later (18+)". Flag this to the user at validation.
2. **`fetch` cannot read `file://`**: tests use a loopback http server instead of `curl file://` as in `install.sh`; no production code for tests. The `BUILDIT_*` seams stay but now are read by Node.
3. **Description says "temporary directory"**: kept literally (validated `skills/` entries extracted to `mkdtemp`), even though in-memory staging would be simpler, to match the confirmed description. The archive buffer itself stays in memory (small, avoids a second on-disk copy of untrusted data).
4. **Pax details**: `git archive` writes a global `g` header with `comment=<sha>` and uses per-entry `x` headers for paths longer than 100 chars; a parser reading only ustar names would silently truncate long skill file paths. Handled and tested (long path fixture > 100 chars and the `prefix` field).
5. **Partial-failure atomicity across several targets**: `install.sh` stages everything first, then swaps; a failure during phase 2 on target B leaves target A already swapped but the record unwritten. Same as before (documented parity): acceptable because rerunning install converges; AT-N6 test asserts the record and config are not rewritten on failure and no scratch directories remain.
6. **Sort**: `sort -V` replaced by an explicit numeric semver comparison, tested with `v0.9.0` vs `v0.10.0`.
7. **Exit code on `update` with `--target`**: not specified in the task; chosen as usage error (2) so `update` stays "install with saved targets and no prompt". Flag at validation.
8. **Stale CLI via npx cache**: cannot be tested offline; manual check recorded. The CLI prints its own `package.json` version in `--help`/`--version` is out of scope (YAGNI), but `status` output names the CLI-independent installed and latest tags only.
9. **`/dev/tty` fallback dropped**: `install.sh` could prompt under `curl | bash`; under npx stdin is the terminal. AT-N3 only requires "on a terminal". Piped stdin without `--target` and without saved targets fails clearly (AT-N7).
10. **Running as root** makes `chmod` unwritable-target tests unreliable: that single test is skipped with a visible `skip` (reported by node:test) when `process.getuid() === 0`; the wrapper counts skips as neither pass nor fail and prints the number.
11. **Wrapper summary parsing**: depends on `node --test` printing `# pass`/`# fail` in the default reporter on Node 18 vs 20+ (spec reporter on a TTY, different otherwise). Use `--test-reporter=tap` only where supported; safer: wrapper runs with `NODE_TEST_CONTEXT` unset and parses the final `ℹ pass N`/`# pass N` line with a regex accepting both. Verified on the local Node 22; Node 18 unverified here (not installed), noted as a risk.

## Progress

## Files
- bin/buildit.js
- package.json
- src/errors.js
- src/cli.js
- src/commands.js
- src/source.js
- src/archive.js
- src/tar.js
- src/project.js
- src/apply.js
- tests/node-installer/fixture.js
- tests/node-installer/tar.test.js
- tests/node-installer/config.test.js
- tests/node-installer/cli-install.test.js
- tests/node-installer/cli-update-status.test.js
- tests/node-installer/cli-failures.test.js
- tests/test-node-installer.sh
- tests/test-readme.sh
- README.md
- .buildit/guidelines/language-framework.md
- .buildit/guidelines/team-practices.md
- install.sh
- tests/test-install.sh

## Retro
- Slowdown: none notable in the loop; the main detours were `util.parseArgs` needing Node 18.3 (caught in plan self-critic) and `fetch` not reading `file:` URLs (loopback server in tests).
- Configuration: the missing piece was a guideline line stating the installer is a zero-dependency Node CLI with `engines.node >= 18.3.0`; migrated to `language-framework.md` at ship. The offline-test convention in `team-practices.md` was already rewritten during build.
- Plan precision: precise enough (layout, behaviour decisions and test list matched the build). Manual post-merge checks remain open: real `releases/latest`, real codeload tarball pax commit id, a real `npx github:loickaczmarek/buildit-framework status` after `v0.1.0` exists, and npx cache freshness for `#main`.
