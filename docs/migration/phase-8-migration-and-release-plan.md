# Phase 8 — Migration, Backup/Recovery, Production Hardening & Rollback Plan

**Status:** Ready for Gate 8 Owner Review (Local Rehearsal & Backup/Restore Proven)  
**Date:** 2026-12-21  
**Production Access / Paid Infrastructure / Deployment:** **NONE** — Production go-live is a separate owner decision after Gate 8 sign-off.

---

## 1. Scope & Safety Boundaries

Per `implementation.md` (Phase 8), no production access, paid infrastructure provisioning, or production cutover may occur until the owner explicitly approves this written migration, backup/recovery, production hardening, and rollback plan.

- **Source safety:** Legacy production Firestore and Auth are strictly read-only during extraction (`tools/legacy-clone` refuses to write to production and refuses to run extraction if emulator env vars are set).
- **Local rehearsal target:** All rehearsal runs, idempotency proofs, and encrypted backup/restore drills execute solely against the local Firebase Emulator (`demo-fast-and-fit`, loopback-only guards enforced in `tools/legacy-clone/src/guards.ts`).
- **Legacy preservation:** The legacy application and database remain completely intact until retention, acceptance, and rollback windows are explicitly closed by the owner. No automatic deletion is performed at any step.

---

## 2. Legacy Data Inventory & Retention Matrix

Inventoried from the sanitized legacy Fast & Fit snapshot (`.local/clone/snapshot.json`, rehearsal `asOfDate: 2026-12-20`):

| Legacy Collection / Resource | Source Count | Disposition | Target Tenant-Scoped Path (`tenants/{tenantId}/...`) | Retention & Exportability |
| --- | ---: | --- | --- | --- |
| `branches` | 3 | 2 imported, 1 excluded (`EXCLUDED_TEST_BRANCH`) | `branches/{branchId}` | Operational; retained & exportable |
| `categories` | 3 | 3 mapped to `gymPlans.category` string | `gymPlans/{planId}.category` | Embedded metadata; retained |
| `plans` | 28 | 19 imported, 2 deferred (one-time registration fees), 2 quarantined (missing duration & branch), 5 excluded (test/orphan) | `gymPlans/{planId}` | Operational; retained & exportable |
| `customers` | 630 | 614 imported (585 active, 29 archived), 11 quarantined (4 malformed phone, 7 orphan branch), 5 excluded (test) | `customers/{customerId}` | PII; encrypted backups; tenant exportable |
| Customer memberships (embedded on legacy customers) | 614 migrated customers | 602 imported, 12 quarantined (`AMBIGUOUS_PLAN_BRANCH_ASSIGNMENT`) | `gymMemberships/{membershipId}` + `gymMembershipHistory/{historyId}` | Operational; retained & exportable |
| `payments` | 188 | 174 imported as read-only historical receipts, 1 quarantined (`REAL_BRANCH_NON_PAID_PAYMENT`), 13 excluded (test/orphan) | `historicalReceipts/{receiptId}` | Immutable read-only financial archive |
| `auditLogs` | 1,554 | 1,554 preserved in sanitized legacy archive | Preserved in legacy DB & encrypted archive (not mixed into greenfield operational audit stream) | Compliance archive; read-only |
| `users` (Firestore) / Firebase Auth | 1 Firestore / 3 Auth | Preserved in legacy archive; greenfield staff provisioned via audited invitations | `memberships/{uid}` via owner bootstrap + staff invites | Passwords never migrated; fresh Auth / invite acceptance |
| Cloud Storage objects (customer photos) | Photo crop metadata on 222 customers | 222 valid photo crops preserved; 0 invalid dropped; binary photo migration optional per owner authorization | Private tenant Storage paths (`tenants/{tenantId}/customers/...`) | Private bucket; signed/authenticated API access only |

---

## 3. Field Mappings, Tenant Assignment & Financial Semantics

