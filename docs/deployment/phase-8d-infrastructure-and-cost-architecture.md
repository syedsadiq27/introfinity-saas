# Phase 8D — Infrastructure, Deployment, Performance & Cost Architecture

**Status:** Gate 8D corrections complete — local implementation, storage decoupling, realistic 600+ customer benchmarking, CDN/origin-protection verification, and immutable Docker configuration ready for Gate 8D review.  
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

### 3.5 Immutable Docker Images (Staging → Production Promotion)

- Removed **all** build-time `ARG NEXT_PUBLIC_*` / `ENV NEXT_PUBLIC_*` baking from `infrastructure/docker/{website,portal,admin}.Dockerfile` and removed build-time `headers()` baking from all 3 `next.config.ts`.
- All 3 Next.js root layouts (`layout.tsx`, `export const dynamic = 'force-dynamic'`) inject public runtime configuration at request time via XSS-escaped `<script id="__saas-runtime-config__" type="application/json">` (`@saas/ui/runtime-config`), and `proxy.ts` emits dynamic runtime CSP/HSTS headers (`@saas/ui/security-headers`) matching the target environment.
- `.github/workflows/deploy.yml` builds each image once (`image_tag` empty) and promotes the **exact same immutable image tag** from `staging` → `production` by supplying `image_tag` and runtime `--set-env-vars` only. Verified via unit tests in `packages/ui/test/security-headers.test.ts`.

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

### 4.2 Measured Endpoint-Level Benchmarks (614-Customer Migration Tenant & 600-Customer Operational Tenant)

Executed locally against Firebase Emulators via `pnpm --filter @saas/api exec tsx test/benchmark-phase-8d.ts` (all responses `200 OK`, zero double-counting):

- **Tenant A — Sanitized 614-Customer Migration Tenant (`ten-mig-614`, loaded from `.local/clone/canonical-csv/`):** `2 branches, 19 gym plans, 614 customers, 602 memberships, 174 historical receipts, 0 operational invoices/payments`.
- **Tenant B — Representative 600-Customer Operational Tenant (`ten-op-600`):** `2 branches, 600 customers, 600 memberships, 600 operational invoices + projections (3 months, ~15% open receivables), 540 operational payments + projections + allocations, 1,140 ledger entries`.

