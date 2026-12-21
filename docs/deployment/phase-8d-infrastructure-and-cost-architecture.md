# Phase 8D — Infrastructure, Deployment, Performance & Cost Architecture

**Status:** Final Phase 8D database optimization pass & immutable digest promotion complete — local implementation, Firestore-native aggregations, financial reporting pushdown, indexed trigram customer search, exact batch membership pagination, 5,000-customer scale benchmarks, parity tests, and `@sha256:` image promotion ready for final Gate 8D review.  
**Cloud Execution Policy:** Local preparation only. **Zero** cloud provisioning, paid subscriptions, DNS edits, external email dispatches, production data access, or deployments have been executed.

---

## 1. Hosting Architecture Evaluation & Accepted Decision

### 1.1 Candidate Topologies Evaluated

| Component | Option A (Hybrid: App Hosting + Cloud Run) | Option B (All-Cloud-Run Mumbai — **Accepted**) |
| --- | --- | --- |
| `apps/admin` | Firebase App Hosting (`asia-southeast1` Singapore) | **Google Cloud Run (`asia-south1` Mumbai)** |
| `apps/portal` | Firebase App Hosting (`asia-southeast1` Singapore) | **Google Cloud Run (`asia-south1` Mumbai)** |
| `apps/website` | Google Cloud Run (`asia-south1` Mumbai) | **Google Cloud Run (`asia-south1` Mumbai)** |
| `apps/api` | Google Cloud Run (`asia-south1` Mumbai) | **Google Cloud Run (`asia-south1` Mumbai)** |
| Database | Cloud Firestore (`asia-south1` Mumbai) | Cloud Firestore (`asia-south1` Mumbai) |
| Authentication | Firebase Auth / Identity Platform (TOTP MFA) | Firebase Auth / Identity Platform (TOTP MFA) |
| Media & Backup Storage | Independent Google Cloud Storage (`asia-south1`) | **Independent Google Cloud Storage (`asia-south1`)** via `@google-cloud/storage` |
| DNS, CDN, Wildcard TLS, Origin Protection | Cloudflare (DNS + Workers Edge Router) | Cloudflare (DNS + Workers Edge Router) |
| Transactional Email | Resend (HTTPS API) | Resend (HTTPS API) |

### 1.2 Verified Compatibility Findings (Corrected Regional Availability)

1. **Firebase App Hosting regional availability (verified against Firebase documentation, Dec 2026):**
   - Firebase App Hosting supports **6 regions**: `us-central1` (Iowa), `us-east4` (N. Virginia), `us-east5` (Columbus), `asia-east1` (Taiwan), **`asia-southeast1` (Singapore)**, and `europe-west4` (Netherlands).
   - **`asia-south1` (Mumbai) is NOT supported by Firebase App Hosting**, whereas **`asia-southeast1` (Singapore) IS supported**.
   - Hosting `admin` and `portal` on Firebase App Hosting in Singapore while running `api`, `website`, Firestore, and GCS in Mumbai (`asia-south1`) introduces cross-region hops, split deployment tooling, and a second IAM/origin-protection plane.
2. **Next.js 16.5.3 + pnpm monorepo + immutable container promotion:**
   - All three Next.js apps run `next@16.5.3` (Turbopack) inside a `pnpm@9.15.0` workspace importing `@saas/ui` and `@saas/api-client`.
   - With `output: 'standalone'` and runtime environment injection, all four applications build into **environment-agnostic immutable Docker images** promoted directly from `staging` to `production` without rebuilds.
3. **Unified Operations & Lean Cost Posture:**
   - Running all four apps on **Google Cloud Run (`asia-south1` Mumbai)** unifies IAM, Secret Manager, origin protection, structured logging, scale-to-zero (`minInstances=0`), and instant revision rollbacks.
   - Deferred services: Redis, Kubernetes (GKE), dedicated Google Cloud Load Balancers (~$18+/mo fixed), Cloud Armor, and VPC Connectors remain deferred.
   - Optional `apps/admin/apphosting.yaml` and `apps/portal/apphosting.yaml` reference configs remain in the repository for future optionality.

---

## 2. Independent Google Cloud Storage Architecture (Decoupled from Firebase)

Application storage is completely decoupled from `firebase-admin/storage` while preserving **Firebase Auth** and **Cloud Firestore**:

- **Provider-Independent Interface (`apps/api/src/infrastructure/storage/object-storage.port.ts`):**
  - Defines `OBJECT_STORAGE_PORT` and `ObjectStoragePort` (`putObject`, `getObject`, `headObject`, `deleteObject`, `listObjectKeys`) with strict relative object-key validation (`assertRelativeObjectKey`, `assertTenantScopedRelativeObjectKey`) rejecting leading `/`, `gs://`, URL schemes, `..`, `//`, and cross-tenant prefixes.
  - Architectural invariant enforced permanently in `apps/api/test/architecture-and-security.test.ts`: **zero files under `apps/api/src` may import `firebase-admin/storage`**.
