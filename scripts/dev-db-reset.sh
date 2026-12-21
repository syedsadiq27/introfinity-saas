#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONTAINER="${DEV_EMULATOR_CONTAINER:-gym-app-firebase-emulator-1}"
PROJECT="${FIREBASE_PROJECT:-demo-fast-and-fit}"

CONFIRM=false
for arg in "$@"; do
  if [ "$arg" = "--confirm-reset-local-dev" ]; then
    CONFIRM=true
  fi
done

if [ "$CONFIRM" != "true" ]; then
  echo "Refusing to reset persistent local development data without explicit confirmation." >&2
  echo "Run: pnpm dev:db:reset -- --confirm-reset-local-dev" >&2
  exit 1
fi

if [ -n "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]; then
  echo "Refusing to run with GOOGLE_APPLICATION_CREDENTIALS set." >&2
  exit 1
fi

TS="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$ROOT/.local/backups/dev-emulator-reset-backup-${TS}"
mkdir -p "$BACKUP_DIR"

echo "1. Creating pre-reset safety backup at $BACKUP_DIR..."
docker exec "$CONTAINER" firebase emulators:export /firebase/data/_manual_reset_backup --project "$PROJECT" --force
cp -R "$ROOT/infrastructure/emulator/data/_manual_reset_backup/." "$BACKUP_DIR/"
rm -rf "$ROOT/infrastructure/emulator/data/_manual_reset_backup"

echo "2. Resetting local emulators and seeding the 3 local development organizations..."
cd "$ROOT"
pnpm --filter @saas/api exec tsx test/seed-local-dev.ts --confirm-reset-local-dev

echo "3. Flushing persistent snapshot to infrastructure/emulator/data/current/..."
docker exec "$CONTAINER" firebase emulators:export /firebase/data/current --project "$PROJECT" --force
echo "Done. Persistent local development environment initialized cleanly."
