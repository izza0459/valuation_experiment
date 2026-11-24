#!/usr/bin/env bash
# Gets a git worktree of this repo ready to run the backend checks:
#   - copies experiment/backend/.env from the main checkout (it isn't in git);
#   - reuses the main checkout's Python .venv (check.sh finds it);
#   - with --web, installs the web app's packages (npm ci) in this worktree.
# Run from the worktree's root:  bash .claude/scripts/worktree-setup.sh [--web]
set -euo pipefail

ROOT=$(git rev-parse --show-toplevel)
MAIN=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
cd "$ROOT"

if [ "$ROOT" = "$MAIN" ]; then
  echo "This is the main checkout; nothing to set up."
else
  if [ ! -f experiment/backend/.env ] && [ -f "$MAIN/experiment/backend/.env" ]; then
    cp "$MAIN/experiment/backend/.env" experiment/backend/.env
    echo "Copied backend .env from the main checkout."
  fi
fi

if [ "${1:-}" = "--web" ] && [ ! -d experiment/web/node_modules ]; then
  echo "Installing web packages (npm ci)..."
  (cd experiment/web && npm ci --no-audit --no-fund)
fi

echo "Worktree ready: $ROOT"