| Endpoint / Flow | Tenant A: Migration (614 cust) | Tenant B: Operational (600 cust) | Breakdown & Notes |
| --- | --- | --- | --- |
| **Dashboard — `GET /customers/summary`** | **619 reads** (40 ms) | **605 reads** (44 ms) | 5 auth + full `customers` scan |
| **Dashboard — `GET /gym/memberships/summary`** | **607 reads** (97 ms) | **605 reads** (122 ms) | 5 auth + full `gymMemberships` scan |
| **Dashboard — `GET /billing/invoices/summary`** | **6 reads** (49 ms) | **605 reads** (37 ms) | 5 auth + full `invoiceProjections` scan |
| **Dashboard — `GET /customers?status=active&limit=6`** | **12 reads** (27 ms) | **12 reads** (24 ms) | 5 auth + 7 docs (`exactBatchSize` fix) |
| **Dashboard — `GET /billing/invoices?limit=6`** | **6 reads** (20 ms) | **18 reads** (19 ms) | 5 auth + 7 proj + 6 hydrated invoices |
| **Dashboard — `GET /billing/reports/financial?period=monthly`** | **187 reads** (43 ms) | **2,091 reads** (123 ms) | 6 doc gets + 1,165 query docs + **920 `batchGet` projections** |
| **Dashboard COLD Total (Post Phase 8D)** | **1,437 reads** | **3,936 reads** | **−57.8% (−5,398 reads)** vs Pre-8D on Tenant B (`9,334 reads`) |
| **Dashboard WARM Total (within TanStack `staleTime`)** | **0 reads** | **0 reads** | Served from client cache (`60s` ops / `5m` reports; no focus refetch) |
| Pre-8D removed: Auto `GET /billing/reconciliation` | 13 reads | **4,027 reads** (81 ms) | Moved to on-demand reconciliation page |
| Pre-8D removed: Duplicate `period=daily` financial report | 14 reads | **1,371 reads** (62 ms) | Derived from `monthlyFinancial.trend` |
| `GET /billing/reports/financial?period=monthly&branchId=...` | 187 reads (41 ms) | **1,631 reads** (61 ms) | Still queries 1,165 docs before branch filter |
| `GET /customers?limit=25` (Directory) | **31 reads** (22 ms) | **31 reads** (17 ms) | 5 auth + 26 docs (`exactBatchSize` fix) |
| `GET /customers?branchId=...&limit=25` | **31 reads** (22 ms) | **31 reads** (17 ms) | 5 auth + 26 docs |
| `GET /customers?q=0050&limit=25` (Text search) | **619 reads** (208 ms) | **606 reads** (118 ms) | Full 13-batch scan (in-memory substring filter) |
| `GET /gym/memberships?limit=25` | **80 reads** (40 ms) | **80 reads** (24 ms) | 5 auth + 50 query docs + 25 customer `batchGet` |
| `GET /billing/payments?limit=25` | **6 reads** (23 ms) | **56 reads** (19 ms) | 5 auth + 26 proj + 25 hydrated payments |
| `GET /billing/reconciliation` (tenant-wide) | 13 reads | **4,027 reads** (81 ms) | Full 8-collection ledger audit (on-demand only) |
| `GET /billing/reconciliation?branchId=...` (1 of 2 branches) | 13 reads | **2,017 reads** (54 ms) | **−49.9%** via Firestore `branchId` pushdown |
| `GET /billing/reconciliation?customerId=...` (1 of 600) | 13 reads | **13 reads** (24 ms) | **−99.7%** via Firestore `customerId` pushdown |
| `GET /gym/analytics/memberships?period=monthly` | **611 reads** (138 ms) | **609 reads** (88 ms) | Full `gymMemberships` scan |
| `GET /v1/me` (session bootstrap) | — | **8 reads, 0 tx** (13 ms) | Direct `ref.get()` (eliminated transaction) |
| `GET /v1/public/sites/:slug` (COLD / WARM) | — | **1 read (3 ms) / 0 reads (1 ms)** | Snapshot + 30s instance cache + Cloudflare CDN |

### 4.3 Estimated Daily & Monthly Firestore Usage per Operational Gym (600 Customers)

Based directly on the measured Tenant B operational numbers (assuming 3–4 front-desk/owner sessions per workday, TanStack Query `staleTime: 60s` / `5m` preventing focus bursts):

| Daily Activity (per 600-customer gym) | Measured Reads / Action | Est. Actions / Day | Est. Reads / Day |
| --- | --- | --- | --- |
| Dashboard cold loads | 3,936 | 6 | 23,616 |
| Customer directory pages (`limit=25`) | 31 | 30 | 930 |
| Customer free-text searches (`?q=...`) | 606 | 15 | 9,090 |
| Memberships list (`limit=25`) & Payments list (`limit=25`) | 80 / 56 | 25 | 1,700 |
| Financial / Gym Analytics reports (reports page) | 2,091 / 609 | 2 | 2,700 |
| Operational CRUD (enrollments, payments, profile views) | ~25 | 60 | 1,500 |
| On-demand branch reconciliation (avg 0.3/day) | 2,017 | 0.3 | 605 |
| Customer self-service portal (~150 MAUs, ~5 visits/mo) | ~15 | 25 | 375 |
| Public website (snapshot + 30s API cache + Cloudflare CDN) | 1 (cold) | ~400 cold misses | 400 |
| **Estimated Current Total (Post Phase 8D)** | — | — | **~40,916 reads/day (~1.23M reads/month)** |
| **Estimated Total After Recommended Firestore-Native Optimizations (§4.4)** | — | — | **~11,500 reads/day (~0.35M reads/month, −72%)** |

### 4.4 Evidence-Backed Further Optimizations (Before Adding Redis or Extra Infrastructure)

All four high-impact optimizations use **native Firestore capabilities only ($0 extra infrastructure)**:

