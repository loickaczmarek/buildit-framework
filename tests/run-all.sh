#!/usr/bin/env bash
# Runs all test-*.sh files in the tests/ directory and aggregates results.
# Exits non-zero if any test file fails.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TOTAL_PASS=0
TOTAL_FAIL=0
ANY_FAILURE=0

for test_file in "$SCRIPT_DIR"/test-*.sh; do
  echo "=== $(basename "$test_file") ==="
  if output=$(bash "$test_file" 2>&1); then
    status=0
  else
    status=$?
    ANY_FAILURE=1
  fi
  echo "$output"
  # Counts come only from the file's final "Results: N passed, M failed" line;
  # a missing or unparseable line is a failure, so a file can never be skipped silently.
  results=$(echo "$output" | grep -E '^Results: [0-9]+ passed, [0-9]+ failed$' | tail -n1)
  if [[ -z "$results" ]]; then
    echo "FAIL: $(basename "$test_file") printed no parseable 'Results: N passed, M failed' line"
    ANY_FAILURE=1
    TOTAL_FAIL=$((TOTAL_FAIL + 1))
  else
    pass=$(echo "$results" | sed -E 's/^Results: ([0-9]+) passed, ([0-9]+) failed$/\1/')
    failed=$(echo "$results" | sed -E 's/^Results: ([0-9]+) passed, ([0-9]+) failed$/\2/')
    TOTAL_PASS=$((TOTAL_PASS + pass))
    TOTAL_FAIL=$((TOTAL_FAIL + failed))
  fi
  [[ $status -ne 0 ]] && ANY_FAILURE=1
  echo ""
done

echo "=============================="
echo "Total: $TOTAL_PASS passed, $TOTAL_FAIL failed"

[[ $ANY_FAILURE -eq 0 && $TOTAL_FAIL -eq 0 ]]
