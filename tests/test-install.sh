#!/usr/bin/env bash
# Tests for install.sh. Fully offline: the four BUILDIT_* seams of the installer
# always point at a local git repository, local tarballs and local files, so no
# test ever reaches GitHub. The real release (v0.1.0), the real releases/latest
# endpoint and the commit id of a real GitHub tarball are verified manually
# after merge, never here.

set -uo pipefail

source "$(dirname "$0")/lib/assertions.sh"

REPO_ROOT=$(pwd)
INSTALL="$REPO_ROOT/install.sh"
TMP=$(mktemp -d)
trap 'chmod -R u+rwx "$TMP" 2>/dev/null; rm -rf "$TMP"' EXIT

# --- Fixture: a local git repository with three commits and its archives -------------
FIX="$TMP/fixture"
mkdir -p "$FIX/archive" "$FIX/api" "$FIX/bad"
git init -q "$FIX/repo"
FXG() { git -C "$FIX/repo" -c user.name=fixture -c user.email=fixture@example.invalid "$@"; }
FXG symbolic-ref HEAD refs/heads/main
mkdir -p "$FIX/repo/skills/buildit-alpha" "$FIX/repo/skills/buildit-beta/sub" "$FIX/repo/skills/other-skill"
echo "alpha v1" > "$FIX/repo/skills/buildit-alpha/SKILL.md"
echo "beta v1" > "$FIX/repo/skills/buildit-beta/SKILL.md"
echo "beta deep" > "$FIX/repo/skills/buildit-beta/sub/deep.txt"
echo "other" > "$FIX/repo/skills/other-skill/SKILL.md"
echo "readme" > "$FIX/repo/README.md"
FXG add -A && FXG commit -qm "release 1"
FXG tag -a v0.1.0 -m v0.1.0
SHA1=$(FXG rev-parse HEAD)
# release 2: alpha changed, beta removed, gamma added
echo "alpha v2" > "$FIX/repo/skills/buildit-alpha/SKILL.md"
FXG rm -rq skills/buildit-beta
mkdir -p "$FIX/repo/skills/buildit-gamma"
echo "gamma v2" > "$FIX/repo/skills/buildit-gamma/SKILL.md"
FXG add -A && FXG commit -qm "release 2"
FXG tag -a v0.2.0 -m v0.2.0
FXG tag -a v0.9.0 -m v0.9.0
FXG tag -a v0.10.0 -m v0.10.0
SHA2=$(FXG rev-parse HEAD)
# main, ahead of the last release
echo "alpha main" > "$FIX/repo/skills/buildit-alpha/SKILL.md"
FXG add -A && FXG commit -qm "unreleased"
FXG tag -a v1.0.0-rc1 -m rc1
SHA3=$(FXG rev-parse HEAD)
for ref in v0.1.0 v0.2.0 v0.9.0 v0.10.0 main "$SHA1" "$SHA2"; do
  FXG archive --format=tar.gz --prefix="buildit-framework-$ref/" "$ref" > "$FIX/archive/$ref.tgz"
done
cat > "$FIX/api/latest.json" <<'EOF'
{
  "url": "https://api.example.invalid/releases/1",
  "tag_name": "v0.2.0",
  "name": "v0.2.0",
  "draft": false,
  "prerelease": false
}
EOF
# A repository without any release tag: the ls-remote fallback finds nothing.
git init -q "$FIX/empty"
git -C "$FIX/empty" -c user.name=f -c user.email=f@example.invalid commit -q --allow-empty -m init
git -C "$FIX/empty" -c user.name=f -c user.email=f@example.invalid tag -a v1.0.0-rc1 -m rc

# mk_bad NAME FUNCTION — git archive of a one-commit repo populated by FUNCTION.
mk_bad() {
  local w="$TMP/bad-$1"
  git init -q "$w" && ( cd "$w" && "$2" && git add -A && git -c user.name=f -c user.email=f@example.invalid commit -qm bad &&
    git archive --format=tar.gz --prefix=bad-1/ HEAD > "$FIX/bad/$1.tgz" )
}
bad_noskills() { echo r > README.md; }
bad_nobuildit() { mkdir -p skills/other-skill && echo o > skills/other-skill/SKILL.md; }
bad_symlink() { mkdir -p skills/buildit-alpha && echo a > skills/buildit-alpha/SKILL.md && ln -s /etc/passwd skills/buildit-alpha/link; }
mk_bad noskills bad_noskills
mk_bad nobuildit bad_nobuildit
mk_bad symlink bad_symlink
mkdir -p "$TMP/plain/skills/buildit-alpha" && echo a > "$TMP/plain/skills/buildit-alpha/SKILL.md"
tar -czf "$FIX/bad/notgit.tgz" -C "$TMP/plain" .

