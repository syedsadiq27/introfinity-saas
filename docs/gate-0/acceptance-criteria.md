# Acceptance criteria

**Gate 0:** Open  
**Date:** 2026-12-19

These criteria define how future phases will be judged. They are not evidence that the criteria have already been met. Production access and local production cloning are **not** Gate 0 prerequisites.

## 1. Optional local clone completeness (Phase 8 — only if cloning is used)

`tools/legacy-clone` is preserved as optional Phase 8 migration rehearsal tooling. It is **not** executed during Gate 0 or Phases 1–7. If the owner later authorizes a sanitized local clone during Phase 8, it is complete only when all of the following are true:

- The pipeline authenticated to the source with owner-provided read-only credentials.
- The pipeline refused to start if the write target was not the local emulator.
- Every source root collection discovered during inventory is present in the emulator or listed as an approved exclusion.
- Document IDs match the source for every cloned document.
- Subcollections are present under the same parent IDs, including subcollections whose parent document is missing.
- Native types round-trip: timestamps, geo points, bytes, document references, arrays, maps, nulls, numbers, booleans, and strings.
- Document reference paths still resolve to the same IDs after clone.
- Auth UIDs match the source user list.
- Auth provider subject IDs are preserved where the source returns them.
- Sanitization replaced configured sensitive fields with deterministic local substitutes.
- Relationship keys that are IDs remain unchanged.
- Relationship keys that are emails or phone numbers remain consistent with sanitized Auth values.
- Production password hashes are absent from the emulator and from retained local snapshots.
- Unsanitized production payloads are absent from Git, logs, and retained fixtures.
- Source document counts, subcollection counts, and Auth user counts match the sanitized emulator counts, excluding approved omissions.
- A second clone into a cleared emulator produces the same IDs, counts, and sanitized values.

Local clone completeness does not equal production migration completeness.

## 2. Production migration completeness (Phase 8)

Phase 8 migration is complete only when all of the following are true:

- A written migration and rollback plan is owner-approved.
- Legacy collections, files, Auth users, and integration dependencies are inventoried.
- Field mappings into the independent greenfield tenant-scoped schema, tenant assignment, timezone, currency, identifiers, receipt links, and credential handling are approved.
- Synthetic rehearsal succeeded before any isolated production copy was used.
- Migrated records preserve approved identifiers or an approved mapping table.
- Historical membership snapshots, ledger entries, voids, refunds, and partial payments are present.
- Customer, membership, payment, receipt, Auth, and access-assignment counts reconcile to the approved mapping.
- Known legacy defects are listed separately from intended behavior and are not silently rewritten.
- The legacy application and data remain intact.

## 3. Financial reconciliation (Phase 6D–6E behavioral parity; Phase 8 migration)

Financial reconciliation passes only when all of the following are true:

- Currency is explicit on every money-bearing record.
- Amount representation, rounding, and conversion match the approved business rules (verified against legacy behavioral reference).
- Ledger totals match expected totals for posted payments, partial payments, voids, and refunds (synthetic golden suites in Phase 6D–6E; source-to-target reconciliation in Phase 8).
- Membership projections match the ledger and stored snapshots for the same point in time.
- Renewal, expiry, and timezone boundary cases match the approved expected scenarios.
- Duplicate retries and concurrent writes do not change reconciled totals.
- Reports match reconciled ledger totals for the same timezone window.
- Any divergence from legacy behavior is recorded as either a documented legacy defect or an approved behavior change. Unresolved divergence blocks the next money-affecting increment.

## 4. Tenant isolation (Gates 4, 5, and Phase 6+ using synthetic deterministic seeds)

Tenant isolation passes only when all of the following are true:

- A verified identity in tenant A cannot list, read, create, update, delete, or link tenant B resources.
- Changing a path ID, query filter, body field, or invitation token cannot cross tenants.
- A client-supplied tenant ID selects a proposed context and never grants access.
- Suspended or archived tenants deny ordinary operations.
- Disabled memberships deny access on the next request.
- Staff cannot operate on an unassigned branch once branch scope exists (Phase 6A).
- Customers can access only verified own records (Phase 6B).
- A staff-plus-customer identity does not gain extra customer or staff rights from the other relationship.
- Direct client access to business documents and private files is denied.
- Discovery listing returns only the caller's tenants.
- Error responses do not reveal whether a foreign tenant resource exists.

All foundation and product isolation suites run against synthetic, deterministic multi-tenant seed data in the Dockerized emulator.

## 5. Rollback (Phase 8 cutover; local reset in Phases 1–7)

Rollback is acceptable only when all of the following are true:

- The legacy application remains deployable and its data remains readable throughout the greenfield build.
- Local emulator state can be cleared and re-seeded deterministically without affecting production.
- Staging restore from backup is proven before production cutover.
- The cutover plan states how writes after cutover are reconciled if rollback occurs.
- Rollback does not require rewriting Git history or deleting production records.
- Credential rotation and access revocation steps are documented for a failed cutover.
- Owner authorization is required for production cutover and for rollback.

## 6. Gate 0 acceptance

Gate 0 can close only when the owner explicitly approves:

- The ADR register (ADR-001 through ADR-022, including revised ADR-022)
- Independent greenfield Firestore schema and query matrix
- API conventions and foundation boundaries
- Capability map
- These phase-scoped acceptance criteria
- Remaining Gate 0 open decisions or explicit deferrals

Production credentials, production database access, and production clone completeness are **not** required to close Gate 0.