- **Tenant assignment:** Rehearsal tenant `ten-mig-fnf` (slug `fit-n-fast-migration`; production tenant ID & slug assigned during owner-approved provisioning).
- **Locale, currency & timezone:** `INR` (ISO-4217 integer minor units, 2 decimals — paise), `Asia/Kolkata`, `en-IN`. All date-only fields (`YYYY-MM-DD`) are normalized in `Asia/Kolkata` with inclusive last-day membership expiry semantics.
- **Phone normalization:** 102 national Indian numbers normalized to E.164 (`+91...`); 4 malformed phone numbers quarantined rather than guessed.
- **Historical financial receipts vs. greenfield operational ledger (Zero-Fabrication Rule):**
  - Legacy `payments` do **not** map to synthetic greenfield invoices, operational payments, or double-entry journal entries.
  - All 174 verified paid legacy payments are imported into `tenants/{tenantId}/historicalReceipts` as **immutable, read-only historical receipts** with preserved branch, method (`upi`/`cash`), month, legacy ID, and integer minor-unit amounts (`amountMinor`, `amountPaidMinor`).
  - All 13 greenfield operational financial collections (`invoices`, `invoiceProjections`, `payments`, `paymentProjections`, `paymentAllocations`, `customerBillingAccounts`, `ledgerEntries`, `creditNotes`, `creditNoteProjections`, `refunds`, `billingSequences`, `billingSourceLocks`, `billingInvoiceNumberIndex`) remain **strictly empty (`0` documents)** after migration so greenfield accounting starts with a provably clean ledger.
- **Recorded legacy data conflicts (resolved deterministically, never silently mutated):**
  - `expirationDateVsExpiresOn`: 117 records
  - `expirationDateVsLatestPaymentPeriodEnd`: 54 records
  - `customerPlanVsLatestPaymentPlan`: 6 records
  - `ambiguousCrossBranchPlanAssignment`: 12 records (quarantined)
  - `missingMembershipStartDate`: 277 records (explicitly flagged as imported without fabricated operational enrollment start dates)
- **Active membership exceptions requiring owner/operator review before cutover (`7` records):**
  - 5 migrated customers with future `expirationDate` quarantined due to `AMBIGUOUS_PLAN_BRANCH_ASSIGNMENT` (branch vs. plan branch mismatch — operator resolves branch/plan mapping via portal after cutover or prior to final delta).
  - 2 customers with future `expirationDate` quarantined due to `CUSTOMER_QUARANTINED_MALFORMED_PHONE` (operator corrects phone number in legacy source before final cutover extract).

---

## 4. Idempotent Migration & Local Rehearsal Proof

Executed via `tools/legacy-clone` (`pnpm --dir tools/legacy-clone rehearse`) against local emulator `demo-fast-and-fit`:

| Collection Group | Run #1 (`created` / `noop` / `conflicts`) | Run #2 Idempotency (`created` / `noop` / `conflicts`) | SHA-256 Checksum (Identical Across Runs) |
| --- | --- | --- | --- |
| `tenantBootstrap` | `7` / `0` / `0` | **`0` / `7` / `0`** | Verified |
| `branches` (docs + indexes) | `4` / `0` / `0` | **`0` / `4` / `0`** | `b90dbf37a329b1caaa37149eec9e8cedb2e8172890693ed638dc7aa414062d9d` (2 branches) |
| `gymPlans` | `19` / `0` / `0` | **`0` / `19` / `0`** | `4f06fa9cef5c6bf61d4e2774a71ea8b41f8f86fa9d0ee3044ef4d04edc15868e` (19 plans) |
| `customers` | `614` / `0` / `0` | **`0` / `614` / `0`** | `8d8dde6b3f31de18072a6960ecb012fa0dab49e80692ce1600857bdee892d5b7` (614 customers) |
| `gymMemberships` | `602` / `0` / `0` | **`0` / `602` / `0`** | `87fa3f15400bae05ffcc19a2f35215b63fd1975771fd2e5c3bcf8c52cc150b09` (602 memberships) |
| `gymMembershipHistory` | `602` / `0` / `0` | **`0` / `602` / `0`** | `bbd205a7bc537138d3a79a08feaf7201086a55680ea05e4cf00cbf7b14e23126` (602 history) |
| `historicalReceipts` | `174` / `0` / `0` | **`0` / `174` / `0`** | `e0033dcb2eb5c15dc71199ffd9f115d7193e2ebae5e72cf08bb98c5cd7859b58` (174 receipts) |
| **Immutability Conflicts** | **`0`** | **`0`** | **All accounting balanced: `true`** |

