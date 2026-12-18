#!/usr/bin/env bash
# install.sh - installs the buildit skills into a project.
#
# From a clone:     bash install.sh [options]
# Piped (pinned):   curl -fsSL https://raw.githubusercontent.com/loickaczmarek/buildit-framework/<tag>/install.sh | bash -s -- [options]
#
# Options:
#   --ref <tag|branch|sha>  install exactly that ref (default: the latest release)
#   --target <dir>          skills directory, relative to the project root; repeatable.
#                           Without it, the directories saved in .buildit/config.md are
#                           used, or you are asked (.claude/skills or .agents/skills).
#   --check                 report installed vs latest, change nothing
#   --dry-run               report what would change, change nothing
#   -h, --help              show this help
#
# Only the buildit-* skill directories are managed; nothing else in the target
# directories is read for modification. Downloaded content is untrusted data: it is
# extracted into a fresh temporary directory and never executed or sourced.
#
# The installed version record (name, keys, "tag=none" rule) and the definition of
# "latest release" are defined once in
# .buildit/guidelines/team-practices.md#releases-and-versioning
#
# Test seams (default: the public GitHub endpoints of the repository):
#   BUILDIT_API_URL      JSON of the latest release (reads "tag_name")
#   BUILDIT_GIT_URL      repository used by `git ls-remote --tags` when the API fails
#   BUILDIT_ARCHIVE_URL  tar.gz archive URL; {ref} is replaced by the ref
#   BUILDIT_TTY          where the interactive prompt reads (default /dev/tty)
#
# Exit codes: 0 success, up to date, --check, --dry-run; 1 runtime failure; 2 usage error.

set -euo pipefail

REPO_SLUG="loickaczmarek/buildit-framework"
RECORD_FILE=".buildit/installed-version"
CONFIG_FILE=".buildit/config.md"
CONFIG_HEADING="## Skills directories"
RELEASE_RE='^v[0-9]+\.[0-9]+\.[0-9]+$'

REF=""
CHECK=0
DRY_RUN=0
CLI_TARGETS=()
TARGETS=()
SAVED_TARGETS=()
PROJECT_ROOT=""
WORK=""
EXTRACT=""
SKILLS=()
CLEANUP_PATHS=()
RECORD_TAG=""
RECORD_SHA=""
LATEST_TAG=""
TAG=""
SHA=""

usage() { sed -n '2,/^$/p' "${BASH_SOURCE[0]:-$0}" 2>/dev/null | sed 's/^# \{0,1\}//' || true; }
die() { echo "install.sh: error: $*" >&2; exit 1; }
usage_die() { echo "install.sh: $*" >&2; echo "Run with --help for usage." >&2; exit 2; }

cleanup() {
  [ -n "$WORK" ] && rm -rf "$WORK"
  local p
  for p in ${CLEANUP_PATHS[@]+"${CLEANUP_PATHS[@]}"}; do rm -rf "$p"; done
  return 0
}

# --- Arguments -----------------------------------------------------------------

valid_ref() {
  [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] && [[ "$1" != *..* ]]
}