# --- Harness --------------------------------------------------------------------------
NOTTY="$TMP/no-tty"
N=0
reset_seams() {
  API="file://$FIX/api/latest.json"
  GITURL="$FIX/repo"
  ARCH="file://$FIX/archive/{ref}.tgz"
  TTY="$NOTTY"
  RUN_DIR=""
}
newproj() { N=$((N + 1)); P="$TMP/proj$N"; mkdir -p "$P"; reset_seams; }
inst() { # sets OUT and RC; always passes all four seams
  OUT=$(cd "${RUN_DIR:-$P}" && env BUILDIT_API_URL="$API" BUILDIT_GIT_URL="$GITURL" \
    BUILDIT_ARCHIVE_URL="$ARCH" BUILDIT_TTY="$TTY" bash "$INSTALL" "$@" 2>&1)
  RC=$?
}
answer() { printf '%s\n' "$1" > "$TMP/tty-answer"; TTY="$TMP/tty-answer"; }
snap_full() { (cd "$1" && { find . -printf '%p|%y|%s|%T@|%l\n' | LC_ALL=C sort
  find . -type f | LC_ALL=C sort | while IFS= read -r f; do printf '%s %s\n' "$f" "$(cksum < "$f")"; done; }); }
snap_content() { (cd "$1" && { find . -printf '%p|%y|%l\n' | LC_ALL=C sort
  find . -type f | LC_ALL=C sort | while IFS= read -r f; do printf '%s %s\n' "$f" "$(cksum < "$f")"; done; }); }
rec() { sed -n "s/^$2=//p" "$1/.buildit/installed-version" 2>/dev/null; }
cfg_value() { awk '/^## /{on=($0=="## Skills directories");next} on&&/^[ \t]*$/{next} on&&/^#/{next} on{print;exit}' "$1/.buildit/config.md" 2>/dev/null; }
content() { cat "$1" 2>/dev/null; }
exists() { [[ -e "$1" || -L "$1" ]]; }
check() { # label, condition-result (0 = pass)
  if [[ "$2" -eq 0 ]]; then ok "$1"; else fail "$1"; fi
}

# --- AT-I1: default ref = latest release -------------------------------------------------
newproj
inst --target .claude/skills
same "AT-I1: default install succeeds" "$RC" "0"
same "AT-I1: record tag is the latest release" "$(rec "$P" tag)" "v0.2.0"
same "AT-I1: record sha is the release commit" "$(rec "$P" sha)" "$SHA2"
in_text "AT-I1: output prints the resolved tag" "$OUT" "v0.2.0"
in_text "AT-I1: output prints the resolved sha" "$OUT" "$SHA2"
same "AT-I1: record holds exactly two lines" "$(wc -l < "$P/.buildit/installed-version" | tr -d ' ')" "2"
same "AT-I1: installed content is the release content" "$(content "$P/.claude/skills/buildit-alpha/SKILL.md")" "alpha v2"
check "AT-I1: a skill removed in the release is absent" "$(exists "$P/.claude/skills/buildit-beta"; echo $((1 - $?)))"

newproj
API="$FIX/missing.json"
inst --target .claude/skills
same "AT-I1: ls-remote fallback succeeds when the API is unavailable" "$RC" "0"
same "AT-I1: fallback picks the highest release (v0.10.0 over v0.9.0, ignoring v1.0.0-rc1)" "$(rec "$P" tag)" "v0.10.0"

newproj
API="$FIX/missing.json"; GITURL="$FIX/empty"
inst --target .claude/skills
same "AT-I1: no release at all aborts" "$RC" "1"
in_text "AT-I1: no release message suggests --ref" "$OUT" "--ref"
check "AT-I1: nothing written when no release is found" "$([[ -z "$(ls -A "$P")" ]]; echo $?)"

