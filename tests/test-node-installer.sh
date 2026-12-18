#!/usr/bin/env bash
# Runs the offline Node installer tests (tests/node-installer/*.test.js) through
# `node --test` and reports them in the aggregator's format. Also checks the
# removal of the legacy shell installer (AT-N8). Nothing here reaches the network:
# the CLI is pointed at a local git repository, tarballs and a loopback server.

set -uo pipefail

source "$(dirname "$0")/lib/assertions.sh"

# AT-N8: the shell installer and its test are gone, and nothing references them.
if [[ ! -e install.sh ]]; then ok "AT-N8: the shell installer no longer exists"; else fail "AT-N8: the shell installer still exists"; fi
if [[ ! -e tests/test-instal[l].sh ]]; then ok "AT-N8: its test file no longer exists"; else fail "AT-N8: its test file still exists"; fi
stale=$(git ls-files --cached --others --exclude-standard -- . ':!.scratch' ':!tests/test-node-installer.sh' | while IFS= read -r f; do
  [[ -f "$f" ]] && grep -nE 'instal[l][.]sh|test-instal[l]' -- "$f" | sed "s|^|$f:|"
done)
if [[ -z "$stale" ]]; then ok "AT-N8: no tracked file references the shell installer"; else fail "AT-N8: stale references: $stale"; fi

# Node 18.3+ is required (util.parseArgs); a missing or old node is a failure, never a silent skip.
node_major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [[ "$node_major" -ge 18 ]]; then
  ok "node $(node --version) available (18+ required)"
  # Written to a file so the exit status of node --test is not lost.
  out_file=$(mktemp)
  trap 'rm -f "$out_file"' EXIT
  node --test tests/node-installer/*.test.js > "$out_file" 2>&1
  node_status=$?
  # The summary is "# pass N" with the tap reporter and "ℹ pass N" with the spec reporter.
  node_pass=$(sed -nE 's/^(# |ℹ )pass ([0-9]+)$/\2/p' "$out_file" | tail -n1)
  node_fail=$(sed -nE 's/^(# |ℹ )fail ([0-9]+)$/\2/p' "$out_file" | tail -n1)
  node_skip=$(sed -nE 's/^(# |ℹ )skipped ([0-9]+)$/\2/p' "$out_file" | tail -n1)
  if [[ -z "$node_pass" || -z "$node_fail" ]]; then
    tail -n 40 "$out_file"
    fail "node --test printed no parseable summary"
  else
    PASS=$((PASS + node_pass))
    FAIL=$((FAIL + node_fail))
    echo "node --test: $node_pass passed, $node_fail failed, ${node_skip:-0} skipped"
    if [[ "$node_fail" -gt 0 || "$node_status" -ne 0 ]]; then
      grep -E '^\s*not ok|✖' "$out_file" | head -n 40
      [[ "$node_fail" -gt 0 ]] || fail "node --test exited with status $node_status"
    fi
  fi
else
  fail "node 18+ is required to test the installer (found major '${node_major}')"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