1. **Replace Full Scans in `/customers/summary`, `/billing/invoices/summary`, and `/gym/memberships/summary` with Firestore `count()` / `sum()` Aggregation Queries (`−1,800 reads/dashboard load`):**
   - Firestore bills aggregation queries at **1 read per 1,000 index entries scanned** (instead of 1 read per document).
   - `customers/summary` drops from **605 → ~8 reads**; `billing/invoices/summary` drops from **605 → ~10 reads**; `gym/memberships/summary` drops from **605 → ~12 reads** (total savings: **~1,785 reads per cold dashboard load**).
2. **Optimize `GET /billing/reports/financial` (`2,091 → ~500 reads`):**
   - Add composite index `(branchId, effectiveDate)` so branch-scoped financial reports push `branchId` into Firestore queries instead of filtering 1,165 docs in memory.
   - Denormalize `status` onto `invoices` / `payments` (updated transactionally alongside projections) OR read `invoiceProjections` / `paymentProjections` directly for cash/receivable summaries, eliminating the **920 `batchGet` hydration reads**.
3. **Indexed Prefix Search Tokens on `customers` (`searchPrefixes[]` + `array-contains`):**
   - Cuts `?q=...` customer directory search from **606 reads → ~10–30 reads** (~8,500 reads/day saved per gym).
4. **Apply `exactBatchSize` to `listMemberships` (`80 → 56 reads`):**
   - Removes 24 wasted over-fetched documents per memberships directory page.

---

## 5. Revised Monthly Cost Assessment (1, 10, 50, and 100 Gyms — 600 Customers/Gym)

### 5.1 Regional Pricing & Free-Tier Restrictions (`asia-south1` Mumbai)

- **Firestore (`asia-south1`):** Free tier = 50K reads/day (~1.5M/mo), 20K writes/day (~600K/mo), 1 GiB storage. Overage = `$0.036`/100K reads, `$0.108`/100K writes, `$0.18`/GiB-mo storage (+ `$0.18`/GiB-mo for 7-day PITR), `$0.036`/GiB-mo scheduled backups.
- **Cloud Run (`asia-south1`):** Free tier = 2M req/mo, 180K vCPU-s/mo, 360K GiB-s/mo (shared per billing account). **`asia-south1` internet egress is paid** (~`$0.12`/GiB).
- **Independent GCS (`asia-south1`):** **US-only Always Free 5 GB tier does NOT apply in `asia-south1`** — bills from byte 1 at `$0.020`/GiB-mo Standard storage (`mediaBucket`), `$0.010`/GiB-mo Nearline/Standard (`backupBucket`), plus `$0.12`/GiB origin egress (mitigated by Cloudflare caching immutable `?v=<version>` media).
- **Identity Platform (Firebase Auth + TOTP MFA):** **50,000 MAUs FREE**; `$0.0055`/MAU above 50,000; TOTP MFA = `$0` (zero SMS cost).
- **Cloudflare:** Free plan (`$0/mo`) includes DNS, Universal SSL (`*.introfinity.com`), CDN, and 100 free Cloudflare for SaaS custom hostnames. Workers Paid (`$5/mo`, 10M req/mo) when exceeding 100K req/day.
- **Resend:** Free = 3,000 emails/mo (100/day cap); Pro = `$20/mo` (50,000 emails/mo).

### 5.2 Monthly Infrastructure Cost Table (USD / Month)

*Based on measured Tenant B consumption (~1.23M Firestore reads & ~20K writes per 600-customer gym/month; **estimated** traffic cadence).*