# normalize_target DIR - prints the project-relative directory, fails when unsafe.
normalize_target() {
  local t=$1
  while [[ "$t" == */ ]]; do t=${t%/}; done
  while [[ "$t" == ./* ]]; do t=${t#./}; done
  case "$t" in
    ""|.|/*|..|../*|*/..|*/../*|*,*) return 1 ;;
  esac
  [[ "$t" != *[[:cntrl:]]* ]] || return 1
  printf '%s' "$t"
}

parse_args() {
  local t
  while [ $# -gt 0 ]; do
    case "$1" in
      --ref)
        [ $# -ge 2 ] || usage_die "--ref needs a value"
        valid_ref "$2" || usage_die "Invalid --ref '$2'"
        REF=$2; shift 2 ;;
      --target)
        [ $# -ge 2 ] || usage_die "--target needs a value"
        t=$(normalize_target "$2") || usage_die "Invalid --target '$2' (use a directory relative to the project, without '..')"
        CLI_TARGETS+=("$t"); shift 2 ;;
      --check) CHECK=1; shift ;;
      --dry-run) DRY_RUN=1; shift ;;
      -h|--help) usage; exit 0 ;;
      *) usage_die "Unknown option '$1'" ;;
    esac
  done
}

require_tools() {
  local c
  for c in curl tar git awk sed sort gzip mktemp diff cp mv find; do
    command -v "$c" >/dev/null 2>&1 || die "Required command not found: $c"
  done
}

set_project_root() {
  if PROJECT_ROOT=$(git rev-parse --show-toplevel 2>/dev/null); then :; else PROJECT_ROOT=$(pwd -P); fi
  cd "$PROJECT_ROOT"
  echo "Project: $PROJECT_ROOT"
}

# --- Config heading and installed version record ----------------------------------

# config_dirs - prints the value of the heading (Config value rule: first non-empty,
# non-comment line under the heading, read only within the heading).
config_dirs() {
  [ -f "$CONFIG_FILE" ] || return 0
  awk -v h="$CONFIG_HEADING" '
    { line = $0; sub(/[ \t\r]+$/, "", line) }
    line ~ /^##[ \t]/ { if (on) exit; on = (line == h); next }
    !on || line == "" || line ~ /^#/ { next }
    { print line; exit }
  ' "$CONFIG_FILE"
}

split_targets() { # "a, b" -> TARGETS entries
  local raw=$1 part t
  local parts=()
  IFS=',' read -r -a parts <<<"$raw"
  for part in ${parts[@]+"${parts[@]}"}; do
    part=${part#"${part%%[![:space:]]*}"}; part=${part%"${part##*[![:space:]]}"}
    [ -n "$part" ] || continue
    t=$(normalize_target "$part") || die "Invalid directory '$part' in $CONFIG_FILE or answer"
    TARGETS+=("$t")
  done
}

join_targets() { # args -> "a, b"
  local out="" t
  for t in "$@"; do out="${out:+$out, }$t"; done
  printf '%s' "$out"
}

write_config_dirs() { # value
  local value=$1 tmp
  mkdir -p "$(dirname "$CONFIG_FILE")"
  tmp=$(mktemp "$(dirname "$CONFIG_FILE")/.config.XXXXXX")
  CLEANUP_PATHS+=("$tmp")
  if [ ! -f "$CONFIG_FILE" ]; then
    printf '# Project Configuration\n\n%s\n%s\n' "$CONFIG_HEADING" "$value" > "$tmp"
  elif grep -Eq "^${CONFIG_HEADING}[[:space:]]*\$" "$CONFIG_FILE"; then
    awk -v h="$CONFIG_HEADING" -v value="$value" '
      function flush(   i, vi) {
        if (!insec) return
        for (i = 2; i <= n; i++) if (!vi && buf[i] !~ /^[ \t\r]*$/ && buf[i] !~ /^#/) vi = i
        print buf[1]
        if (!vi) print value
        for (i = 2; i <= n; i++) print (i == vi ? value : buf[i])
        insec = 0; n = 0
      }
      { line = $0; sub(/[ \t\r]+$/, "", line) }
      line ~ /^##[ \t]/ { flush(); if (line == h) { insec = 1; n = 0 } }
      insec { buf[++n] = $0; next }
      { print }
      END { flush() }
    ' "$CONFIG_FILE" > "$tmp"
  else
    { cat "$CONFIG_FILE"
      [ "$(tail -c1 "$CONFIG_FILE" | wc -l)" -gt 0 ] || printf '\n'
      tail -n1 "$CONFIG_FILE" | grep -q '[^[:space:]]' && printf '\n'
      printf '%s\n%s\n' "$CONFIG_HEADING" "$value"; } > "$tmp"
  fi
  mv "$tmp" "$CONFIG_FILE"
}

read_record() {
  local tag sha
  RECORD_TAG=""; RECORD_SHA=""
  [ -f "$RECORD_FILE" ] || return 0
  tag=$(sed -n 's/^tag=//p' "$RECORD_FILE" | sed -n '1p')
  sha=$(sed -n 's/^sha=//p' "$RECORD_FILE" | sed -n '1p')
  if [[ "$sha" =~ ^[0-9a-f]{40}$ ]] && { [ "$tag" = none ] || [[ "$tag" =~ $RELEASE_RE ]]; }; then
    RECORD_TAG=$tag; RECORD_SHA=$sha
  fi
}

write_record() {
  local tmp
  mkdir -p "$(dirname "$RECORD_FILE")"
  tmp=$(mktemp "$(dirname "$RECORD_FILE")/.record.XXXXXX")
  CLEANUP_PATHS+=("$tmp")
  printf 'tag=%s\nsha=%s\n' "$TAG" "$SHA" > "$tmp"
  mv "$tmp" "$RECORD_FILE"
}

# --- Targets ---------------------------------------------------------------------------

tty_available() { { : < "$BUILDIT_TTY"; } 2>/dev/null; }

prompt_targets() {
  local answer=""
  tty_available || die "No target given and no terminal to ask on: pass --target <dir> (for example --target .claude/skills)"
  {
    echo "Where should the skills be installed?"
    echo "  1) .claude/skills (Claude mode)"
    echo "  2) .agents/skills (Generic mode)"
    printf 'Choose 1, 2, "1,2" or type directories, comma-separated [1]: '
  } >&2
  IFS= read -r answer 2>/dev/null < "$BUILDIT_TTY" || true
  echo >&2
  local parts=() part out=""
  IFS=',' read -r -a parts <<<"$answer"
  for part in ${parts[@]+"${parts[@]}"}; do
    part=${part#"${part%%[![:space:]]*}"}; part=${part%"${part##*[![:space:]]}"}
    case "$part" in
      1) part=.claude/skills ;;
      2) part=.agents/skills ;;
    esac
    out="${out:+$out,}$part"
  done
  [ -n "$out" ] || out=.claude/skills
  split_targets "$out"
}

resolve_targets() {
  local saved
  saved=$(config_dirs)
  [ -z "$saved" ] || { split_targets "$saved"; SAVED_TARGETS=(${TARGETS[@]+"${TARGETS[@]}"}); TARGETS=(); }
  if [ ${#CLI_TARGETS[@]} -gt 0 ]; then
    TARGETS=("${CLI_TARGETS[@]}")
  elif [ ${#SAVED_TARGETS[@]} -gt 0 ]; then
    TARGETS=("${SAVED_TARGETS[@]}")
  else
    prompt_targets
  fi
}

# real_path PATH - physical path, the missing tail is appended as is.
real_path() {
  local p=$1 rest="" dir
  while [ ! -e "$p" ] && [ ! -L "$p" ]; do rest="/$(basename "$p")$rest"; p=$(dirname "$p"); done
  [ -d "$p" ] || return 1
  dir=$(cd -P "$p" && pwd -P) || return 1
  printf '%s%s' "$dir" "$rest"
}

# check_targets - aborts unless every target can be created; drops duplicates.
check_targets() {
  local t real own="" kept=() seen="" nearest
  [ ! -d skills ] || own=$(cd -P skills && pwd -P)
  for t in "${TARGETS[@]}"; do
    nearest=$t
    while [ ! -e "$nearest" ] && [ ! -L "$nearest" ]; do nearest=$(dirname "$nearest"); done
    [ -d "$nearest" ] && [ -w "$nearest" ] && [ -x "$nearest" ] || die "Target not writable: $t"
    real=$(real_path "$t") || die "Target not writable: $t"
    [ -z "$own" ] || [ "$real" != "$own" ] || die "Target $t is this project's own skills/ directory: installing would overwrite the skill sources"
    case "
$seen
" in *"
$real
"*) continue ;; esac
    seen="$seen
$real"
    kept+=("$t")
  done
  TARGETS=("${kept[@]}")
}

# --- Version resolution ------------------------------------------------------------------

resolve_latest() {
  local json="" tag=""
  if json=$(curl -fsSL "$API_URL" 2>/dev/null); then
    tag=$(printf '%s\n' "$json" | sed -n '/"tag_name"/{s/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p;q;}')
  fi
  if ! [[ "$tag" =~ $RELEASE_RE ]]; then
    tag=$(git ls-remote --tags --refs "$GIT_URL" 2>/dev/null | sed -n 's|.*refs/tags/||p' \
      | { grep -E "$RELEASE_RE" || true; } | sort -V | sed -n '$p') || tag=""
  fi
  [[ "$tag" =~ $RELEASE_RE ]] || die "Could not determine the latest release of $REPO_SLUG: pass --ref <tag|branch|sha>"
  LATEST_TAG=$tag
}

# release_tag_of REF - the tag recorded for REF: itself when it is a release tag, else none.
release_tag_of() { if [[ "$1" =~ $RELEASE_RE ]]; then printf '%s' "$1"; else printf 'none'; fi; }

# matches_record REF - REF is the recorded tag or the recorded full sha.
matches_record() {
  [ -n "$RECORD_SHA" ] || return 1
  { [ "$RECORD_TAG" != none ] && [ "$1" = "$RECORD_TAG" ]; } || [ "$1" = "$RECORD_SHA" ]
}

same_targets() { # TARGETS equals SAVED_TARGETS
  [ ${#SAVED_TARGETS[@]} -gt 0 ] && [ "$(join_targets "${TARGETS[@]}")" = "$(join_targets "${SAVED_TARGETS[@]}")" ]
}

# --- Download and validation (the archive is untrusted data) -----------------------------

download_and_validate() { # REF - sets SHA, EXTRACT, SKILLS
  local ref=$1 url top list types name t
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/buildit-install.XXXXXX")
  url=$(printf '%s' "$ARCHIVE_URL" | sed "s|{ref}|$ref|g")
  curl -fsSL -o "$WORK/archive.tgz" "$url" 2>/dev/null \
    || die "Download failed for ref '$ref' (unknown ref or network error): $url"
  gzip -dc "$WORK/archive.tgz" > "$WORK/archive.tar" 2>/dev/null || die "Download failed for ref '$ref': not a gzip archive"
  SHA=$(git get-tar-commit-id < "$WORK/archive.tar" 2>/dev/null) || SHA=""
  [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "Archive for '$ref' carries no commit id (not a git archive): refusing to record an unknown version"

  list="$WORK/list"; types="$WORK/types"
  tar -tf "$WORK/archive.tar" > "$list" 2>/dev/null || die "Archive for '$ref' cannot be read"
  tar -tvf "$WORK/archive.tar" 2>/dev/null | cut -c1 > "$types"
  top=$(awk -F/ 'NR == 1 { print $1 }' "$list")
  [ -n "$top" ] && [ "$(awk -F/ '{ print $1 }' "$list" | sort -u | wc -l | tr -d ' ')" -eq 1 ] \
    || die "Archive for '$ref' has an unexpected layout"
  if awk '/^\// || /(^|\/)\.\.(\/|$)/ { bad = 1 } END { exit !bad }' "$list"; then
    die "Archive for '$ref' contains unsafe paths"
  fi
  awk -v p="$top/skills/" 'index($0, p) == 1 { f = 1 } END { exit !f }' "$list" \
    || die "Archive for '$ref' has no skills/ directory"
  if paste -d' ' "$types" "$list" | awk -v p="$top/skills/" 'index(substr($0, 3), p) == 1 && $1 != "-" && $1 != "d" { bad = 1 } END { exit !bad }'; then
    die "Archive for '$ref' contains a symlink or special file under skills/: refusing to install"
  fi

  EXTRACT="$WORK/extract"; mkdir "$EXTRACT"
  tar -xf "$WORK/archive.tar" -C "$EXTRACT" --strip-components=1 "$top/skills" 2>/dev/null \
    || die "Archive for '$ref' cannot be extracted"
  SKILLS=()
  for t in "$EXTRACT"/skills/*/; do
    [ -d "$t" ] || continue
    name=$(basename "$t")
    [[ "$name" =~ ^buildit-[a-z0-9-]+$ ]] && [ -f "$t/SKILL.md" ] && SKILLS+=("$name")
  done
  [ ${#SKILLS[@]} -gt 0 ] || die "Archive for '$ref' has no buildit skills under skills/"
}

# --- Plan, report, apply ----------------------------------------------------------------------

is_shipped() { local s; for s in "${SKILLS[@]}"; do [ "$s" = "$1" ] && return 0; done; return 1; }

ADDED=(); UPDATED=(); REMOVED=(); UNCHANGED=()

plan_target() { # index, dir
  local i=$1 t=$2 s d name
  ADDED[$i]=""; UPDATED[$i]=""; REMOVED[$i]=""; UNCHANGED[$i]=""
  for s in "${SKILLS[@]}"; do
    if [ ! -e "$t/$s" ] && [ ! -L "$t/$s" ]; then ADDED[$i]="${ADDED[$i]} $s"
    elif [ -d "$t/$s" ] && [ ! -L "$t/$s" ] && diff -r -q "$t/$s" "$EXTRACT/skills/$s" >/dev/null 2>&1; then UNCHANGED[$i]="${UNCHANGED[$i]} $s"
    else UPDATED[$i]="${UPDATED[$i]} $s"; fi
  done
  for d in "$t"/buildit-*; do
    [ -d "$d" ] || continue
    name=$(basename "$d")
    [[ "$name" =~ ^buildit-[a-z0-9-]+$ ]] || continue
    is_shipped "$name" || REMOVED[$i]="${REMOVED[$i]} $name"
  done
}

report_list() { # label, space-separated names
  [ -z "$2" ] || echo "  $1 ($(echo $2 | wc -w | tr -d ' ')):$2"
  return 0
}

report_target() { # index, dir
  echo "$2"
  report_list Added "${ADDED[$1]}"
  report_list Updated "${UPDATED[$1]}"
  report_list Removed "${REMOVED[$1]}"
  report_list Unchanged "${UNCHANGED[$1]}"
}

stage_skill() { # dir, skill
  local stage="$1/.buildit-new-$2"
  CLEANUP_PATHS+=("$stage")
  rm -rf "$stage"
  cp -R "$EXTRACT/skills/$2" "$stage" || die "Could not copy $2 into $1"
}

swap_skill() { # dir, skill
  local t=$1 s=$2 old="$1/.buildit-old-$2"
  CLEANUP_PATHS+=("$old")
  if [ -e "$t/$s" ] || [ -L "$t/$s" ]; then mv "$t/$s" "$old" || die "Could not replace $t/$s"; fi
  if ! mv "$t/.buildit-new-$s" "$t/$s"; then
    [ ! -e "$old" ] || mv "$old" "$t/$s"
    die "Could not install $t/$s (previous version restored)"
  fi
}

apply() {
  local i t s
  for i in "${!TARGETS[@]}"; do
    t=${TARGETS[$i]}
    mkdir -p "$t" || die "Target not writable: $t"
    for s in ${ADDED[$i]} ${UPDATED[$i]}; do stage_skill "$t" "$s"; done
  done
  for i in "${!TARGETS[@]}"; do
    t=${TARGETS[$i]}
    for s in ${ADDED[$i]} ${UPDATED[$i]}; do swap_skill "$t" "$s"; done
    for s in ${REMOVED[$i]}; do rm -rf "${t:?}/$s"; done
  done
}

# --- Flows ----------------------------------------------------------------------------------

check_flow() {
  local ref status
  read_record
  if [ -n "$REF" ]; then
    ref=$REF
    if matches_record "$ref"; then SHA=$RECORD_SHA; else download_and_validate "$ref"; fi
    echo "ref: $ref ($SHA)"
  else
    resolve_latest; ref=$LATEST_TAG
    echo "latest: $ref"
  fi
  if [ -z "$RECORD_SHA" ]; then echo "installed: none"; status="not installed"
  else
    echo "installed: $RECORD_TAG ($RECORD_SHA)"
    if { [ -n "$REF" ] && [ "$SHA" = "$RECORD_SHA" ]; } || { [ -z "$REF" ] && [ "$ref" = "$RECORD_TAG" ]; }; then
      status="up to date"; else status="update available"; fi
  fi
  echo "Status: $status"
}

install_flow() {
  local ref i dropped t
  read_record
  resolve_targets
  if [ -n "$REF" ]; then ref=$REF; else resolve_latest; ref=$LATEST_TAG; fi
  if matches_record "$ref" && same_targets; then
    echo "Already up to date: $RECORD_TAG ($RECORD_SHA)"; return 0
  fi
  download_and_validate "$ref"
  TAG=$(release_tag_of "$ref")
  echo "Resolved $ref: tag=$TAG sha=$SHA"
  if [ "$RECORD_SHA" = "$SHA" ] && [ "$RECORD_TAG" = "$TAG" ] && same_targets; then
    echo "Already up to date: $TAG ($SHA)"; return 0
  fi
  check_targets
  for i in "${!TARGETS[@]}"; do plan_target "$i" "${TARGETS[$i]}"; report_target "$i" "${TARGETS[$i]}"; done
  if [ "$DRY_RUN" -eq 1 ]; then echo "Dry run: nothing written"; return 0; fi
  apply
  if ! same_targets; then write_config_dirs "$(join_targets "${TARGETS[@]}")"; fi
  write_record
  for t in ${SAVED_TARGETS[@]+"${SAVED_TARGETS[@]}"}; do
    dropped=1
    for i in "${!TARGETS[@]}"; do [ "${TARGETS[$i]}" = "$t" ] && dropped=0; done
    [ "$dropped" -eq 0 ] || echo "No longer managed (left untouched): $t"
  done
  echo "Installed $TAG ($SHA) into: $(join_targets "${TARGETS[@]}")"
  echo "Next step: run /buildit-project-bootstrap in your agent to configure the project."
  echo "(This installer did not touch CLAUDE.md, guidelines or any other configuration value.)"
}

main() {
  API_URL="${BUILDIT_API_URL:-https://api.github.com/repos/$REPO_SLUG/releases/latest}"
  GIT_URL="${BUILDIT_GIT_URL:-https://github.com/$REPO_SLUG.git}"
  ARCHIVE_URL="${BUILDIT_ARCHIVE_URL:-}"
  [ -n "$ARCHIVE_URL" ] || ARCHIVE_URL="https://codeload.github.com/$REPO_SLUG/tar.gz/{ref}"
  BUILDIT_TTY="${BUILDIT_TTY:-/dev/tty}"
  trap cleanup EXIT
  trap 'exit 130' INT TERM
  parse_args "$@"
  require_tools
  set_project_root
  if [ "$CHECK" -eq 1 ]; then check_flow; else install_flow; fi
}

main "$@"