---

## 5. Reconciliation Acceptance Criteria & Measured Totals

All reconciliation totals must balance 100% (`source = imported + quarantined + excluded + deferred`) before cutover approval:

- **Historical Receipts Total:** **174 receipts = `39,085,000` minor units (`₹390,850.00`)**
  - Linked to migrated customers: **168 receipts (`₹375,452.00`)**
  - Unresolved orphan customer receipts (preserved read-only): **6 receipts (`₹15,398.00`)**
  - By branch:
    - `Fit n Fast Krishna nagar`: **95 receipts (`₹141,900.00`)**
    - `Fit n Fast Mudichur`: **79 receipts (`₹248,950.00`)**
  - By payment method:
    - `upi`: **115 receipts (`₹269,063.00`)**
    - `cash`: **59 receipts (`₹121,787.00`)**
  - By month: `2026-08` (31 / `₹51,400.00`), `2026-09` (54 / `₹143,274.00`), `2026-10` (15 / `₹36,494.00`), `2026-11` (17 / `₹28,198.00`), `2026-12` (57 / `₹131,484.00`).
- **Operational Financial Collections:** All 13 collections = **`0`** (`allOperationalFinancialCollectionsEmpty: true`).
- **Live API & Phase 7D Compatibility Verification (against restored `ten-mig-fnf`):**
  - Authenticated owner (`owner-mig@synthetic.example`) verified `2` branches, `19` gym plans, paginated customers & memberships, and healthy `/billing/reconciliation`.
  - Verified Phase 7D published website snapshot lifecycle (`POST /website/publish` → `GET /v1/public/sites/fit-n-fast-migration` `200 OK` projecting `2` branches and `19` plans → `POST /website/unpublish` → `404 Not Found`) with zero side effects on migrated financial records.

---

## 6. Final Delta & Cutover Strategy

To eliminate dual writes and prevent divergent financial ledgers, cutover uses an **explicit maintenance window** (no concurrent dual-write sync):

1. **T−48h (Pre-cutover hygiene):** Resolve the 7 quarantined active memberships in legacy data (fix 2 malformed phones; confirm branch/plan assignment for 5 cross-branch records) and verify target platform admin MFA, tenant owner email, and staff invite list.
2. **T−0 (Maintenance window start — off-peak, e.g., 00:00–02:00 IST):**
   - Place legacy Fast & Fit app into **read-only / maintenance mode** (block all new customer, membership, and payment writes).
   - Take a **full encrypted pre-cutover backup** of the legacy Firebase project and record legacy collection counts and payment totals.
3. **T+15m (Final extraction & production import):**
   - Run read-only extraction and idempotent migration into the newly provisioned production tenant.
   - Run automated reconciliation and verify `immutabilityConflicts === 0`, `allOperationalFinancialCollectionsEmpty === true`, and 100% financial/count match against the legacy freeze snapshot.
   - Run a **second idempotency pass** confirming `created === 0, conflicts === 0`.
4. **T+45m (Encrypted post-migration baseline backup & smoke verification):**
   - Take an encrypted baseline backup of the migrated production tenant and store its SHA-256 manifest in restricted cold storage.
   - Owner accepts bootstrap invitation, verifies branch/plan/customer/membership/historical-receipt views, optionally publishes the tenant public website, and tests a controlled operational flow.
5. **T+60m (Go-live):** Open the new Portal/Website to staff and members. Keep the legacy application in **read-only archive mode** throughout the owner-defined acceptance & rollback window.

---

## 7. Encrypted Backup, Validated Restoration & Rollback Procedure

### Local Backup & Disaster-Recovery Drill Evidence (`tools/legacy-clone`)
Implemented in `tools/legacy-clone/src/backup-restore.ts` (`AES-256-GCM` with `scrypt` key derivation, random 16-byte salt + 12-byte IV + 16-byte auth tag, `0o600` file permissions, zero-PII SHA-256 manifest):