# --- AT-I2: explicit refs ----------------------------------------------------------------------
newproj
inst --ref v0.1.0 --target .claude/skills
same "AT-I2: --ref tag succeeds" "$RC" "0"
same "AT-I2: --ref tag records the tag" "$(rec "$P" tag)" "v0.1.0"
same "AT-I2: --ref tag records its sha" "$(rec "$P" sha)" "$SHA1"
same "AT-I2: --ref tag installs that content" "$(content "$P/.claude/skills/buildit-alpha/SKILL.md")" "alpha v1"
same "AT-I2: --ref tag installs nested files" "$(content "$P/.claude/skills/buildit-beta/sub/deep.txt")" "beta deep"

newproj
inst --ref main --target .claude/skills
same "AT-I2: --ref main succeeds" "$RC" "0"
same "AT-I2: --ref main records tag=none" "$(rec "$P" tag)" "none"
same "AT-I2: --ref main records the sha of main" "$(rec "$P" sha)" "$SHA3"
same "AT-I2: --ref main installs the latest commit" "$(content "$P/.claude/skills/buildit-alpha/SKILL.md")" "alpha main"

newproj
inst --ref "$SHA2" --target .claude/skills
same "AT-I2: --ref sha succeeds" "$RC" "0"
same "AT-I2: --ref sha records tag=none" "$(rec "$P" tag)" "none"
same "AT-I2: --ref sha records that sha" "$(rec "$P" sha)" "$SHA2"

# --- AT-I3: targets, prompt, config ---------------------------------------------------------
newproj
inst --target .claude/skills --target .agents/skills
same "AT-I3: two --target succeed" "$RC" "0"
for d in .claude/skills .agents/skills; do
  check "AT-I3: $d holds alpha" "$([[ -f "$P/$d/buildit-alpha/SKILL.md" ]]; echo $?)"
  check "AT-I3: $d holds gamma" "$([[ -f "$P/$d/buildit-gamma/SKILL.md" ]]; echo $?)"
  check "AT-I3: $d never receives a non-buildit skill" "$(exists "$P/$d/other-skill"; echo $((1 - $?)))"
done
same "AT-I3: directories saved in config.md" "$(cfg_value "$P")" ".claude/skills, .agents/skills"
require_text "AT-I3: config.md gets the dedicated heading" "$P/.buildit/config.md" "## Skills directories"
require_text "AT-I3: config.md created with its title" "$P/.buildit/config.md" "# Project Configuration"
check "AT-I3: no staging leftovers in the target" "$([[ -z "$(find "$P/.claude/skills" -name '.buildit-*')" ]]; echo $?)"

# a later run without flags reuses the saved directories (no prompt: the tty is unavailable)
newproj
inst --ref v0.1.0 --target .claude/skills --target .agents/skills
inst
same "AT-I3: rerun without flags succeeds without prompting" "$RC" "0"
same "AT-I3: rerun without flags updates the first saved directory" "$(content "$P/.claude/skills/buildit-alpha/SKILL.md")" "alpha v2"
same "AT-I3: rerun without flags updates the second saved directory" "$(content "$P/.agents/skills/buildit-alpha/SKILL.md")" "alpha v2"

newproj
inst
same "AT-I3: no target and no tty aborts" "$RC" "1"
in_text "AT-I3: abort message asks for --target" "$OUT" "--target"
check "AT-I3: nothing written when aborting for lack of target" "$([[ -z "$(ls -A "$P")" ]]; echo $?)"

for pair in "1|.claude/skills" "2|.agents/skills" "1,2|.claude/skills, .agents/skills" "|.claude/skills" "tools/skills|tools/skills"; do
  newproj; answer "${pair%%|*}"
  inst
  same "AT-I3: prompt answer '${pair%%|*}' installs" "$RC" "0"
  same "AT-I3: prompt answer '${pair%%|*}' is saved" "$(cfg_value "$P")" "${pair#*|}"
  first="${pair#*|}"; first="${first%%,*}"
  check "AT-I3: prompt answer '${pair%%|*}' installs into $first" "$([[ -f "$P/$first/buildit-alpha/SKILL.md" ]]; echo $?)"
  TTY="$NOTTY"; inst
  same "AT-I3: answer '${pair%%|*}' is reused without prompting" "$RC" "0"
done
newproj; answer "1"; inst
in_text "AT-I3: prompt proposes Claude mode" "$OUT" ".claude/skills (Claude mode)"
in_text "AT-I3: prompt proposes Generic mode" "$OUT" ".agents/skills (Generic mode)"