- **Native GCS Adapter (`apps/api/src/infrastructure/storage/gcs-object-storage.adapter.ts`):**
  - Uses `@google-cloud/storage` directly (`apps/api/package.json`).
  - Uses ADC (Cloud Run Workload Identity) in `staging`/`production`, and seamlessly routes to the local storage emulator (`apiEndpoint: http://<STORAGE_EMULATOR_HOST>`) in `local`/`test`.
- **Separate Media & Restricted Backup Buckets per Environment (`apps/api/src/config/env.ts`):**
  - `STORAGE_MEDIA_BUCKET`: Private application media bucket (e.g., `introfinity-staging-media`, `introfinity-prod-media`) storing strictly relative tenant-scoped keys (`tenants/<tenantId>/...`).
  - `STORAGE_BACKUP_BUCKET`: Restricted backup/archive bucket (e.g., `introfinity-staging-backups`, `introfinity-prod-backups`).
  - Startup validation rejects invalid GCS bucket names and **fails closed if `STORAGE_MEDIA_BUCKET === STORAGE_BACKUP_BUCKET`**.
  - **Bucket Security & Least-Privilege IAM:** Both buckets enforce **Uniform Bucket-Level Access** and **Public Access Prevention (`enforced`)** (no Firebase Storage client rules needed in production). `saas-api-runtime` receives `roles/storage.objectAdmin` **strictly scoped to `STORAGE_MEDIA_BUCKET`** with **zero access to `STORAGE_BACKUP_BUCKET`**. Backup/restore automation uses a separate restricted backup service account.
- **Verified Media Backup & Restoration (`apps/api/src/infrastructure/storage/media-backup.service.ts`):**
  - `TenantMediaBackupService` enumerates all Firestore media references (`customers.photoAssetPath`, `branches.logoAssetPath`, `websiteConfig/default`, `websiteConfig/published`, `publicWebsiteSnapshots/<slug>`), copies each referenced object from `mediaBucket` → `backupBucket` with a SHA-256 checksummed manifest, and supports wipe + restore with full verification of **SHA-256 object checksums AND Firestore database reference integrity**.
  - Verified locally against the Storage Emulator using local PNG fixtures in `apps/api/test/storage-and-media-backup.integration.test.ts`.

---

## 3. Finalized Domain, CDN Isolation, Origin Protection & Immutable Docker Verification

### 3.1 Production Hostname Topology

| Domain | Classification | Upstream Origin | Caching & Security |
| --- | --- | --- | --- |
| `introfinity.com` / `www.introfinity.com` | `parent_reserved` | Corporate website (never routed to SaaS) | Blocked (`404`) by Worker if misrouted; rejected by CORS & custom domains |
| `saas.introfinity.com` | `marketing` | Cloud Run `saas-website` | Original-host keyed public cache (`s-maxage=60, swr=300`, `Vary: Host`) |
| `admin.introfinity.com` | `platform_reserved` | Cloud Run `saas-admin` | Never cached (`Cache-Control: private, no-store`, `cacheTtl: 0`) |
| `portal.introfinity.com` | `platform_reserved` | Cloud Run `saas-portal` | Never cached (`Cache-Control: private, no-store`, `cacheTtl: 0`) |
| `api.introfinity.com` | `platform_reserved` | Cloud Run `saas-api` | Authenticated routes `private, no-store`; `/v1/public/sites/*` public cached |
| `{tenantSlug}.introfinity.com` | `tenant_subdomain` | Cloud Run `saas-website` | Single-level wildcard `*.introfinity.com` covered by Cloudflare Free Universal SSL ($0/mo); original-host isolated cache |
| Verified custom domains | `custom_domain` | Cloud Run `saas-website` | `_saas-verify.<domain>` TXT proof + Cloudflare for SaaS (100 free custom hostnames); original-host isolated cache |

### 3.2 Shared Cloud Run Origin Cache Isolation (`infrastructure/cloudflare/edge-router/src/worker.ts`)

- **Shared-origin poisoning prevented on all Cloudflare plans (Free, Pro, Business, Enterprise):**
  - Because `tenant-a.introfinity.com`, `tenant-b.introfinity.com`, `www.customgym.in`, and `saas.introfinity.com` all forward to the same Cloud Run `saas-website-*.run.app` hostname, **every upstream `fetch(upstreamUrl)` explicitly sets `cf: { cacheEverything: false, cacheTtl: 0 }`** so Cloudflare's shared-origin subrequest cache can never store or mix responses under `*.run.app`.
  - When Worker edge caching is enabled (`ENABLE_WORKER_EDGE_CACHE=true`), `caches.default` is keyed strictly by `buildEdgeCacheKey()` = canonical `https://${originalHost}${pathname}${search}` (only for `cacheablePublic === true` `GET`/`HEAD` requests returning `200` with `public` + `max-age`/`s-maxage`), and verifies `cached.headers.get('x-edge-cache-host') === originalHost` on every read.
  - Non-public surfaces (`admin`, `portal`, authenticated `api`) always return `cacheKey = null` and `Cache-Control: private, no-store`.
  - *Global instant purge note:* On Cloudflare Free/Pro, Worker `caches.default` is per-POP (bounded by `s-maxage=60s` so suspension/unpublish/updates converge within ≤60s). If instant global `POST /zones/{zone_id}/purge_cache` is desired on Free/Pro without Workers `caches.default`, Cloudflare Origin Rules + Transform Rules can preserve the zone's native original-hostname CDN cache key directly.

