#!/usr/bin/env bash
set -euo pipefail

MODEL="${1:-qwen2.5:7b-instruct}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is not installed. Install Docker Desktop first, or use native Ollama."
  exit 1
fi

if ! docker volume inspect ollama >/dev/null 2>&1; then
  docker volume create ollama >/dev/null
fi

if docker ps --format '{{.Names}}' | grep -q '^ollama$'; then
  echo "ollama container already running"
elif docker ps -a --format '{{.Names}}' | grep -q '^ollama$'; then
  docker start ollama >/dev/null
  echo "started existing ollama container"
else
  docker run -d --name ollama -p 11434:11434 -v ollama:/root/.ollama ollama/ollama >/dev/null
  echo "created and started ollama container"
fi

echo "pulling model: ${MODEL}"
if docker exec ollama ollama list | awk 'NR>1 {print $1}' | grep -Fxq "${MODEL}"; then
  echo "model already present: ${MODEL} (skipping pull)"
else
  docker exec ollama ollama pull "${MODEL}"
fi

echo "ollama ready at http://localhost:11434"