# existing config.md without trailing newline: every other heading is preserved byte for byte
newproj
mkdir -p "$P/.buildit"
printf '# Project Configuration\n\n## Test command\nbash tests/run-all.sh\n\n## Base branch\nmain' > "$P/.buildit/config.md"
ORIG=$(cat "$P/.buildit/config.md")
inst --target .claude/skills
same "AT-I3: install with an existing config.md succeeds" "$RC" "0"
same "AT-I3: existing content kept byte for byte" "$(head -c ${#ORIG} "$P/.buildit/config.md")" "$ORIG"
same "AT-I3: heading appended to an existing config.md" "$(cfg_value "$P")" ".claude/skills"
same "AT-I3: test command untouched" "$(awk '/^## Test command/{on=1;next} on{print;exit}' "$P/.buildit/config.md")" "bash tests/run-all.sh"

# an existing empty heading gets its value; neighbours are untouched
newproj
mkdir -p "$P/.buildit"
printf '# Project Configuration\n\n## Skills directories\n\n## Base branch\ndevelop\n' > "$P/.buildit/config.md"
inst --target .claude/skills
same "AT-I3: empty heading filled" "$(cfg_value "$P")" ".claude/skills"
same "AT-I3: base branch after the filled heading untouched" "$(awk '/^## Base branch/{on=1;next} on{print;exit}' "$P/.buildit/config.md")" "develop"
same "AT-I3: heading kept once" "$(grep -c '^## Skills directories' "$P/.buildit/config.md")" "1"

# a comment line under the heading is never taken as the value
newproj
mkdir -p "$P/.buildit"
printf '## Skills directories\n# one directory per skills folder\n\n## Base branch\nmain\n' > "$P/.buildit/config.md"
inst
same "AT-I3: a comment line is not a value (no target and no tty aborts)" "$RC" "1"
answer "2"; inst
same "AT-I3: prompt after a comment-only heading succeeds" "$RC" "0"
same "AT-I3: value saved after a comment-only heading" "$(cfg_value "$P")" ".agents/skills"
require_text "AT-I3: the comment line is preserved" "$P/.buildit/config.md" "# one directory per skills folder"

# a saved value is replaced by --target
newproj
inst --target .claude/skills
inst --target .agents/skills
same "AT-I3: --target replaces the saved value" "$(cfg_value "$P")" ".agents/skills"
in_text_re "AT-I3: dropped directory reported as no longer managed" "$OUT" "[Nn]o longer managed.*\.claude/skills"
check "AT-I3: dropped directory left untouched" "$([[ -f "$P/.claude/skills/buildit-alpha/SKILL.md" ]]; echo $?)"

# the project root is the git top-level directory
newproj
git init -q "$P" && mkdir -p "$P/sub/dir"; RUN_DIR="$P/sub/dir"
inst --target .claude/skills
same "AT-I3: run from a subdirectory of a git project succeeds" "$RC" "0"
check "AT-I3: skills land in the git top-level directory" "$([[ -f "$P/.claude/skills/buildit-alpha/SKILL.md" ]]; echo $?)"
check "AT-I3: nothing written in the subdirectory" "$([[ -z "$(ls -A "$P/sub/dir")" ]]; echo $?)"

# piped mode: stdin is the script, the prompt reads BUILDIT_TTY
newproj; answer "1"
OUT=$(cd "$P" && cat "$INSTALL" | env BUILDIT_API_URL="$API" BUILDIT_GIT_URL="$GITURL" \
  BUILDIT_ARCHIVE_URL="$ARCH" BUILDIT_TTY="$TTY" bash -s -- 2>&1); RC=$?
same "AT-I3: piped run (cat install.sh | bash -s) succeeds" "$RC" "0"
check "AT-I3: piped run installs after prompting" "$([[ -f "$P/.claude/skills/buildit-alpha/SKILL.md" ]]; echo $?)"

