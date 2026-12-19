# Read-only local clone pipeline (Deferred — Optional Phase 8 Tooling)

**Status:** Preserved for optional Phase 8 migration rehearsal  
**Gate 0 prerequisite:** No — removed under revised ADR-022  
**Phases 1–7 usage:** Do not execute; local development and integration tests use synthetic, deterministic seed data  
**Writes to production:** Forbidden

This pipeline is retained in `tools/legacy-clone` for optional use during Phase 8 migration rehearsal if the owner later authorizes a sanitized local copy of the legacy Firebase project. Production credentials are **not** required for Gate 0 or greenfield development.

## Safety model

- Source access is read-only.
- Writes go only to the local emulator.
- The load step refuses to run unless `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` point at loopback addresses.
- The extract step refuses to run if emulator host variables are set, so a misconfigured process cannot read the emulator and believe it read production.
- The pipeline never deploys rules, indexes, Auth settings, or Functions.
- Unsanitized payloads stay in memory only.
- Sanitized snapshots, if written, go under `.local/` and are gitignored.
- Production password hashes are discarded.

## What is preserved (when executed in Phase 8)

- Document IDs
- Collection and subcollection paths
- Missing parent documents that only exist to hold subcollections
- Native types: timestamp, geo point, bytes, document reference, array, map, null, number, boolean, string
- Auth UIDs
- Provider subject identifiers
- ID-based relationships

## What is sanitized locally

Default sensitive field names include email, phone, mobile, display name, first name, last name, address, photo URL, and free-text notes. Sanitization is deterministic for a given local secret so the same source email becomes the same local email in Auth and Firestore.

Money amounts, statuses, timestamps, and document IDs are not sanitized.

The sanitization catalog will be tightened during Phase 8 if cloning is authorized, once legacy field names are inventoried against the migration mapping.

## Auth handling

- UIDs are preserved.
- Emails and phone numbers are sanitized.
- Provider emails are sanitized.
- Password hashes are not imported.
- Every cloned password user receives `LOCAL_EMULATOR_PASSWORD`.
- Disabled status is preserved.

## Commands (Phase 8 only, owner-controlled)

Do not execute during Gate 0 or Phases 1–7. If authorized in Phase 8 after emulator start:

```bash
pnpm --dir tools/legacy-clone install
pnpm --dir tools/legacy-clone inventory
pnpm --dir tools/legacy-clone extract
pnpm --dir tools/legacy-clone load
pnpm --dir tools/legacy-clone verify
```

`inventory` prints collection paths and counts only.  
`extract` reads production, sanitizes in memory, and writes a typed snapshot under `.local/clone/`.  
`load` writes that snapshot into the emulator.  
`verify` compares snapshot counts, IDs, and configured financial field sums with the emulator.

## Required local configuration (Phase 8 only, if authorized)

- Production project ID
- Read-only credential path or Application Default Credentials
- Confirmation of Firestore database ID if it is not `(default)`
- Whether Cloud Storage objects must be cloned in the same pass

Placeholders live in `.env.example`. Real credentials must not be committed.

## Storage

The emulator includes Cloud Storage because receipts and private files are in scope for later phases. Object cloning is optional and deferred to Phase 8 if needed. Object names and metadata relationships would be preserved while personal data payloads are replaced with local placeholders unless the owner approves otherwise.

## Relationship to Phase 8

This pipeline creates a sanitized local working copy if authorized for rehearsal. Production migration remains a separate, owner-approved Phase 8 activity mapping legacy data into the independent greenfield tenant-scoped schema, with its own reconciliation and rollback plan.
