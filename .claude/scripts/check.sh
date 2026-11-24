#!/usr/bin/env bash
# The checks CI runs, for one worktree:  bash .claude/scripts/check.sh [backend|web|all]
#   backend: ruff, missing-migration check, pytest
#   web:     eslint, TypeScript
# Uses this worktree's Python .venv if it has one, else the main checkout's.
set -uo pipefail

WHAT=${1:-all}
ROOT=$(git rev-parse --show-toplevel)
MAIN=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
FAILED=0

python_bin() {
  for base in "$ROOT" "$MAIN"; do
    for p in "$base/experiment/backend/.venv/Scripts/python.exe" "$base/experiment/backend/.venv/bin/python"; do
      [ -x "$p" ] && { echo "$p"; return; }
    done
  done
  echo "python"
}

run() {
  local name=$1; shift
  echo "== $name"
  if "$@"; then echo "== $name: PASS"; else echo "== $name: FAIL"; FAILED=1; fi
}

if [ "$WHAT" = "backend" ] || [ "$WHAT" = "all" ]; then
  PY=$(python_bin)
  cd "$ROOT/experiment/backend"
  run "ruff" "$PY" -m ruff check .
  run "migrations" "$PY" manage.py makemigrations --check --dry-run
  run "pytest" "$PY" -m pytest -q -p no:cacheprovider
fi

if [ "$WHAT" = "web" ] || [ "$WHAT" = "all" ]; then
  cd "$ROOT/experiment/web"
  if [ ! -d node_modules ]; then
    echo "== web: node_modules missing; run: bash .claude/scripts/worktree-setup.sh --web"
    FAILED=1
  else
    run "eslint" ./node_modules/.bin/eslint .
    run "tsc" ./node_modules/.bin/tsc --noEmit
  fi
fi

if [ $FAILED -eq 0 ]; then echo "ALL CHECKS PASSED ($WHAT)"; else echo "SOME CHECKS FAILED ($WHAT)"; fi
exit $FAILED