### 3.3 Suspension, Unpublish, Image Replacement & Multi-Replica Behavior

Verified via dual-replica integration test (`apps/api/test/security-hardening.integration.test.ts` — `replicaA` & `replicaB` sharing Firestore):

| Event | Mutating Replica (`replicaA`) | Sibling Replica (`replicaB`) | CDN / Browser Cache |
| --- | --- | --- | --- |
| **Image replacement + publish** | Immediately rotates versioned URL `?v=<v2>` and snapshot `ETag`; purges CDN URLs | Converges within bounded `30s` snapshot TTL | New `?v=<v2>` serves `immutable, s-maxage=86400`; stale `?v=<v1>` downgrades to `must-revalidate`; HTML uses `max-age=0` |
| **Website unpublish** | Immediately deletes `publicWebsiteSnapshots/<slug>` and returns `404`; triggers CDN purge | Converges within bounded `30s` snapshot TTL | `404` responses are never cached (`isResponseEligibleForHostCache` rejects `status !== 200`) |
| **Tenant suspension** | Immediately deletes snapshot (`404` public site & media) and triggers CDN purge | **Immediately returns `403` (`private, no-store`) on authenticated portal/API routes** (100% live `TenantContextGuard`); public site converges within `30s` | Authenticated payloads never cached (`private, no-store`) |

### 3.4 Origin Protection Across ALL FOUR Applications

- **`apps/api`:** `OriginProtectionMiddleware` (`X-Edge-Origin-Secret` via `crypto.timingSafeEqual`; `/v1/health` exempt).
- **`apps/website`, `apps/portal`, `apps/admin`:** Each app implements `src/proxy.ts` using `@saas/ui/origin-protection` (`evaluateNextOriginProtection`, edge-safe constant-time comparison) rejecting direct `*.run.app` requests without `X-Edge-Origin-Secret` with `403 Forbidden` (`private, no-store`), while exempting `/api/health` (`src/app/api/health/route.ts`) for Cloud Run probes.
- `.github/workflows/deploy.yml` binds `EDGE_ORIGIN_VERIFY_SECRET` from Secret Manager to **all 4 Cloud Run services** and runs post-deploy smoke checks confirming **both** `200 ok` on health routes and `403` on direct unauthenticated origin requests across all 4 apps.

### 3.5 Immutable Docker Images & `@sha256:` Staging → Production Promotion

- Removed **all** build-time `ARG NEXT_PUBLIC_*` / `ENV NEXT_PUBLIC_*` baking from `infrastructure/docker/{website,portal,admin}.Dockerfile` and removed build-time `headers()` baking from all 3 `next.config.ts`.
- All 3 Next.js root layouts (`layout.tsx`, `export const dynamic = 'force-dynamic'`) inject public runtime configuration at request time via XSS-escaped `<script id="__saas-runtime-config__" type="application/json">` (`@saas/ui/runtime-config`), and `proxy.ts` emits dynamic runtime CSP/HSTS headers (`@saas/ui/security-headers`) matching the target environment.
- **Strict immutable digest promotion (`.github/workflows/deploy.yml` + `apps/api/src/config/security-policy.ts`):**
  - On `staging` dispatch (`image_digests_json` empty): builds and pushes `api`, `website`, `portal`, and `admin` from `github.sha`, resolves each image's immutable `sha256:<64-lowercase-hex>` digest via `gcloud artifacts docker images describe ... --format='value(image_summary.digest)'`, deploys staging strictly via `${REGISTRY}/${SERVICE}@${DIGEST}`, and prints the verified JSON digest manifest to `$GITHUB_STEP_SUMMARY`.
  - On `production` dispatch: **requires `image_digests_json`** containing valid `sha256:[a-f0-9]{64}` digests for all 4 services, **rejects mutable tags** (`latest`, branch names, commit tags without `@sha256:`), **never rebuilds images for production**, verifies every digest exists in Artifact Registry before deploying, deploys strictly by `@sha256:...` with production runtime `--set-env-vars`, and asserts post-deploy that each Cloud Run service's active container image ends with `@${EXPECTED_DIGEST}`.
  - Contract verified via unit tests in `apps/api/test/security-hardening-policy.test.ts` and `packages/ui/test/security-headers.test.ts`.

---

## 4. Realistic Database Benchmarking & Root-Cause Investigation

### 4.1 Investigation of Prior Benchmark Anomalies

