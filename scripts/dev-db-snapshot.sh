#!/usr/bin/env bash
set -euo pipefail

CONTAINER="${DEV_EMULATOR_CONTAINER:-gym-app-firebase-emulator-1}"
PROJECT="${FIREBASE_PROJECT:-demo-fast-and-fit}"

docker exec "$CONTAINER" firebase emulators:export /firebase/data/current --project "$PROJECT" --force
echo "Persistent local emulator snapshot saved to infrastructure/emulator/data/current/"