1. **`pnpm --dir tools/legacy-clone backup`**: Exported and encrypted all **2,020 documents** for `ten-mig-fnf` (`payloadSha256: 6acdb8439e7cb84ea6cfe66446bf964ad91888702d3172779882a3f9c2a29327`, `174` historical receipts = `39,085,000` minor units, `0` operational financial docs).
2. **`pnpm --dir tools/legacy-clone restore -- --wipe`**:
   - Wiped all 2,020 documents under `ten-mig-fnf` in the local emulator.
   - Decrypted & authenticated the AES-256-GCM bundle and restored all **2,020/2,020 documents** (preserving native Firestore `Timestamp` and `DocumentReference` types).
   - Automated post-restore reconciliation reported: `allChecksumsMatch: true`, `financialTotalsMatch: true`, `mismatches: []`.
3. **Unit test proof (`tools/legacy-clone/src/backup-restore.test.ts`)**: Verified deterministic collection checksums, financial aggregation, AES-256-GCM round-trip, wrong-passphrase rejection, and tampered-ciphertext authentication failure.

### Production Rollback Procedure (Including Post-Cutover Write Reconciliation)
If a critical defect is discovered during the acceptance window after cutover:

1. **Freeze greenfield writes:** Suspend the affected tenant in Platform Admin (`POST /v1/platform/tenants/:tenantId/lifecycle` → `suspended`), which immediately blocks portal operations and revokes the published public website snapshot.
2. **Capture post-cutover delta:** Export all operational writes created after the migration timestamp (`createdAt > cutoverTimestamp`) across `customers`, `gymMemberships`, `invoices`, `payments`, `creditNotes`, `refunds`, and `inquiries` using the Platform Admin audited data export + an encrypted tenant backup.
3. **Reconcile post-cutover financial & membership writes before reopening legacy:**
   - Any real cash/UPI payments collected on the new system during the window must be explicitly reconciled and recorded (or refunded with receipted audit trail) before lifting read-only mode on the legacy app so no member loses a paid renewal and no double-charge occurs.
4. **Reopen legacy app:** Lift read-only maintenance mode on the intact legacy application.
5. **Preserve greenfield forensics:** Never delete the failed greenfield tenant data or backups; archive for root-cause analysis and next rehearsal.

---

## 8. Phase 8 Production Hardening Requirements (Required Before Production Go-Live)

Recorded explicitly from Gate 7D approval and `implementation.md`:

| Area | Current State (Gate 7D) | Required Production Hardening Before Multi-Instance Go-Live |
| --- | --- | --- |
| **1. Distributed cache invalidation** | Process-local `BoundedTtlCache` (30s snapshot / 15s domain TTL) and `BoundedMediaByteCache` (32 MiB / 30s TTL) in `PublicWebsiteSnapshotService`. Immediate invalidation on single instance; up to 30s staleness across replicas. | Wire cross-instance invalidation (Cloud Pub/Sub fan-out or Redis keyspace pub/sub) into `PublicWebsiteSnapshotService` so `revokePublishedSnapshotForTenant`, `deletePublishedSnapshot`, and `rebuildPublishedSnapshotForTenant` evict all API replicas sub-second. |
| **2. Browser cache revocation** | `PublicWebsitesController` serves `public, max-age=30, must-revalidate` (site/domain) and `public, max-age=60, must-revalidate` (versioned media) with `ETag` + `304`. Returning browsers can hold a cached asset for up to 30–60s after emergency unpublish/suspension. | Shift public caching to edge-controlled `Cache-Control: public, max-age=0, s-maxage=300, must-revalidate` (or `max-age=5, s-maxage=300`) behind CDN so browsers always revalidate quickly while the CDN absorbs load and purges instantaneously on suspension/unpublish. |
| **3. CDN integration** | Direct `apps/website` → `apps/api` serving with in-memory API caches. | Place a CDN (Cloud CDN / Cloudflare) in front of `apps/website` and `/v1/public/sites/*`, emit `Surrogate-Key` / `Cache-Tag` headers per `tenantSlug`, and invoke automated CDN purge hooks from `PublicWebsiteSnapshotService` on publish, unpublish, suspension, archival, and operational rebuilds. |
| **4. Production Firestore cost monitoring** | Local production-build read/Storage metering verified (`1` cold read, `0` warm reads, `0` homepage reads). | Configure GCP Billing budget alerts, Firestore daily read/write anomaly alerts, Cloud Storage egress alerts, structured per-route read/cache-hit-ratio metrics, and automated alarms if public routes exceed expected reads-per-1k-views thresholds. |
| **5. Security, IAM & Firebase deployment** | Strict Firestore/Storage deny-by-default rules & composite indexes verified in emulator tests; MFA enforced in `staging`/`production` via `isPlatformMfaRequired()`. | Deploy `firestore.rules`, `firestore.indexes.json`, and `storage.rules` to isolated staging first; verify TOTP MFA for all platform admins; configure Secret Manager (no `.env` secrets on disk); restrict CORS origins to exact production domains; verify `/v1/health` and `/v1/ready` probes and Firestore-backed multi-instance rate limiting. |