1. **Why public website cold reads previously reported `2` instead of `1`:**
   - `@google-cloud/firestore` implements `DocumentReference.get()` internally by delegating to `Firestore.getAll(this)`. The initial benchmark hook incremented counters in **both** `doc.get()` and `db.getAll()`, double-counting every single `doc.get()`.
   - With re-entrancy-safe instrumentation (self-checked: single `db.doc(...).get() === 1 billable read`), `GET /v1/public/sites/:slug` performs **exactly 1 Firestore read (cold, 3 ms)** and **0 Firestore reads (warm 30s cache, 1 ms)**.
2. **Why 40-customer dashboard reads previously reported `433`:**
   - `31` reads were the `doc.get()` → `getAll()` double-counting artifact.
   - `86` reads were over-fetching inside `paginateFilteredFirestoreQuery` (`batchSize = Math.max(limit * 2, 50)`) for `GET /customers?status=active&limit=6` and `GET /billing/invoices?limit=6`. **Fixed in this pass via `exactBatchSize` when all filters are pushed to Firestore**, reducing those two dashboard endpoints to **12 reads** and **18 reads** even on 600-customer tenants!
   - The remaining reads came from full-collection scans on the 3 summary endpoints (`customers/summary`, `gym/memberships/summary`, `billing/invoices/summary`) plus `billing/reports/financial?period=monthly` (13-month invoice lookback + projection hydration) and 5 reads/request of live `TenantContextGuard` checks.

### 4.2 Final Phase 8D Database Optimization Pass — Architecture & Tradeoff Assessments

All optimizations use **native Firestore capabilities exclusively** (zero Redis, zero secondary databases, zero background aggregation workers, zero relaxed authorization/isolation):

1. **Firestore-Native Aggregation Queries (`AggregateField.count()` / `AggregateField.sum()`):**
   - `GET /customers/summary`: Replaced full `customers` scan with 3 parallel branch-scoped `count()` aggregations (`total`, `status == 'archived'`, `linkedUid > ''`).
   - `GET /gym/memberships/summary`: Replaced full `gymMemberships` scan with branch-timezone-grouped `count()` aggregations (`canceled`, `customerArchived`, `scheduled`, `expired`, `active`, `expiringIn7Days`, `expiringIn30Days`, including archived/scheduled overlap adjustments and an automatic scan fallback if unexpected status values appear).
   - `GET /billing/invoices/summary`: Replaced full `invoiceProjections` scan with `count()` + `sum('balanceDueMinor')` per authorized branch currency, with completeness verification (`accountedOpenCount === openInvoiceCount`) falling back to scanning only `balanceDueMinor > 0` docs if an unexpected extra currency exists.
2. **Financial Reporting Pushdown & Zero Unnecessary Document Hydration (`GET /billing/reports/financial`):**
   - Pushed `branchId` scoping (`buildBranchScopedQueries`) onto all 7 reporting collections (`invoices`, `invoiceProjections`, `payments`, `paymentProjections`, `refunds`, `creditNotes`, `historicalReceipts`).
   - **Immutable accounting records preserved:** `invoices` and `payments` remain 100% immutable after creation. Eliminated `batchGetDocs` hydration of `invoiceProjections` and `paymentProjections` by querying only the tiny exception subsets (`invoiceProjections` where `status == 'void'` within the lookback window; `paymentProjections` where `status == 'reversed'`).
   - Replaced full `invoiceProjections.where('balanceDueMinor', '>', 0).get()` scan with Firestore-native `count()` + `sum('balanceDueMinor')` per `(branchId, currency)`.
   - Added immutable `recognitionEndDate` (`max(effectiveDate, max(periodEnd))`) + `hasRecognitionEndDate: true` at invoice creation (`billing-invoice.repository.ts`, `gym-billing.repository.ts`, `gym-membership.repository.ts`). When 2 cheap `count()` queries confirm 100% of lookback invoices have `hasRecognitionEndDate == true`, the report queries `where('recognitionEndDate', '>=', window.previousFrom)` — pruning expired historical invoices at the Firestore index level while retaining 100% of active annual/multi-month invoices required for exact GAAP daily pro-rata earned revenue recognition (falling back automatically to `effectiveDate` lookback for legacy unindexed invoices).
   - Historical receipts (`historicalReceipts`) remain strictly separated and opt-in (`includeHistorical`), and reconciliation guarantees are unchanged.