# --- AT-I4: reruns, updates, foreign skills ------------------------------------------------------
newproj
inst --target .claude/skills
BEFORE=$(snap_full "$P")
ARCH="file://$FIX/missing/{ref}.tgz"   # any download attempt would fail
inst
same "AT-I4: rerun up to date succeeds" "$RC" "0"
in_text "AT-I4: rerun says Already up to date" "$OUT" "Already up to date"
same "AT-I4: rerun up to date changes nothing (content, mtime)" "$(snap_full "$P")" "$BEFORE"
inst --ref v0.2.0
in_text "AT-I4: same tag via --ref is up to date without download" "$OUT" "Already up to date"
inst --ref "$SHA2"
in_text "AT-I4: same sha via --ref is up to date without download" "$OUT" "Already up to date"
same "AT-I4: still unchanged afterwards" "$(snap_full "$P")" "$BEFORE"

newproj
inst --ref v0.1.0 --target .claude/skills
mkdir -p "$P/.claude/skills/other-skill" "$P/.claude/skills/my-own"
echo "mine" > "$P/.claude/skills/other-skill/SKILL.md"
echo "mine too" > "$P/.claude/skills/my-own/SKILL.md"
echo "stray" > "$P/.claude/skills/notes.txt"
OTHER=$(snap_full "$P/.claude/skills/other-skill"; snap_full "$P/.claude/skills/my-own"; cksum < "$P/.claude/skills/notes.txt")
inst
same "AT-I4: update to the newer release succeeds" "$RC" "0"
same "AT-I4: record now holds the newer tag" "$(rec "$P" tag)" "v0.2.0"
same "AT-I4: updated skill has the new content" "$(content "$P/.claude/skills/buildit-alpha/SKILL.md")" "alpha v2"
check "AT-I4: new skill added" "$([[ -f "$P/.claude/skills/buildit-gamma/SKILL.md" ]]; echo $?)"
check "AT-I4: skill no longer shipped removed" "$(exists "$P/.claude/skills/buildit-beta"; echo $((1 - $?)))"
in_text_re "AT-I4: report lists the added skill" "$OUT" "[Aa]dded.*buildit-gamma"
in_text_re "AT-I4: report lists the updated skill" "$OUT" "[Uu]pdated.*buildit-alpha"
in_text_re "AT-I4: report lists the removed skill" "$OUT" "[Rr]emoved.*buildit-beta"
same "AT-I4: other skills and stray files keep their bytes" "$(snap_full "$P/.claude/skills/other-skill"; snap_full "$P/.claude/skills/my-own"; cksum < "$P/.claude/skills/notes.txt")" "$OTHER"
check "AT-I4: no staging leftovers" "$([[ -z "$(find "$P/.claude/skills" -name '.buildit-*')" ]]; echo $?)"

# changed targets with the same version still install
newproj
inst --target .claude/skills
inst --ref v0.2.0 --target .agents/skills
same "AT-I4: same version with a new target succeeds" "$RC" "0"
check "AT-I4: the new target is filled" "$([[ -f "$P/.agents/skills/buildit-alpha/SKILL.md" ]]; echo $?)"

# a symlink in the target is replaced, never followed
newproj
inst --ref v0.1.0 --target .claude/skills
mkdir -p "$TMP/outside-$N"; echo keep > "$TMP/outside-$N/SKILL.md"
rm -rf "$P/.claude/skills/buildit-alpha" && ln -s "$TMP/outside-$N" "$P/.claude/skills/buildit-alpha"
inst
same "AT-I4: update over a symlinked skill succeeds" "$RC" "0"
same "AT-I4: the symlink target was not modified" "$(content "$TMP/outside-$N/SKILL.md")" "keep"
check "AT-I4: the symlink was replaced by a real directory" "$([[ -d "$P/.claude/skills/buildit-alpha" && ! -L "$P/.claude/skills/buildit-alpha" ]]; echo $?)"

# --- AT-I5: --check and --dry-run write nothing ---------------------------------------------------------
newproj
BEFORE=$(snap_full "$P")
inst --check
same "AT-I5: --check on a fresh project succeeds without a target" "$RC" "0"
in_text "AT-I5: --check reports not installed" "$OUT" "not installed"
in_text "AT-I5: --check prints the latest tag" "$OUT" "v0.2.0"
same "AT-I5: --check writes nothing on a fresh project" "$(snap_full "$P")" "$BEFORE"
inst --dry-run --target .claude/skills
same "AT-I5: --dry-run succeeds" "$RC" "0"
in_text_re "AT-I5: --dry-run lists what would be added" "$OUT" "[Aa]dded.*buildit-alpha"
in_text "AT-I5: --dry-run says nothing is written" "$OUT" "Dry run"
same "AT-I5: --dry-run writes nothing on a fresh project" "$(snap_full "$P")" "$BEFORE"