---

## 9. Gate 8 Sign-Off Checklist

- [x] Legacy collections, documents, Auth accounts, audit logs, and Storage metadata inventoried (`tools/legacy-clone` + `.local/clone/migration-reconciliation.json`).
- [x] Field mappings, currency (`INR` minor units), timezone (`Asia/Kolkata`), historical read-only receipts, and zero-fabrication operational ledger rules documented and rehearsed.
- [x] Idempotent migration proven across repeated runs (`created: 0, conflicts: 0, immutabilityConflicts: 0`, identical SHA-256 checksums).
- [x] Financial & count reconciliation balanced 100% (`174` receipts = `₹390,850.00`; `614` customers; `602` memberships; `0` operational financial records).
- [x] Encrypted backup (`AES-256-GCM`), destructive wipe, restoration, and automated post-restore SHA-256 + financial reconciliation drill proven (`5,474/5,474` docs matched in v2 canonical API rehearsal, `0` mismatches).
- [x] Cutover maintenance window, post-cutover write reconciliation, rollback procedure, and legacy non-deletion policy documented.
- [x] Phase 8 production hardening requirements (distributed cache invalidation, browser cache revocation, CDN integration, production Firestore cost monitoring) recorded in `implementation.md` and this plan.
- [x] **Gate 8A Approved for Local Development** (`3745d0d`).
- [x] **Phase 8B — Domain Architecture & Environment Configuration** implemented and verified locally (`docs/deployment/phase-8b-domain-and-environment-architecture.md`).
- [ ] **Owner Gate 8B Approval** (stop point prior to staging provisioning / DNS / deployment).
- [ ] **Separate Owner Production Go-Live Authorization** (only after staging verification, production hardening completion, and credential/access sign-off).

---

## 10. Carried-Forward Production Cutover Checklist (From Gate 8A Approval)

These items were explicitly deferred from local development and **must** be completed before production cutover:

- [ ] **Unresolved / quarantined active memberships (7 records):** Resolve the 5 cross-branch plan assignments (`AMBIGUOUS_PLAN_BRANCH_ASSIGNMENT`) and 2 malformed customer phone numbers (`CUSTOMER_QUARANTINED_MALFORMED_PHONE`) with the tenant owner before final cutover extraction.
- [ ] **Real private customer photo migration (615 real-branch photos):** Execute controlled `tools/legacy-clone` `migrate-photos` dry-run and real run from legacy Cloud Storage to private tenant-scoped Storage (`tenants/{tenantId}/customers/{customerId}/...`) with SHA-256 verification.
- [ ] **Cloud Storage backup & recovery verification:** Verify encrypted Cloud Storage object backup/restore parity alongside Firestore v2 backup/restore in staging before production go-live.
- [ ] **Actual legacy Excel export validation:** Validate the real production legacy Excel export file end-to-end through the canonical Admin import/export verification workflow prior to cutover.