3. **Indexed Customer Substring Search (`searchTrigrams` — Index Storage & Write Amplification Assessment):**
   - **Design:** Compact deduplicated 3-character trigrams (`buildCustomerSearchIndexFields` in `customer-policy.ts`) generated across normalized `fullName`, stripped `phone` digits (preserving E.164 phone normalization), and `email`, capped at `MAX_CUSTOMER_SEARCH_TRIGRAMS = 120` with `searchIndexVersion = 1` (sets `searchIndexVersion = 0` if truncated so fallback never misses a match). On query (`?q=...`), `selectCustomerSearchTrigram` picks the trailing 3 digits for numeric/phone queries (maximum selectivity across shared country codes like `+91`) or trailing 3 chars of the longest token ≥3 chars for text queries, runs `where('searchTrigrams', 'array-contains', trigram)` only when 2 cheap `count()` queries verify 100% of customers in scope have `searchIndexVersion == 1`, and applies exact in-memory `matchesFilter` on the small candidate set (0% false positives/negatives; 1–2 char queries and unindexed legacy tenants fall back seamlessly; exact `?phone=` lookup uses the single-field `phone` index directly).
   - **Index storage & write amplification assessment:**
     - Why compact 3-char trigrams instead of full prefix/all-substring arrays: an all-substring array on a 40-char name+phone+email generates ~600–800 entries/doc (~60–90 KB index entries/doc, high write amplification). Compact 3-char trigrams average **~25–40 unique 3-char tokens/doc** (hard-capped at 120), preserving full middle-of-string substring search (`q=shmuk`, `q=mumbai-fit`, `q=4556`, `q=+91 98200-44556`) at ~3.5–5.5 KB total index overhead per customer (~17–28 MB per 5,000 customers = `<$0.005/mo` in `asia-south1`).
     - **Write amplification:** Only 2 composite indexes include `searchTrigrams` (`(searchTrigrams CONTAINS, createdAt DESC)` and `(branchId, searchTrigrams CONTAINS, createdAt DESC)`). `updateCustomer` recomputes `searchTrigrams` **only when `fullName`, `phone`, or `email` actually changed**, resulting in **0 extra index writes** on photo, crop, archive, or link updates; customer writes remain 1 billable Firestore write regardless of array size (Firestore bills writes per document, not per index entry, and index entries remain well below the 40,000 entries/doc limit).
4. **Membership Pagination (`exactBatchSize`):**
   - `listMemberships` now sets `exactBatchSize: true` when all requested filters (`branchId`, `customerId`, `status`) are pushed to Firestore, cutting `GET /gym/memberships?limit=25` from **80 → 56 reads (−30.0%)** regardless of tenant size.
5. **Live Authorization & Tenant Isolation Preserved:**
   - Zero changes to `TenantContextGuard`, live revocation, role permission checks, or branch scope enforcement; branch-scoped actors continue to receive `403` on unauthorized branches across all optimized summary, reporting, search, and pagination endpoints.

### 4.3 Measured BEFORE vs AFTER Benchmarks (614-Migration, 600-Operational, and 5,000-Customer Scale Tenant)

Executed locally against Firebase Emulators via `pnpm --filter @saas/api exec tsx test/benchmark-phase-8d.ts` with exact Firestore billing instrumentation (`AggregateQuery` billed at `Math.max(1, Math.ceil(matchedCount / 1000))`, single `doc.get() === 1` self-checked, zero double-counting):

- **Tenant A (`ten-mig-614`, real sanitized migration dataset):** 2 branches, 19 gym plans, 614 customers, 602 memberships, 174 historical receipts.
- **Tenant B (`ten-op-600`, realistic operational dataset):** 2 branches, 600 customers, 600 memberships, 600 invoices over 12 months (incl. void/open/partial), 534 payments (incl. reversed), 1,134 ledger entries.
- **Tenant C (`ten-scale-5000`, synthetic scale dataset — 8.3× larger):** 4 branches, 5,000 customers, 5,000 memberships, 5,000 invoices over 12 months, 4,450 payments, 9,450 ledger entries.

