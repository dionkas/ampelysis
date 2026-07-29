#!/usr/bin/env bash
# Start the Ampelysis backend and frontend together.
#
#   scripts/start.sh          run in the foreground (Ctrl-C stops both)
#   scripts/start.sh -d       run detached (stop with scripts/stop.sh)
#   scripts/start.sh --help   usage
#
# Ports can be overridden:  API_PORT=8001 WEB_PORT=3001 scripts/start.sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT_DIR/.run"
LOG_DIR="$RUN_DIR/logs"
API_PORT="${API_PORT:-8000}"
WEB_PORT="${WEB_PORT:-3000}"
DETACH=0

for arg in "$@"; do
  case "$arg" in
    -d|--detach) DETACH=1 ;;
    -h|--help)
      sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

# ── helpers ───────────────────────────────────────────────────────────────────

port_in_use() {
  python3 - "$1" <<'PY'
import socket, sys
s = socket.socket()
s.settimeout(0.4)
sys.exit(0 if s.connect_ex(("127.0.0.1", int(sys.argv[1]))) == 0 else 1)
PY
}

# Terminate a process and everything it spawned. uvicorn --reload and next dev
# both fork children that would otherwise keep the port bound.
kill_tree() {
  local pid="$1" child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    kill_tree "$child"
  done
  kill -TERM "$pid" 2>/dev/null || true
}

wait_for_http() {
  local url="$1" name="$2" tries="${3:-90}"
  for ((i = 0; i < tries; i++)); do
    if curl -fsS -o /dev/null --max-time 2 "$url" 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  echo "  ! $name did not come up within ${tries}s" >&2
  return 1
}

# ── preflight ─────────────────────────────────────────────────────────────────

if [ ! -f "$ROOT_DIR/.venv/bin/activate" ]; then
  cat >&2 <<EOF
No virtualenv at $ROOT_DIR/.venv

  python3 -m venv .venv && source .venv/bin/activate
  pip install -e "pipeline[dev]" -e "services/api[dev]"
EOF
  exit 1
fi

if [ ! -f "$ROOT_DIR/services/api/.env" ]; then
  echo "  · creating services/api/.env from .env.example"
  cp "$ROOT_DIR/services/api/.env.example" "$ROOT_DIR/services/api/.env"
fi

if [ ! -d "$ROOT_DIR/web/node_modules" ]; then
  echo "  · installing frontend dependencies (first run)"
  (cd "$ROOT_DIR/web" && yarn install --silent)
fi

for spec in "$API_PORT:backend" "$WEB_PORT:frontend"; do
  port="${spec%%:*}"; label="${spec##*:}"
  if port_in_use "$port"; then
    echo "Port $port is already in use. The $label may already be running." >&2
    echo "Stop it with: scripts/stop.sh" >&2
    exit 1
  fi
done

mkdir -p "$LOG_DIR"

# ── backend ───────────────────────────────────────────────────────────────────

echo "  · starting backend  on port $API_PORT"
(
  cd "$ROOT_DIR/services/api"
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.venv/bin/activate"
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
  exec uvicorn app.main:app --reload --port "$API_PORT"
) >"$LOG_DIR/api.log" 2>&1 &
API_PID=$!
echo "$API_PID" >"$RUN_DIR/api.pid"

# ── frontend ──────────────────────────────────────────────────────────────────

echo "  · starting frontend on port $WEB_PORT"
(
  cd "$ROOT_DIR/web"
  export NEXT_PUBLIC_API_BASE_URL="${NEXT_PUBLIC_API_BASE_URL:-http://localhost:$API_PORT}"
  exec yarn dev --port "$WEB_PORT"
) >"$LOG_DIR/web.log" 2>&1 &
WEB_PID=$!
echo "$WEB_PID" >"$RUN_DIR/web.pid"

# ── cleanup ───────────────────────────────────────────────────────────────────

shutdown() {
  trap - INT TERM EXIT
  echo
  echo "  · stopping…"
  kill_tree "$WEB_PID"
  kill_tree "$API_PID"
  wait "$API_PID" "$WEB_PID" 2>/dev/null || true
  rm -f "$RUN_DIR/api.pid" "$RUN_DIR/web.pid"
  echo "  · stopped"
}

if [ "$DETACH" -eq 0 ]; then
  trap shutdown INT TERM EXIT
fi

# ── readiness ─────────────────────────────────────────────────────────────────

ok=1
wait_for_http "http://127.0.0.1:$API_PORT/health" "backend" || ok=0
wait_for_http "http://127.0.0.1:$WEB_PORT" "frontend" 120 || ok=0

if [ "$ok" -eq 0 ]; then
  echo
  echo "Logs: $LOG_DIR/api.log  $LOG_DIR/web.log" >&2
  exit 1
fi

cat <<EOF

  Ampelysis is running.

    Dashboard   http://localhost:$WEB_PORT
    API docs    http://localhost:$API_PORT/docs
    Logs        .run/logs/api.log  .run/logs/web.log

EOF

if [ "$DETACH" -eq 1 ]; then
  echo "  Running in the background. Stop with:  scripts/stop.sh"
  echo
  exit 0
fi

echo "  Press Ctrl-C to stop both."
echo
wait "$API_PID" "$WEB_PID"