| Cost Line Item | 1 Gym (600 members) | 10 Gyms (6,000 members) | 50 Gyms (30,000 members) | 100 Gyms (60,000 members) |
| --- | --- | --- | --- | --- |
| **Profile** | `production-lean` (`min=0`) | `production-lean` (`min=0`) | `production-scaled` (`min=1` API) | `production-scaled` (`min=1` API+Web) |
| **Cloud Run Compute** (all 4 apps, `asia-south1`) | `$0.00` *(free tier)* | `$0.00–$1.50` | `$16.50` | `$30.00` |
| **Origin Bandwidth / Egress** (API + GCS behind Cloudflare) | `$0.15` *(~1 GB)* | `$1.20` *(~10 GB)* | `$6.00` *(~50 GB)* | `$12.00` *(~100 GB)* |
| **Firestore Reads & Writes** *(~1.23M R / 20K W per gym)* | `$0.00` *(within 1.5M free)* | `$3.89` *(10.8M paid R)* | `$22.04` *(60M paid R + 400K W)* | `$45.25` *(121.5M paid R + 1.4M W)* |
| **Firestore Storage + 7-day PITR + Scheduled Backups** | `$0.05` *(~35 MB)* | `$0.30` *(~350 MB)* | `$1.10` *(~1.75 GB)* | `$2.30` *(~3.5 GB)* |
| **Independent GCS (`asia-south1`: media + backup buckets)** | `$0.05` *(~125 MB)* | `$0.15` *(~1.25 GB)* | `$0.50` *(~6.25 GB)* | `$1.00` *(~12.5 GB)* |
| **Identity Platform (Auth + TOTP MFA)** | `$0.00` *(~150 MAU)* | `$0.00` *(~1,500 MAU)* | `$0.00` *(~7,500 MAU)* | `$0.00`* *(~15,000 MAU; <50K free)* |
| **Cloudflare (DNS, CDN, Wildcard SSL, Edge Worker, SaaS)** | `$0.00` *(Free)* | `$0.00` *(Free)* | `$5.00` *(Workers Paid)* | `$5.00` *(Workers Paid; ≤100 domains free)* |
| **Resend (Transactional Email)** | `$0.00` *(Free)* | `$0.00` *(Free)* | `$20.00` *(Pro)* | `$20.00` *(Pro)* |
| **Fixed Infra (Artifact Registry + Secret Manager + Logging)** | `$0.75` | `$0.85` | `$1.25` | `$1.50` |
| **Staging Project** (`min=0`, light QA traffic) | `$0.75` | `$0.75` | `$1.00` | `$1.00` |
| **Estimated Monthly Total (Current Post-8D)** | **`~$1.75 / mo`** | **`~$7.15–$8.65 / mo`** | **`~$73.39 / mo`** | **`~$118.05 / mo`** |
| **Per-Gym Cost (Current Post-8D)** | `$1.75 / gym` | `$0.87 / gym` | `$1.47 / gym` | `$1.18 / gym` |
| **Projected Total After §4.4 Firestore Aggregation Opts** | **`~$1.75 / mo`** | **`~$4.00–$5.50 / mo`** | **`~$57.50 / mo`** | **`~$85.50 / mo`** (`$0.86/gym`) |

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
- `pnpm test` (API unit/policy/architecture/security tests including zero `firebase-admin/storage` ban + `packages/ui` security-headers, origin-protection, and immutable runtime-config tests)
- `pnpm test:integration` (including new `storage-and-media-backup.integration.test.ts` and multi-replica suspension/unpublish/image-replacement tests)
- `test/benchmark-phase-8d.ts` (measured 614-customer migration tenant + 600-customer operational tenant)

**Outstanding Cloud-Dependent Checks (Blocked Until Explicit Approval):**
1. Provision isolated `staging` and `production` GCP/Firebase projects in `asia-south1`, create `STORAGE_MEDIA_BUCKET` & `STORAGE_BACKUP_BUCKET` with Uniform Bucket-Level Access & Public Access Prevention, enable Identity Platform TOTP MFA, WIF, least-privilege IAM, and Secret Manager secrets.
2. Deploy Firestore rules/indexes, enable PITR + daily/weekly backups, GCS soft-delete/versioning, Cloud Monitoring alerts, and GCP billing budgets.
3. Build immutable container images once, deploy to staging, promote the exact image tag to production with runtime env vars, configure Cloudflare DNS/Worker (`EDGE_ORIGIN_VERIFY_SECRET`) + Cloudflare for SaaS, and verify direct-origin `403`, original-hostname cache isolation, Resend DNS (`SPF`/`DKIM`/`DMARC`), live CDN purge, MFA enrollment/recovery drill, and Cloud Run rollback drill.