| Endpoint / Metric | `ten-mig-614` BEFORE → AFTER | `ten-op-600` BEFORE → AFTER | `ten-scale-5000` BEFORE → AFTER | Scaling Behavior (600 → 5,000) |
| --- | --- | --- | --- | --- |
| `GET /customers/summary` | 619 → **8** (−98.7%, 29 ms) | 605 → **8** (−98.7%, 34 ms) | 5,005 → **12** (−99.8%, 37 ms) | `O(ceil(N/1000))` |
| `GET /gym/memberships/summary` | 607 → **15** (−97.5%, 78 ms) | 605 → **19** (−96.9%, 78 ms) | 5,005 → **32** (−99.4%, 213 ms) | `O(branches + ceil(N/1000))` |
| `GET /billing/invoices/summary` | 6 → **10** (0 inv, 31 ms) | 605 → **11** (−98.2%, 37 ms) | 5,005 → **17** (−99.7%, 75 ms) | `O(branches + ceil(N/1000))` |
| `GET /customers?status=active&limit=6` | 12 → **12** (31 ms) | 12 → **12** (25 ms) | 12 → **12** (37 ms) | `O(limit)` |
| `GET /billing/invoices?limit=6` | 6 → **6** (27 ms) | 18 → **18** (33 ms) | 18 → **18** (36 ms) | `O(limit)` |
| `GET /billing/reports/financial?period=monthly` | 187 → **189** (90 ms) | 1,471 → **559** (−62.0%, 141 ms) | 12,181 → **4,549** (−62.7%, 327 ms) | `O(active window docs)` (no hydration) |
| **Dashboard COLD Total** | **1,437 → 240 (−83.3%)** | **3,316 → 627 (−81.1%)** | **27,226 → 4,640 (−83.0%)** | **>81% reduction at every scale** |
| `GET /billing/reports/financial?branchId=...` | 187 → **188** (92 ms) | 1,181 → **302** (−74.4%, 101 ms) | 8,430 → **1,187** (−85.9%, 202 ms) | Scales with single-branch window |
| `GET /customers?q=0050&limit=25` | 619 → **9** (−98.5%, 269→56 ms) | 606 → **20** (−96.7%, 211→63 ms) | 5,006 → **36** (−99.3%, 2,273→267 ms) | `O(matches + ceil(N/1000))` |
| `GET /gym/memberships?limit=25` | 80 → **56** (−30.0%, 45 ms) | 80 → **56** (−30.0%, 43 ms) | 80 → **56** (−30.0%, 46 ms) | Exact `O(limit)` |
| `GET /billing/payments?limit=25` | 6 → **6** (26 ms) | 56 → **56** (33 ms) | 56 → **56** (33 ms) | Exact `O(limit)` |
| `GET /billing/reconciliation?branchId=...` | 13 → **13** (49 ms) | 1,927 → **1,927** (95 ms) | 8,007 → **8,007** (211 ms) | Full branch audit (on-demand) |
| `GET /billing/reconciliation?customerId=...` | 13 → **13** (47 ms) | 13 → **13** (46 ms) | 13 → **13** (67 ms) | `O(customer ledger)` |
| `GET /gym/analytics/memberships?period=monthly` | 611 → **611** (116 ms) | 609 → **609** (93 ms) | 5,011 → **5,011** (475 ms) | Remaining scan (reports tab only) |
| **Estimated Daily Reads (Target ≥70%)** | **22,952 → 6,334 (−72.4%)** | **36,537 → 10,413 (−71.5%)** | **262,933 → 44,947 (−82.9%)** | **Target ≥70% exceeded on ALL 3 datasets** |

### 4.4 Remaining Bottlenecks & Composite Index Requirements

**Remaining Bottlenecks (Deliberately Kept Simple Without Extra Infrastructure):**
1. **Active multi-month invoices in `GET /billing/reports/financial`:** On `ten-scale-5000`, `4,525` documents are still read on a tenant-wide monthly report because 4/6 of the 5,000 invoices have service periods actively overlapping the current/previous month (required for exact GAAP daily pro-rata earned revenue recognition). Branch-scoped managers read only their branch (`1,187 reads` on a 4-branch 5,000-customer tenant, −85.9%).
2. **`GET /gym/analytics/memberships?period=monthly` (`609` reads at 600 members; `5,011` reads at 5,000 members):** Infrequent reports-page view (cached 5m client-side). Still performs a full `gymMemberships` scan to compute plan-mix breakdowns and cohort metrics. Can be migrated to per-plan `count()` aggregations if a future tenant exceeds 2,000+ members and heavily uses the analytics tab.
3. **Full-tenant / full-branch `GET /billing/reconciliation` (`1,927` reads branch / `8,007` at 5,000):** Intentional on-demand double-entry ledger invariant verification (never loaded automatically on dashboard); customer-scoped reconciliation is already **13 reads** at any scale.
4. **Live `TenantContextGuard` (5 direct doc reads/API request):** Preserved intentionally to enforce instant tenant suspension, subscription gating, RBAC revocation, and branch-scope isolation without stale session caches.

**New Composite Indexes Added to `infrastructure/emulator/firestore.indexes.json` (26 new indexes):**
- `customers` (4): `(branchId, linkedUid)`, `(branchId, searchIndexVersion)`, `(searchTrigrams CONTAINS, createdAt DESC)`, `(branchId, searchTrigrams CONTAINS, createdAt DESC)`
- `gymMemberships` (10): `(status, customerArchived)`, `(status, startDate)`, `(status, endDate)`, `(status, customerArchived, startDate)`, `(status, customerArchived, endDate)`, plus `branchId`-prefixed equivalents for all 5
- `invoiceProjections` (5): `(branchId, balanceDueMinor)`, `(currency, balanceDueMinor)`, `(branchId, currency, balanceDueMinor)`, `(status, effectiveDate)`, `(branchId, status, effectiveDate)`
- `invoices` (4): `(hasRecognitionEndDate, effectiveDate)`, `(branchId, effectiveDate)`, `(branchId, hasRecognitionEndDate, effectiveDate)`, `(branchId, recognitionEndDate)`
- `payments` (1): `(branchId, effectiveDate)`
- `refunds` (1): `(branchId, effectiveDate)`
- `creditNotes` (1): `(branchId, effectiveDate)`
- `historicalReceipts` (1): `(branchId, effectiveDate)`
*(Existing `(branchId, status, createdAt DESC)` on `customers`, `(branchId, status, issuedAt DESC)` on `invoiceProjections`, and `(branchId, status, postedAt DESC)` on `paymentProjections` already serve prefix equality queries without adding redundant indexes.)*

