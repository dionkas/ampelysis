#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR/services/api"
if [ -f "$ROOT_DIR/.venv/bin/activate" ]; then
  # Prefer monorepo-level virtualenv.
  source "$ROOT_DIR/.venv/bin/activate"
elif [ -f ".venv/bin/activate" ]; then
  source .venv/bin/activate
else
  echo "No virtualenv found. Create $ROOT_DIR/.venv or services/api/.venv first."
  exit 1
fi

if [ -f ".env" ]; then
  # Export API/provider settings for this session.
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

uvicorn app.main:app --reload --port 8000
