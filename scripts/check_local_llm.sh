#!/usr/bin/env bash
set -euo pipefail
MODEL="${1:-qwen2.5:7b-instruct}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker-not-installed"
  exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -q '^ollama$'; then
  echo "ollama-not-running"
  exit 1
fi

if docker exec ollama ollama list | awk 'NR>1 {print $1}' | grep -Fxq "$MODEL"; then
  echo "ready:$MODEL"
else
  echo "downloading-or-missing:$MODEL"
  exit 2
fi
