#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COMPOSE_FILE="$ROOT/infrastructure/emulator/docker-compose.yml"

mkdir -p "$ROOT/infrastructure/emulator/data"

if docker compose version >/dev/null 2>&1; then
  docker compose -f "$COMPOSE_FILE" up --build -d
elif command -v docker-compose >/dev/null 2>&1; then
  docker-compose -f "$COMPOSE_FILE" up --build -d
else
  echo "Docker Compose is required to start the emulator." >&2
  exit 1
fi
