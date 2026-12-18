#!/usr/bin/env bash
# Structural tests for the release and versioning documentation (offline:
# tag and release existence are verified manually after merge, never here).

set -euo pipefail

source "$(dirname "$0")/lib/assertions.sh"

GUIDE=".buildit/guidelines/team-practices.md"
README="README.md"
HEADING='## Releases and versioning'

REL=$(section "$GUIDE" "$HEADING")
RELN=$(normalize <<<"$REL")

# AT-RV1: the section exists exactly once, after ## Branches
same "AT-RV1: '$HEADING' appears exactly once" "$(count_outside_fences "$GUIDE" "$HEADING")" "1"
before "AT-RV1: section placed after '## Branches'" "$GUIDE" "## Branches" "$HEADING"

# AT-RV2: scheme
in_text "AT-RV2: tag format" "$REL" 'vMAJOR.MINOR.PATCH'
in_text "AT-RV2: first tag" "$REL" 'v0.1.0'
in_text_re "AT-RV2: pre-1.0 rule" "$RELN" 'pre-1\.0|Pre-1\.0'
in_text_re "AT-RV2: tags are created on main" "$RELN" 'on `main`'
in_text_re "AT-RV2: skill contract is defined" "$RELN" '[Ss]kill contract'

# AT-RV3: pre-release checks
in_text "AT-RV3: tests run before tagging" "$REL" 'bash tests/run-all.sh'
in_text "AT-RV3: up to date with origin/main" "$REL" 'origin/main'
in_text_re "AT-RV3: clean tree" "$RELN" 'clean (working )?tree'

# AT-RV4: release commands, ordering and prohibitions
in_text "AT-RV4: gh release create" "$REL" 'gh release create'
in_text "AT-RV4: --generate-notes" "$REL" '--generate-notes'
in_text "AT-RV4: --verify-tag" "$REL" '--verify-tag'
before_in "AT-RV4: git tag precedes git push" "$REL" 'git tag -a' 'git push origin'
before_in "AT-RV4: git push precedes gh release create" "$REL" 'git push origin' 'gh release create'
in_text_re "AT-RV4: --prerelease and --draft forbidden" "$RELN" '[Nn]ever (pass|use) `--prerelease` or `--draft`'
in_text "AT-RV4: verification command" "$REL" 'gh release view --json tagName'
in_text_re "AT-RV4: published tag is never moved" "$RELN" 'never moved or deleted'
in_text_re "AT-RV4: latest release resolution pattern" "$RELN" 'releases/latest'

# AT-RV5: scope exclusions
in_text_re "AT-RV5: no CHANGELOG file" "$RELN" 'no CHANGELOG'
in_text_re "AT-RV5: no CI automation" "$RELN" '(no|not) (automated|automation)|not automated|no CI'

# AT-RV6: installed version record, documented once
in_text "AT-RV6: record file" "$REL" '.buildit/installed-version'
in_text "AT-RV6: tag key" "$REL" 'tag='
in_text "AT-RV6: sha key" "$REL" 'sha='
require_absent "AT-RV6: record file not restated in README" "$README" 'installed-version'
n=$({ grep -rl 'installed-version' skills || true; } | wc -l | tr -d ' ')
same "AT-RV6: record file not restated in any skill" "$n" "0"

# AT-RV7: README
RM_HEADING='## Versioning and releases'
RM=$(section "$README" "$RM_HEADING")
same "AT-RV7: README '$RM_HEADING' appears exactly once" "$(count_outside_fences "$README" "$RM_HEADING")" "1"
before "AT-RV7: README section placed after '## Setup'" "$README" "## Setup" "$RM_HEADING"
in_text "AT-RV7: links to the guideline section" "$RM" '.buildit/guidelines/team-practices.md#releases-and-versioning'
in_text_re "AT-RV7: latest release by default" "$(normalize <<<"$RM")" 'latest (GitHub )?[Rr]elease'
in_text "AT-RV7: first release" "$RM" 'v0.1.0'
in_text "AT-RV7: releases/latest page" "$RM" 'github.com/loickaczmarek/buildit-framework/releases/latest'

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
