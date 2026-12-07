#!/usr/bin/env bash
# scripts/verify.sh — local mirror of the CI blocking chain (issue #70).
#
# Runs the deterministic gates CI enforces, locally, in one command:
#   CSS token guard → sloplint → ESLint → Vitest unit → coverage gate →
#   frontend build → backend pytest → no-secrets guard → simplified-char scan.
# Excluded on purpose (documented, not hidden):
#   - Playwright e2e: needs installed browsers; opt-in via `--with-e2e`.
#   - Snapshot idempotency: mutates the worktree (re-renders artifacts) — CI-only.
#
# Usage: bash scripts/verify.sh [--with-e2e]
# Verdict: exit 0 = all PASS, exit 1 = any FAIL. Same trust anchor as CI:
# the exit code is the verdict, not any agent's self-report.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

fails=0
RESULTS=()

step() { # step <name> <cmd...>
  local name="$1"; shift
  local out
  if out=$("$@" 2>&1); then
    RESULTS+=("PASS  $name")
  else
    RESULTS+=("FAIL  $name")
    fails=$((fails + 1))
    echo "$out" | tail -25 | sed 's/^/      /'
  fi
}

# node: a *working* node first. The system /usr/local node is broken on this
# host (missing libllhttp dylib) even though it is on PATH, so prefer the
# documented portable node (~/.hermes/node) and homebrew node over PATH.
for cand in "$HOME/.hermes/node/bin" /opt/homebrew/opt/node/bin; do
  if [ -x "$cand/node" ]; then export PATH="$cand:$PATH"; break; fi
done

# python: backend venv when present (this worktree, else main checkout).
# #77: candidates MUST be absolute — the backend steps run `cd backend && $PY ...`,
# so a relative candidate like backend/.venv/bin/python breaks after the cd
# (backend/backend/.venv/...) and the steps falsely FAIL even when the venv is fine.
PY="python3"
for cand in "$PWD/backend/.venv/bin/python" "$HOME/Projects/price-monitor-pwa/backend/.venv/bin/python"; do
  if [ -x "$cand" ]; then PY="$cand"; break; fi
done

WITH_E2E=0
if [ "${1:-}" = "--with-e2e" ]; then WITH_E2E=1; fi

step "css-token-guard"       bash -c '! grep -rInE "#[0-9a-fA-F]{6}" frontend/src --include="*.vue"'
step "sloplint"               node frontend/scripts/gate_sloplint.mjs
step "eslint"                 bash -c 'cd frontend && npm run lint'
step "vitest-unit"            bash -c 'cd frontend && npx vitest run'
step "coverage-gate"          bash -c 'cd frontend && npm run test:coverage'
step "frontend-build"         bash -c 'cd frontend && npm run build'
step "backend-pytest"         bash -c "cd backend && $PY -m pytest -q"
step "secrets-guard"          bash -c "cd backend && $PY -m pytest -q tests/test_no_secrets.py"
step "simplified-char-scan"   "$PY" scripts/check_simplified.py
if [ "$WITH_E2E" = 1 ]; then
  step "playwright-e2e"       bash -c 'cd frontend && npx playwright test'
fi

echo
echo "=== verify.sh verdict ==="
for r in "${RESULTS[@]}"; do echo "  $r"; done
echo "========================="
if [ "$fails" -gt 0 ]; then
  echo "VERDICT: FAIL ($fails step(s) failed) — do not merge"
  exit 1
fi
echo "VERDICT: PASS (all steps green)"
exit 0