newproj
inst --ref v0.1.0 --target .claude/skills
BEFORE=$(snap_full "$P")
inst --check
same "AT-I5: --check on an installed project succeeds" "$RC" "0"
in_text "AT-I5: --check shows the installed tag" "$OUT" "v0.1.0"
in_text "AT-I5: --check reports an available update" "$OUT" "update available"
inst --check --ref main
in_text "AT-I5: --check --ref main prints the sha of main" "$OUT" "$SHA3"
in_text "AT-I5: --check --ref main reports an available update" "$OUT" "update available"
inst --dry-run
same "AT-I5: --dry-run on an installed project succeeds" "$RC" "0"
in_text_re "AT-I5: --dry-run lists the updated skill" "$OUT" "[Uu]pdated.*buildit-alpha"
in_text_re "AT-I5: --dry-run lists the removed skill" "$OUT" "[Rr]emoved.*buildit-beta"
same "AT-I5: --check and --dry-run left the project identical" "$(snap_full "$P")" "$BEFORE"
inst
inst --check
in_text "AT-I5: --check reports up to date after the update" "$OUT" "up to date"

# --- AT-I6: failures leave the existing install untouched --------------------------------------------------------
newproj
inst --target .claude/skills
mkdir -p "$P/ro" "$P/.claude/skills/other-skill"; echo x > "$P/.claude/skills/other-skill/SKILL.md"
echo "not a directory" > "$P/blocked"
BASE=$(snap_content "$P")
BASERC=$(cd "$P" && cat .buildit/config.md)
fails() { # label, expected rc, message regex, args...
  local label=$1 rc=$2 re=$3; shift 3
  inst "$@"
  same "$label: exit code" "$RC" "$rc"
  in_text_re "$label: clear message" "$OUT" "$re"
  same "$label: existing install untouched" "$(snap_content "$P")" "$BASE"
}
ARCH="file://$FIX/missing/{ref}.tgz"
fails "AT-I6 download failure" 1 "[Dd]ownload failed" --ref main
ARCH="file://$FIX/archive/{ref}.tgz"
fails "AT-I6 unknown ref" 1 "[Dd]ownload failed.*nope-ref|nope-ref.*[Dd]ownload failed" --ref nope-ref
ARCH="file://$FIX/bad/noskills.tgz"
fails "AT-I6 archive without skills/" 1 "no skills/" --ref main
ARCH="file://$FIX/bad/nobuildit.tgz"
fails "AT-I6 archive with only non-buildit skills" 1 "no buildit skills" --ref main
ARCH="file://$FIX/bad/symlink.tgz"
fails "AT-I6 archive with a symlink" 1 "symlink|special file" --ref main
ARCH="file://$FIX/bad/notgit.tgz"
fails "AT-I6 archive without a commit id" 1 "commit id" --ref main
ARCH="file://$FIX/archive/{ref}.tgz"
fails "AT-I6 target whose parent is a regular file" 1 "not writable" --ref main --target blocked/skills --target .claude/skills
if [[ "$(id -u)" != "0" ]]; then
  chmod 555 "$P/ro"
  BASE=$(snap_content "$P")
  fails "AT-I6 read-only target parent" 1 "not writable" --ref main --target ro/skills --target .claude/skills
  chmod 755 "$P/ro"
else
  echo "SKIP: read-only parent case (running as root)"
fi
BASE=$(snap_content "$P")
fails "AT-I6 --ref with .." 2 "[Ii]nvalid --ref" --ref ../x
fails "AT-I6 --ref with a leading dash" 2 "[Ii]nvalid --ref" --ref -x
fails "AT-I6 --target with .." 2 "[Ii]nvalid --target" --target ../x
fails "AT-I6 absolute --target" 2 "[Ii]nvalid --target" --target /tmp/x
fails "AT-I6 --ref without value" 2 "needs a value" --ref
fails "AT-I6 --target without value" 2 "needs a value" --target
fails "AT-I6 unknown option" 2 "[Uu]nknown option" --frobnicate
inst --help
same "AT-I6: --help succeeds" "$RC" "0"
in_text "AT-I6: --help documents --check" "$OUT" "--check"