---

## 5. Revised Monthly Cost Assessment (1, 10, 50, and 100 Gyms — 600 Customers/Gym)

### 5.1 Regional Pricing & Free-Tier Restrictions (`asia-south1` Mumbai)

- **Firestore (`asia-south1`):** Free tier = 50K reads/day (~1.5M/mo), 20K writes/day (~600K/mo), 1 GiB storage. Overage = `$0.036`/100K reads, `$0.108`/100K writes, `$0.18`/GiB-mo storage (+ `$0.18`/GiB-mo for 7-day PITR), `$0.036`/GiB-mo scheduled backups.
- **Cloud Run (`asia-south1`):** Free tier = 2M req/mo, 180K vCPU-s/mo, 360K GiB-s/mo (shared per billing account). **`asia-south1` internet egress is paid** (~`$0.12`/GiB).
- **Independent GCS (`asia-south1`):** **US-only Always Free 5 GB tier does NOT apply in `asia-south1`** — bills from byte 1 at `$0.020`/GiB-mo Standard storage (`mediaBucket`), `$0.010`/GiB-mo Nearline/Standard (`backupBucket`), plus `$0.12`/GiB origin egress (mitigated by Cloudflare caching immutable `?v=<version>` media).
- **Identity Platform (Firebase Auth + TOTP MFA):** **50,000 MAUs FREE**; `$0.0055`/MAU above 50,000; TOTP MFA = `$0` (zero SMS cost).
- **Cloudflare:** Free plan (`$0/mo`) includes DNS, Universal SSL (`*.introfinity.com`), CDN, and 100 free Cloudflare for SaaS custom hostnames. Workers Paid (`$5/mo`, 10M req/mo) when exceeding 100K req/day.
- **Resend:** Free = 3,000 emails/mo (100/day cap); Pro = `$20/mo` (50,000 emails/mo).

### 5.2 Revised Monthly Infrastructure Cost Table (USD / Month — Post Final Phase 8D Optimization)

*Based on measured AFTER Tenant B consumption (`10,413 reads/day` = `~312K Firestore reads/mo` & `~20K writes/mo` per 600-customer operational gym, −71.5% vs BEFORE; includes compact trigram index storage overhead).*

| Cost Line Item | 1 Gym (600 members) | 10 Gyms (6,000 members) | 50 Gyms (30,000 members) | 100 Gyms (60,000 members) |
| --- | --- | --- | --- | --- |
| **Profile** | `production-lean` (`min=0`) | `production-lean` (`min=0`) | `production-scaled` (`min=1` API) | `production-scaled` (`min=1` API+Web) |
| **Cloud Run Compute** (all 4 apps, `asia-south1`) | `$0.00` *(free tier)* | `$0.00–$1.50` | `$16.50` | `$30.00` |
| **Origin Bandwidth / Egress** (API + GCS behind Cloudflare) | `$0.15` *(~1 GB)* | `$1.20` *(~10 GB)* | `$6.00` *(~50 GB)* | `$12.00` *(~100 GB)* |
| **Firestore Reads & Writes** *(~312K R / 20K W per gym)* | `$0.00` *(within 1.5M free)* | **`$0.58`** *(1.62M paid R)* | **`$5.51`** *(14.12M paid R + 400K W)* | **`$12.22`** *(29.74M paid R + 1.4M W)* |
| **Firestore Storage + 7-day PITR + Backups** *(incl. trigrams)* | `$0.05` *(~38 MB)* | `$0.32` *(~380 MB)* | `$1.15` *(~1.9 GB)* | `$2.40` *(~3.8 GB)* |
| **Independent GCS (`asia-south1`: media + backup buckets)** | `$0.05` *(~125 MB)* | `$0.15` *(~1.25 GB)* | `$0.50` *(~6.25 GB)* | `$1.00` *(~12.5 GB)* |
| **Identity Platform (Auth + TOTP MFA)** | `$0.00` *(~150 MAU)* | `$0.00` *(~1,500 MAU)* | `$0.00` *(~7,500 MAU)* | `$0.00`* *(~15,000 MAU; <50K free)* |
| **Cloudflare (DNS, CDN, Wildcard SSL, Edge Worker, SaaS)** | `$0.00` *(Free)* | `$0.00` *(Free)* | `$5.00` *(Workers Paid)* | `$5.00` *(Workers Paid; ≤100 domains free)* |
| **Resend (Transactional Email)** | `$0.00` *(Free)* | `$0.00` *(Free)* | `$20.00` *(Pro)* | `$20.00` *(Pro)* |
| **Fixed Infra (Artifact Registry + Secret Manager + Logging)** | `$0.75` | `$0.85` | `$1.25` | `$1.50` |
| **Staging Project** (`min=0`, light QA traffic) | `$0.75` | `$0.75` | `$1.00` | `$1.00` |
| **Revised Monthly Total (AFTER Final Pass)** | **`~$1.75 / mo`** | **`~$3.85–$5.35 / mo`** | **`~$56.91 / mo`** | **`~$85.12 / mo`** |
| **Per-Gym Monthly Cost** | **`$1.75 / gym`** | **`$0.54 / gym`** | **`$1.14 / gym`** | **`$0.85 / gym`** |
| *Prior Pre-Optimization Total (for comparison)* | *`$1.75 / mo`* | *`$7.15–$8.65 / mo`* | *`$73.39 / mo`* | *`$118.05 / mo`* |

