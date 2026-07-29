#!/usr/bin/env bash
# Stop the Ampelysis backend and frontend started by scripts/start.sh -d
#
#   scripts/stop.sh
#
# Works from recorded PIDs. If those are stale (machine rebooted, processes
# started some other way), falls back to whatever is holding the ports.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT_DIR/.run"
API_PORT="${API_PORT:-8000}"
WEB_PORT="${WEB_PORT:-3000}"

kill_tree() {
  local pid="$1" child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    kill_tree "$child"
  done
  kill -TERM "$pid" 2>/dev/null || true
}

# TERM, give it a moment, then KILL anything still standing.
finish_off() {
  local pid="$1"
  for _ in {1..20}; do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 0.25
  done
  kill -KILL "$pid" 2>/dev/null || true
}

stopped=0

for name in web api; do
  pidfile="$RUN_DIR/$name.pid"
  [ -f "$pidfile" ] || continue
  pid="$(cat "$pidfile")"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    echo "  · stopping $name (pid $pid)"
    kill_tree "$pid"
    finish_off "$pid"
    stopped=1
  else
    echo "  · $name not running (stale pid file)"
  fi
  rm -f "$pidfile"
done

# Fallback: nothing recorded, but something is still on the ports.
for spec in "$WEB_PORT:frontend" "$API_PORT:backend"; do
  port="${spec%%:*}"; label="${spec##*:}"
  pids="$(lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null || true)"
  [ -n "$pids" ] || continue
  echo "  · stopping $label still listening on port $port"
  for pid in $pids; do
    kill_tree "$pid"
    finish_off "$pid"
  done
  stopped=1
done

if [ "$stopped" -eq 1 ]; then
  echo "  · stopped"
else
  echo "  · nothing was running"
fi