# the framework's own skills/ must never be a target (e.g. .claude/skills -> ../skills)
newproj
mkdir -p "$P/skills/buildit-own" "$P/.claude"; echo own > "$P/skills/buildit-own/SKILL.md"
ln -s ../skills "$P/.claude/skills"
BASE=$(snap_content "$P")
fails "AT-I6 target that resolves to the project's own skills/" 1 "own skills|would overwrite" --ref main --target .claude/skills

# --- AT-I7: README and guideline ------------------------------------------------------------------------------
README="README.md"
INS=$(section "$README" "## Installation")
INSN=$(normalize <<<"$INS")
same "AT-I7: '## Installation' appears exactly once" "$(count_outside_fences "$README" "## Installation")" "1"
before "AT-I7: Installation placed before Setup" "$README" "## Installation" "## Setup"
in_text "AT-I7: one-liner" "$INS" "curl -fsSL"
in_text_re "AT-I7: one-liner pinned to a release tag" "$INS" "raw\.githubusercontent\.com/loickaczmarek/buildit-framework/v[0-9]+\.[0-9]+\.[0-9]+/install\.sh"
absent_in_text "AT-I7: one-liner never points at a moving branch" "$INS" "/(main|master)/install\.sh"
in_text_re "AT-I7: default is the latest release" "$INSN" "latest [Rr]elease"
in_text "AT-I7: --ref documented" "$INS" "--ref"
in_text "AT-I7: --target documented" "$INS" "--target"
in_text "AT-I7: --check documented" "$INS" "--check"
in_text "AT-I7: --dry-run documented" "$INS" "--dry-run"
in_text "AT-I7: next step is the bootstrap skill" "$INS" "/buildit-project-bootstrap"
in_text "AT-I7: links to the release rules" "$INS" ".buildit/guidelines/team-practices.md#releases-and-versioning"
absent_in_text "AT-I7: installed-version record file not named in the README section" "$INS" "installed-version"
in_text_re "AT-I7: buildit- prefix is reserved" "$INSN" "buildit-.*(reserved|managed)"
CFG=$(section "$README" "## Project configuration")
in_text "AT-I7: Project configuration table has a Skills directories row" "$CFG" '`## Skills directories`'
GL=".buildit/guidelines/language-framework.md"
same "AT-I7: language-framework.md mentions the heading once" "$(grep -c '## Skills directories' "$GL")" "1"

# --- AT-I8: script hygiene -------------------------------------------------------------------------------------------
check "AT-I8: install.sh is executable" "$([[ -x "$INSTALL" ]]; echo $?)"
same "AT-I8: shebang" "$(head -n1 "$INSTALL")" "#!/usr/bin/env bash"
same "AT-I8: last line runs main only after everything is defined" "$(grep -v '^[[:space:]]*$' "$INSTALL" | tail -n1)" 'main "$@"'
require_regex "AT-I8: strict mode" "$INSTALL" '^set -euo pipefail'
require_text "AT-I8: references the guideline for the record format" "$INSTALL" "team-practices.md#releases-and-versioning"
require_absent "AT-I8: no eval" "$INSTALL" '(^|[^[:alnum:]_])eval[[:space:]]'
require_absent "AT-I8: never sources extracted content" "$INSTALL" '^[[:space:]]*(source|\.)[[:space:]]+"?\$\{?(WORK|EXTRACT)'
require_absent "AT-I8: never runs extracted scripts" "$INSTALL" '(bash|sh)[[:space:]]+"?\$\{?(WORK|EXTRACT)'
require_absent "AT-I8: no jq dependency" "$INSTALL" '(^|[^[:alnum:]_])jq([^[:alnum:]_]|$)'
check "AT-I8: bash -n passes" "$(bash -n "$INSTALL" 2>/dev/null; echo $?)"
HOSTS=$(grep -oE 'https?://[A-Za-z0-9.-]+' "$INSTALL" | sed 's|https\?://||' | sort -u)
BADHOSTS=$(grep -vxE 'api\.github\.com|github\.com|codeload\.github\.com|raw\.githubusercontent\.com' <<<"$HOSTS")
same "AT-I8: defaults only reach github.com hosts" "$BADHOSTS" ""
require_absent "AT-I8: this test never unsets a seam" "$0" 'unset[[:space:]]+BUILDIT_'

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