*\*If 100% of 60,000 customers at 100 gyms signed into the customer portal every month, the 10,000 MAUs above the 50,000 free tier would add `+$55/mo`. Beyond 100 custom domains, Cloudflare for SaaS adds `$0.10`/domain/mo.*

---

## 6. Least-Privilege IAM, Backups, Monitoring & Rollback Summary

| Service Account | Scoped Permissions |
| --- | --- |
| `saas-api-runtime@<project>.iam.gserviceaccount.com` | `roles/datastore.user`, `roles/firebaseauth.admin`, `roles/storage.objectAdmin` (**only on `STORAGE_MEDIA_BUCKET`**, zero access to `STORAGE_BACKUP_BUCKET`), `roles/secretmanager.secretAccessor` (API secrets only), `roles/logging.logWriter` |
| `saas-web-runtime@<project>.iam.gserviceaccount.com` | `roles/secretmanager.secretAccessor` (`EDGE_ORIGIN_VERIFY_SECRET` only), `roles/logging.logWriter` (zero Firestore/GCS/Auth admin access) |
| `saas-backup-operator@<project>.iam.gserviceaccount.com` | `roles/storage.objectViewer` on `STORAGE_MEDIA_BUCKET`, `roles/storage.objectCreator` on `STORAGE_BACKUP_BUCKET`, `roles/datastore.importExportAdmin` |
| `github-deployer@<project>.iam.gserviceaccount.com` | `roles/artifactregistry.writer`, `roles/run.developer`, `roles/iam.serviceAccountUser` (runtime SAs only), `roles/firebaserules.admin`, `roles/datastore.indexAdmin` |

- **Backups & Recovery:** Firestore 7-day PITR + daily (14-day retention) & weekly (90-day retention) managed backups; GCS `mediaBucket` Object Versioning + 30-day Soft Delete; restricted `backupBucket` with Object Retention Lock + SHA-256 manifest verification (`TenantMediaBackupService`).
- **Rollback:** Instant Cloud Run traffic shift (`gcloud run services update-traffic saas-<service> --region=asia-south1 --to-revisions=<PREV>=100`); operator MFA recovery via second verified TOTP platform admin.

---

## 7. Local Verification Summary & Outstanding Cloud-Dependent Checks

**Verified Locally:**
- `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build` (immutable standalone Next.js 16.5.3 servers + compiled NestJS API), `pnpm openapi:export`
- `pnpm test` (API unit/policy/architecture/security tests including trigram search policy, `recognitionEndDate` & open-receivable aggregation parity, immutable `@sha256:` image promotion contract, zero `firebase-admin/storage` ban + `packages/ui` security-headers, origin-protection, and immutable runtime-config tests)
- `pnpm test:integration` (full regression suite including `optimization-parity.integration.test.ts`, `storage-and-media-backup.integration.test.ts`, and multi-replica suspension/unpublish/image-replacement tests)
- `test/benchmark-phase-8d.ts` (measured BEFORE vs AFTER across 614-customer migration tenant, 600-customer operational tenant, and 5,000-customer synthetic scale tenant — **−71.5% to −82.9%** estimated daily read reduction)

**Outstanding Cloud-Dependent Checks (Blocked Until Explicit Approval):**
1. Provision isolated `staging` and `production` GCP/Firebase projects in `asia-south1`, create `STORAGE_MEDIA_BUCKET` & `STORAGE_BACKUP_BUCKET` with Uniform Bucket-Level Access & Public Access Prevention, enable Identity Platform TOTP MFA, WIF, least-privilege IAM, and Secret Manager secrets.
2. Deploy Firestore rules and updated composite indexes (`infrastructure/emulator/firestore.indexes.json`), enable PITR + daily/weekly backups, GCS soft-delete/versioning, Cloud Monitoring alerts, and GCP billing budgets.
3. Build immutable container images once on `staging`, capture resolved `@sha256:...` digests, promote the exact `@sha256:...` digest manifest to `production` with runtime env vars (no rebuild), configure Cloudflare DNS/Worker (`EDGE_ORIGIN_VERIFY_SECRET`) + Cloudflare for SaaS, and verify direct-origin `403`, original-hostname cache isolation, Resend DNS (`SPF`/`DKIM`/`DMARC`), live CDN purge, MFA enrollment/recovery drill, and Cloud Run rollback drill.
