#!/bin/sh
set -eu

PROJECT="${FIREBASE_PROJECT:-demo-fast-and-fit}"
DATA_DIR="/firebase/data/current"
PERSIST="${EMULATOR_PERSIST_DATA:-true}"

if [ "$PERSIST" = "true" ]; then
  mkdir -p /firebase/data
  if [ -f "$DATA_DIR/firebase-export-metadata.json" ]; then
    exec firebase emulators:start \
      --project "$PROJECT" \
      --only auth,firestore,storage \
      --import="$DATA_DIR" \
      --export-on-exit="$DATA_DIR"
  else
    exec firebase emulators:start \
      --project "$PROJECT" \
      --only auth,firestore,storage \
      --export-on-exit="$DATA_DIR"
  fi
else
  exec firebase emulators:start \
    --project "$PROJECT" \
    --only auth,firestore,storage
fi
