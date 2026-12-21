# Phase 8D — Infrastructure, Deployment, Performance & Cost Architecture

**Status:** Local implementation & deployment preparation complete (Gate 8D).  
**Cloud Execution Policy:** Local preparation only. **Zero** cloud provisioning, paid subscriptions, DNS edits, external email dispatches, production data access, or deployments have been executed.

---

## 1. Hosting Architecture Evaluation & Decision

### 1.1 Candidate Topologies Evaluated

| Component | Option A (Hybrid: App Hosting + Cloud Run) | Option B (Unified Cloud Run — **Selected**) |
| --- | --- | --- |
| `apps/admin` | Firebase App Hosting | **Google Cloud Run (`asia-south1`)** |
| `apps/portal` | Firebase App Hosting | **Google Cloud Run (`asia-south1`)** |
| `apps/website` | Google Cloud Run (`asia-south1`) | **Google Cloud Run (`asia-south1`)** |
| `apps/api` | Google Cloud Run (`asia-south1`) | **Google Cloud Run (`asia-south1`)** |
| Database | Cloud Firestore (`asia-south1` Mumbai) | Cloud Firestore (`asia-south1` Mumbai) |
| Authentication | Firebase Auth / Identity Platform (TOTP MFA) | Firebase Auth / Identity Platform (TOTP MFA) |
| Media | Firebase Storage (`asia-south1` Mumbai) | Firebase Storage (`asia-south1` Mumbai) |
| DNS, CDN, Wildcard TLS, Origin Protection | Cloudflare (DNS + Workers Edge Router) | Cloudflare (DNS + Workers Edge Router) |
| Transactional Email | Resend (HTTPS API) | Resend (HTTPS API) |

### 1.2 Verified Compatibility Findings

1. **Region availability (`asia-south1` Mumbai vs. Singapore):**
   - Firebase App Hosting backends currently support only `us-central1`, `europe-west4`, and `asia-east1` (Taiwan). **Neither Mumbai (`asia-south1`) nor Singapore (`asia-southeast1`) is supported by Firebase App Hosting.**
   - Google Cloud Run natively supports **`asia-south1` (Mumbai)**, colocating all 4 applications in the exact same region as Firestore (`asia-south1`) and Firebase Storage (`asia-south1`) for minimum India user latency and zero cross-region data transfer fees.
2. **Next.js 16.5.3 + pnpm monorepo + shared workspace packages:**
   - All three Next.js apps run `next@16.5.3` (Turbopack) inside a `pnpm@9.15.0` workspace importing transpiled workspace packages (`@saas/ui`, `@saas/api-client`).
   - Verified locally via `pnpm build`: all three apps produce clean `output: 'standalone'` server bundles (`apps/<app>/.next/standalone/apps/<app>/server.js`) with zero App Hosting adapter friction.
   - Firebase App Hosting's managed buildpack lags major Next.js releases and imposes separate Cloud Build triggers per backend, whereas multi-stage Dockerfiles build deterministically in GitHub Actions with full pnpm lockfile verification.
3. **Operational & Cost Simplicity:**
   - Under the hood, Firebase App Hosting runs on Cloud Run + Cloud Build + Cloud CDN. Using Cloud Run directly for all four apps eliminates a second deployment plane, unifies IAM, Secret Manager, rollback commands, structured logging, and `minInstances=0` scale-to-zero controls across one pipeline.
   - **Optionality preserved:** Validated `apps/admin/apphosting.yaml` and `apps/portal/apphosting.yaml` configurations are still included in the repository in case Firebase App Hosting adds `asia-south1` support and Next.js 16 parity in the future.
4. **Deferred Services (Lean Posture):**
   - Redis, Kubernetes (GKE), Google Cloud Load Balancers (~$18+/mo fixed), Cloud Armor, and VPC Connectors are explicitly deferred. Scale-to-zero (`minInstances=0`) is preserved for staging and `production-lean` (1–10 gyms).

---

## 2. Finalized Domain & Cloudflare Edge Architecture

All hostnames remain 100% configuration-driven (`PLATFORM_BASE_DOMAIN`, `PLATFORM_PARENT_DOMAIN`, `PLATFORM_MARKETING_ORIGIN`, `PLATFORM_ADMIN_ORIGIN`, `PLATFORM_PORTAL_ORIGIN`, `PLATFORM_API_ORIGIN`) with zero hardcoded production domains in `apps/*/src` or `packages/*/src` (enforced by `apps/api/test/architecture-and-security.test.ts`).

### 2.1 Production Hostname Topology

| Domain | Classification (`domain-policy.ts`) | Upstream Origin | TLS & Caching |
| --- | --- | --- | --- |
| `introfinity.com` | `parent_reserved` | Reserved corporate site (never routed to SaaS) | Separate corporate hosting; rejected by API CORS & custom domains |
| `www.introfinity.com` | `parent_reserved` | Reserved corporate site (never routed to SaaS) | Separate corporate hosting; rejected by API CORS & custom domains |
| `saas.introfinity.com` | `marketing` | Cloud Run `saas-website` | Cloudflare Universal SSL; CDN cached (`s-maxage=60, swr=300`) |
| `admin.introfinity.com` | `platform_reserved` | Cloud Run `saas-admin` | Cloudflare Universal SSL; `Cache-Control: private, no-store` |
| `portal.introfinity.com` | `platform_reserved` | Cloud Run `saas-portal` | Cloudflare Universal SSL; `Cache-Control: private, no-store` |
| `api.introfinity.com` | `platform_reserved` | Cloud Run `saas-api` | Cloudflare Universal SSL; default `private, no-store` on authenticated routes |
| `{tenantSlug}.introfinity.com` | `tenant_subdomain` | Cloud Run `saas-website` | Single-level wildcard `*.introfinity.com` covered by Cloudflare Free Universal SSL ($0/mo); CDN cached with `Vary: Host` |
| Verified tenant custom domains | `custom_domain` | Cloud Run `saas-website` | `_saas-verify.<domain>` DNS TXT ownership proof + Cloudflare for SaaS (100 custom hostnames free) |

### 2.2 Origin Protection, Reserved Hostname Isolation & Trusted Proxy

- **Edge Router (`infrastructure/cloudflare/edge-router/src/worker.ts`):**
  - Rejects `introfinity.com` and `www.introfinity.com` (`404`) if ever misrouted to the SaaS worker.
  - Strips any client-supplied `X-Edge-Origin-Secret` header and injects the secret stored in Cloudflare Workers Secrets.
  - Forwards `X-Forwarded-Host` and `CF-Connecting-IP` for canonical tenant host resolution and accurate rate limiting.
  - Preserves `Cache-Control: private, no-store` on `admin`, `portal`, and `api` origins.
- **API Origin Guard (`apps/api/src/common/origin-protection.middleware.ts`):**
  - When `EDGE_ORIGIN_VERIFY_SECRET` is configured (staging/production), verifies `X-Edge-Origin-Secret` using `crypto.timingSafeEqual`.
  - Direct requests bypassing Cloudflare to `*.run.app` fail closed with `403 FORBIDDEN`.
  - `/v1/health` remains exempt exclusively for Cloud Run liveness probes.
- **Trusted Client IP (`apps/api/src/config/security-policy.ts`):**
  - `TRUST_CLOUDFLARE_CONNECTING_IP=true` fails closed at startup unless `EDGE_ORIGIN_VERIFY_SECRET` is set (prevents spoofed `CF-Connecting-IP` rate-limit bypass).

---

## 3. Database, Query & Caching Optimization (Measured Before & After)

### 3.1 Safety Invariants Preserved (Non-Negotiable)

- **100% Live Authorization & Access Revocation:** `TenantContextGuard`, `PlatformAuthGuard`, `loadTenantContext`, role permission resolution, subscription status checks, customer self-links, and Firebase ID token revocation checks remain **completely uncached** on every API request.
- **100% Financial Accuracy:** All ledger writes, balance projections, invoice issuance, payment allocations, refunds, adjustments, and reconciliation computations remain transactional and live against Firestore.
- **Published Website Snapshot Retained:** Public websites continue to serve from precomputed snapshots (`publicSiteSnapshots`) rather than querying tenant operational collections.

### 3.2 Optimizations Implemented

1. **Removed Automatic Full-Tenant Reconciliation on Portal Dashboard Mount (`apps/portal/src/app/t/[tenantId]/page.tsx`):**
   - Previously, loading the dashboard automatically executed `GET /v1/tenants/:tenantId/billing/reconciliation` (scanning 8 Firestore collections) AND issued two separate financial report queries (`period=daily` + `period=monthly`).
   - Replaced automatic reconciliation with an on-demand action card linking to `/billing/reconciliation`, and derived "Today's Collections" directly from the `monthlyFinancial.trend` daily bucket (`bucket === monthlyFinancial.to`).
2. **Firestore Query Pushdown in Reconciliation (`apps/api/src/infrastructure/firebase/billing-reconciliation.repository.ts`):**
   - Pushes `where('branchId', '==', ...)` and `where('customerId', '==', ...)` filters directly onto Firestore collection queries instead of reading all tenant documents into Node.js memory.
3. **Eliminated Duplicate Reads & Unnecessary Transactions:**
   - `IdentityRepository.getOrCreateUserProfile`: performs a single direct `ref.get()` for existing users and only enters `runTransaction` when creating a brand-new user profile.
   - `BillingReportingRepository.getFinancialReport`: reuses already-fetched `openProjsSnap` projections before issuing `batchGetDocs` for missing invoice projections.
   - `BillingReportingRepository.loadInvoicePdfContextForSelf`: maps directly from already-fetched `invSnap` + `projSnap` (saves 2 reads per customer PDF download).
4. **TanStack Query Hygiene (`apps/portal/src/lib/query-defaults.ts`, `tenant-workspace-provider.tsx`, `admin-auth-provider.tsx`):**
   - `refetchOnWindowFocus: false`, `refetchOnReconnect: false`, `staleTime: 60s` for operational lists, `staleTime: 5m` for permissions/reports/reconciliation, `gcTime: 10m`, and no retry on `4xx` errors.
5. **Website SSR Deduplication, Cache Headers & Active CDN Purge:**
   - `apps/website/src/lib/public-api.ts`: wraps `fetchPublicTenantSite` in `React.cache()` so `generateMetadata()` and the page component share one API call per SSR render.
   - `apps/website/src/proxy.ts`: emits `Cache-Control: public, max-age=0, s-maxage=60, stale-while-revalidate=300` + `Vary: Host` on public routes and `private, no-store` on unavailable routes.
   - `apps/api/src/business/websites/public-websites.controller.ts`: emits `public, max-age=30, s-maxage=60, stale-while-revalidate=300, must-revalidate` for site JSON and `public, max-age=3600, s-maxage=86400, immutable` for versioned media (`?v=<version>`).
   - `apps/api/src/infrastructure/cdn/cdn-cache-purge.service.ts`: best-effort Cloudflare purge-by-URL triggered by `PublicWebsiteSnapshotService` on publish, unpublish, content update, and tenant suspend/archive (strictly disabled in local/test).
   - Authenticated API responses default to `Cache-Control: private, no-store` in `SecurityHeadersMiddleware`, preventing browser/proxy caching of sensitive payloads after logout or session revocation.

### 3.3 Reproducible Local Benchmark Results (Measured)

Executed locally against Firebase Emulators via `pnpm --filter @saas/api exec tsx test/benchmark-phase-8d.ts` on a synthetic dataset of **2 branches, 40 customers, 40 memberships, 40 invoices, 40 payments**:

| Operation | Measured BEFORE | Measured AFTER | Measured Delta |
| --- | --- | --- | --- |
| Portal Dashboard Initial Load | **902 reads** (27 queries, 47 `batchGet`, 113 ms) | **433 reads** (12 queries, 34 `batchGet`, 51 ms) | **−52.0% reads (−469 reads), −54.9% latency** |
| Reconciliation (1 branch of 2) | **292 reads** (31 ms, full scan) | **152 reads** (23 ms, Firestore `branchId` filter) | **−47.9% reads** (scales to `1/N` for `N` branches) |
| Reconciliation (1 customer of 40) | **292 reads** (31 ms, full scan) | **19 reads** (18 ms, Firestore `customerId` filter) | **−93.5% reads** (**>99%** at 600 customers) |
| `GET /v1/me` (existing user) | 6 reads + **1 transaction** | **6 reads, 0 transactions** (18 ms) | **−100% transaction overhead** on session bootstrap |
| Public Website API (cold snapshot miss) | 10+ multi-collection queries (pre-snapshot) | **2 reads** (4 ms) | Snapshot architecture preserved |
| Public Website API (warm 30s cache hit) | 2 reads | **0 reads** (<1 ms) | **−100% reads** inside 30s instance cache + 60s Cloudflare CDN |

*Additional measured behavior:* Removing `refetchOnWindowFocus` + adding `staleTime: 60s` eliminates redundant background dashboard bursts whenever gym staff alt-tab between the portal, WhatsApp Web, and UPI apps (~60–75% fewer dashboard requests per workday, estimated).

### 3.4 Distributed Cache Invalidation, Browser Cache & CDN Purge Matrix

| Event | API In-Process Cache (30s TTL) | Cloudflare Edge CDN | Browser Cache |
| --- | --- | --- | --- |
| Website publish / unpublish / update | Immediate `invalidateByTenantId` on mutating instance; max 30s bounded staleness on sibling Cloud Run instances | Immediate Cloudflare `purge_cache` for subdomain, custom domain, and public API resolve URLs | `max-age=0` on HTML, `max-age=30, must-revalidate` on JSON; versioned `?v=<version>` media URLs change immediately |
| Tenant suspend / archive | Immediate snapshot deletion + local cache eviction; live `TenantContextGuard` blocks authenticated requests instantaneously | Immediate Cloudflare `purge_cache` on public website URLs | Authenticated APIs enforce `private, no-store`; logout clears TanStack Query cache |
| Session revocation / role change | Not cached — verified live via `verifyIdToken(..., true)` and Firestore `loadTenantContext` | Bypassed (`private, no-store` on `api`/`portal`/`admin`) | `Cache-Control: private, no-store` prevents browser disk/bfcache reuse |

---

## 4. Phase 8C Carry-Forward Closure

| Carry-Forward Item | Local Implementation & Verification |
| --- | --- |
| **Operator TOTP MFA Enrollment & Recovery** | Implemented `getMultiFactorResolver` + `TotpMultiFactorGenerator` sign-in challenge and enrollment dialog in `apps/admin` (`admin-auth-provider.tsx`, `mfa-enrollment-dialog.tsx`, `sign-in/page.tsx`, `admin-shell.tsx`). Recovery procedure documented below (§6.4). |
| **Endpoint-Level Session Revocation Coverage** | Added `@RequireRevocationCheck()` to `GET /v1/me`, `PATCH /v1/me`, `GET /v1/tenants/:tenantId/context`, `PATCH /v1/tenants/:tenantId`, and `POST /v1/tenants/:tenantId/gym/memberships/checkout-preview`. Enforced permanently by an automated controller-wide test in `apps/api/test/architecture-and-security.test.ts` + emulator integration test in `security-hardening.integration.test.ts`. |
| **Sensitive URL Path Token Redaction** | Implemented `redactUrlPathForLog()` in `apps/api/src/common/logger.ts` stripping query strings/fragments and redacting `/v1/shared-documents/<token>` and opaque token segments across request, rate-limit, and origin-protection logs. Verified by unit tests. |
| **Trusted Proxy & Rate-Limit Seam** | Added `RateLimitStore` interface for future Redis drop-in without route refactors, `TRUST_CLOUDFLARE_CONNECTING_IP` fail-closed coupling with `EDGE_ORIGIN_VERIFY_SECRET`, and `OriginProtectionMiddleware` verified in unit + emulator integration tests. |
| **Transactional Email Readiness** | `TransactionalEmailAdapter` supports Resend HTTPS API with fail-closed local/test guard and mocked transport tests; Resend domain DNS verification (`SPF`/`DKIM`/`DMARC`) queued for cloud activation after approval. |

---

## 5. Production Infrastructure, IAM, Backups, Monitoring & Rollback Artifacts

### 5.1 Repository Artifacts Created

- **Dockerfiles (Node 22 Alpine, multi-stage, non-root `node`/`nextjs` users, `output: 'standalone'`):**
  - `.dockerignore`
  - `infrastructure/docker/api.Dockerfile`
  - `infrastructure/docker/website.Dockerfile`
  - `infrastructure/docker/portal.Dockerfile`
  - `infrastructure/docker/admin.Dockerfile`
- **Firebase Rules, Indexes & Optional App Hosting Configs:**
  - `infrastructure/firebase/firebase.json` (points to deny-all `firestore.rules`, `storage.rules`, and `firestore.indexes.json`)
  - `infrastructure/firebase/.firebaserc.example` (separate `staging` and `production` aliases)
  - `apps/admin/apphosting.yaml` & `apps/portal/apphosting.yaml` (optional reference configs)
- **Cloudflare Edge Router:**
  - `infrastructure/cloudflare/edge-router/src/worker.ts`
  - `infrastructure/cloudflare/edge-router/wrangler.toml.example`
- **Cloud Run Resource Caps & Cost Safeguards:**
  - `infrastructure/gcp/cloud-run/service-limits.json` (`staging`, `production-lean`, `production-scaled` profiles in `asia-south1`, bounded `maxInstances`, `memory`, `concurrency`, `cpuThrottling: true`)
- **CI/CD Deployment Workflow (Manual Approval Gate, WIF OIDC):**
  - `.github/workflows/deploy.yml` (`workflow_dispatch` only, GitHub Environment protection for `staging` and `production`, keyless Workload Identity Federation, Secret Manager injection, Firebase rules/indexes deployment, `/v1/health` + `/v1/ready` smoke check).

### 5.2 Separate Staging & Production Projects + Least-Privilege IAM

Create two completely isolated GCP/Firebase projects (e.g., `introfinity-saas-staging` and `introfinity-saas-prod`) — never share Firestore databases, Auth tenants, Storage buckets, or secrets between environments.

| Service Account | Purpose | Minimum IAM Roles |
| --- | --- | --- |
| `saas-api-runtime@<project>.iam.gserviceaccount.com` | Cloud Run `saas-api` runtime | `roles/datastore.user`, `roles/firebaseauth.admin`, `roles/storage.objectAdmin` (scoped to app bucket), `roles/secretmanager.secretAccessor` (scoped to API secrets only), `roles/logging.logWriter` |
| `saas-web-runtime@<project>.iam.gserviceaccount.com` | Cloud Run `website`, `portal`, `admin` | `roles/secretmanager.secretAccessor` (scoped to `EDGE_ORIGIN_VERIFY_SECRET` only), `roles/logging.logWriter` (zero Firestore/Storage/Auth admin access) |
| `github-deployer@<project>.iam.gserviceaccount.com` | GitHub Actions WIF deployer | `roles/artifactregistry.writer`, `roles/run.developer`, `roles/iam.serviceAccountUser` (scoped to the 2 runtime SAs), `roles/firebaserules.admin`, `roles/datastore.indexAdmin` |

### 5.3 Secret Management Plan (GCP Secret Manager & Cloudflare Secrets)

- **GCP Secret Manager (per project, bound via `--set-secrets`):**
  - `EDGE_ORIGIN_VERIFY_SECRET` (32+ byte random hex, shared with Cloudflare Worker secret)
  - `EMAIL_PROVIDER_API_KEY` (Resend API key)
  - `CDN_PURGE_API_TOKEN` (Cloudflare zone-scoped `Cache Purge` API token only)
  - `CDN_PURGE_ZONE_ID` (Cloudflare Zone ID)
- **Non-secret build/runtime vars:** `APP_ENV`, `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `PLATFORM_BASE_DOMAIN=introfinity.com`, `PLATFORM_PARENT_DOMAIN=introfinity.com`, `PLATFORM_MARKETING_ORIGIN=https://saas.introfinity.com`, `EMAIL_PROVIDER=resend`, `EMAIL_DELIVERY_ENABLED=true`, `TRUST_CLOUDFLARE_CONNECTING_IP=true`, `NEXT_PUBLIC_*` public Firebase web config.

### 5.4 Monitoring, Alerts, Billing Safeguards & Backup/DR Procedures

1. **Structured Logging & Alerting (Cloud Monitoring):**
   - `apps/api` emits single-line JSON logs with `requestId`, redacted paths, `statusCode`, and `durationMs`.
   - Configure Cloud Monitoring log-based alerts for:
     - HTTP `5xx` rate > 1% over 5 minutes (`saas-api` / `saas-website`)
     - `origin_protection_rejected` spike (potential direct-origin bypass probe)
     - Cloud Run container instance count hitting `maxInstances`
     - Uptime checks every 5 minutes against `https://api.introfinity.com/v1/health` and `https://saas.introfinity.com`
2. **Billing Alerts & Expenditure Safeguards:**
   - Hard `maxInstances` caps in `service-limits.json` (`staging: 1–2`, `production-lean: 2–3`, `production-scaled: 2–8`) prevent runaway autoscaling bills.
   - GCP Budget Alerts at **50%, 80%, 100%, and 120%** of monthly target budget (e.g., `$15/mo` during staging/pilot, `$50/mo` at 10 gyms, `$150/mo` at 50 gyms, `$300/mo` at 100 gyms) with email + Pub/Sub notification.
   - Cloudflare Rate Limiting / Bot Fight Mode (free tier) + API `BoundedRateLimiter` protect Firestore from abusive scraping.
3. **Firestore PITR, Scheduled Backups & Storage Recovery:**
   - **Firestore PITR:** Enable Point-in-Time Recovery (7-day granularity) on production Firestore (`gcloud firestore databases update --database=(default) --enable-pitr`).
   - **Firestore Scheduled Backups:** Configure daily managed Firestore backups with 14-day retention and weekly backups with 90-day retention (`gcloud firestore backups schedules create --recurrence=daily --retention=14d` and `--recurrence=weekly --retention=13w`).
   - **Firebase Storage Recovery:** Enable Object Versioning + 30-day Soft Delete on the production Storage bucket, with a lifecycle rule deleting noncurrent object versions after 30 days to cap storage spend.
4. **Deployment Rollback & Operator MFA Recovery Runbook:**
   - **Instant Cloud Run Rollback (<60 seconds):**
     ```bash
     gcloud run services update-traffic saas-api \
       --region=asia-south1 \
       --to-revisions=<PREVIOUS_REVISION>=100
     ```
   - **Firestore Restore (PITR or Backup):** Restore into a new database ID (`gcloud firestore databases restore`), verify row counts & financial reconciliation via `/v1/tenants/:id/billing/reconciliation`, then cut over.
   - **Operator MFA Recovery (Lost Authenticator Device):** Maintain **at least 2 active TOTP-enrolled platform admins** at all times. If an operator loses their device, a second verified platform admin verifies identity out-of-band, revokes sessions via `POST /v1/platform/admins/:uid/revoke-sessions`, un-enrolls the lost TOTP factor in Firebase Identity Platform console, and the operator re-enrolls via the `apps/admin` MFA Enrollment Dialog.

---

## 6. Revised Monthly Cost Assessment (1, 10, 50, and 100 Gyms)

### 6.1 Explicitly Separating Measured vs. Estimated Inputs

| Metric | Category | Basis / Value |
| --- | --- | --- |
| Portal dashboard reads (40 customers, 2 branches) | **Measured** | `433 reads` after Phase 8D (down from `902 reads`, −52.0%) |
| Single-branch reconciliation reads (1 of 2 branches) | **Measured** | `152 reads` after Phase 8D (down from `292 reads`, −47.9%) |
| Single-customer reconciliation reads (1 of 40) | **Measured** | `19 reads` after Phase 8D (down from `292 reads`, −93.5%) |
| `GET /v1/me` reads & transactions | **Measured** | `6 reads, 0 transactions` (down from 1 transaction) |
| Public website snapshot read (cold / warm) | **Measured** | `2 reads` cold / `0 reads` warm (30s cache) |
| Scaling factor to 600 customers/gym | **Estimated** | 15× document cardinality → ~4,800 reads/dashboard load; ~5 loads/day (post TanStack Query optimization) + ~250K CRUD + ~28.5K customer/public = **~1.0M Firestore reads / gym / month** (planning range: 1.0M–1.5M) |
| Firestore writes per 600-customer gym | **Estimated** | **~20,000 writes / gym / month** (~200 enrollments/renewals + ~250 payments + inquiries/audits) |
| Firestore data size per 600-customer gym | **Estimated** | **~35 MB / gym** (customers, memberships, invoices, ledger, audit) |
| Firebase Storage per 600-customer gym | **Estimated** | **~125 MB / gym** (600 member avatars + website gallery + receipts) |
| Cloud Run requests per gym | **Estimated** | **~35,000 origin requests / gym / month** (after Cloudflare CDN absorbs ~85% of public site/media traffic) |
| Customer portal MAU ratio | **Estimated** | **25% MAU** (~150 MAUs/gym → 15,000 MAUs at 100 gyms); **60,000 MAU ceiling** modeled separately below |
| Transactional emails per gym | **Estimated** | **~80–150 emails / gym / month** (staff invites, portal links, password resets, optional receipts) |

### 6.2 Regional Pricing & Free-Tier Restrictions (`asia-south1` Mumbai)

- **Firestore (`asia-south1`):** Free tier = 50K reads/day (~1.5M/mo), 20K writes/day (~600K/mo), 1 GiB storage. Overage = **`$0.036`/100K reads**, **`$0.108`/100K writes**, **`$0.18`/GiB-mo storage** (+ `$0.18`/GiB-mo for 7-day PITR), **`$0.036`/GiB-mo** managed backup storage.
- **Cloud Run (`asia-south1`):** Free tier = 2M req/mo, 180K vCPU-s/mo, 360K GiB-s/mo (**shared across billing account**). Overage = `$0.40`/1M req, `$0.000024`/vCPU-s, `$0.0000025`/GiB-s. **`asia-south1` internet egress is NOT free** (~`$0.12`/GiB).
- **Cloud Storage / Firebase Storage (`asia-south1`):** **The 5 GB Always Free tier is US-regions only (`us-central1`/`us-east1`/`us-west1`), so `asia-south1` bills from byte 1** at `$0.020`/GiB-mo storage + `$0.12`/GiB egress (mitigated by Cloudflare CDN caching immutable versioned media).
- **Identity Platform (Firebase Auth + TOTP MFA):** **50,000 MAUs FREE**; `$0.0055`/MAU above 50,000. TOTP MFA costs **$0** (no SMS charges).
- **Cloudflare:** Free plan (`$0/mo`) includes DNS, Universal SSL (`*.introfinity.com`), CDN, and **100 free custom hostnames** (Cloudflare for SaaS). Workers Free = 100K req/day; Workers Paid = **`$5/mo`** (10M req/mo) when exceeding 100K req/day.
- **Resend:** Free = 3,000 emails/mo (100/day cap); Pro = **`$20/mo`** (50,000 emails/mo).

### 6.3 Monthly Infrastructure Cost Breakdown (USD / Month)

| Cost Line Item | 1 Gym (600 members) | 10 Gyms (6,000 members) | 50 Gyms (30,000 members) | 100 Gyms (60,000 members) |
| --- | --- | --- | --- | --- |
| **Profile** | `production-lean` (`min=0`) | `production-lean` (`min=0`) | `production-scaled` (`min=1` API) | `production-scaled` (`min=1` API+Web) |
| **Cloud Run Compute** (all 4 apps, `asia-south1`) | `$0.00` *(within free tier)* | `$0.00–$1.50` *(mostly free tier)* | `$16.50` *(1 warm API + usage)* | `$30.00` *(1 warm API + 1 warm Web + usage)* |
| **Origin Bandwidth / Egress** (API + Storage behind Cloudflare) | `$0.15` *(~1 GB)* | `$1.20` *(~10 GB)* | `$6.00` *(~50 GB)* | `$12.00` *(~100 GB)* |
| **Firestore Reads & Writes** (`~1.0M R / 20K W` per gym) | `$0.00` *(within 1.5M/mo free)* | `$3.06` *(8.5M paid R)* | `$17.90` *(48.5M paid R + 400K W)* | `$36.97` *(98.5M paid R + 1.4M W)* |
| **Firestore Storage + 7-day PITR + Scheduled Backups** | `$0.05` *(~35 MB)* | `$0.30` *(~350 MB)* | `$1.10` *(~1.75 GB)* | `$2.30` *(~3.5 GB)* |
| **Firebase Storage (`asia-south1`, no US free tier)** | `$0.05` *(~125 MB)* | `$0.15` *(~1.25 GB)* | `$0.50` *(~6.25 GB)* | `$1.00` *(~12.5 GB)* |
| **Identity Platform (Auth + TOTP MFA)** | `$0.00` *(~150 MAU)* | `$0.00` *(~1,500 MAU)* | `$0.00` *(~7,500 MAU)* | `$0.00` *(~15,000 MAU; <50K free)* |
| **Cloudflare (DNS, CDN, Wildcard SSL, Edge Worker, SaaS)** | `$0.00` *(Free tier)* | `$0.00` *(Free tier)* | `$5.00` *(Workers Paid)* | `$5.00` *(Workers Paid; ≤100 domains free)* |
| **Resend (Transactional Email)** | `$0.00` *(Free: 3K/mo)* | `$0.00` *(Free: ~1.2K/mo)* | `$20.00` *(Pro: 50K/mo)* | `$20.00` *(Pro: 50K/mo)* |
| **Fixed Infra (Artifact Registry + Secret Manager + Logging)** | `$0.75` | `$0.85` | `$1.25` | `$1.50` |
| **Staging Project** (`min=0`, light QA traffic) | `$0.75` | `$0.75` | `$1.00` | `$1.00` |
| **Estimated Monthly Total (Expected)** | **`~$1.75 / mo`** | **`~$6.30–$7.80 / mo`** | **`~$69.25 / mo`** | **`~$109.77 / mo`** |
| **Per-Gym Infrastructure Cost** | `$1.75 / gym` | `$0.78 / gym` | `$1.39 / gym` | `$1.10 / gym` |

**Sensitivity & Upper-Bound Notes:**
1. **Heavy reporting / 1.5× Firestore read load:** Adds ~$1.80/mo at 10 gyms, ~$9/mo at 50 gyms, and ~$18/mo at 100 gyms.
2. **100% Customer Portal MAU ceiling at 100 gyms (60,000 active logins/mo):** Exceeds the 50,000 free Identity Platform MAU tier by 10,000 MAUs (`+$55/mo`), bringing 100-gym total to `~$165/mo` (`$1.65/gym`).
3. **Custom domains > 100 tenants:** Cloudflare for SaaS charges `$0.10`/custom hostname/month beyond the first 100 free hostnames.
4. **Excluded fixed corporate cost:** Annual `introfinity.com` domain renewal (~$12/year).

---

## 7. Local Verification Summary & Outstanding Cloud-Dependent Checks

### 7.1 Verified Locally (Completed)

- `pnpm format:check` — passed
- `pnpm lint` — passed (0 errors, 0 warnings across all apps & packages)
- `pnpm typecheck` — passed across all 6 workspace packages/apps
- `pnpm build` — passed, generating standalone Next.js 16.5.3 servers (`apps/admin`, `apps/portal`, `apps/website`) and compiled NestJS API (`apps/api/dist/main.js`)
- `pnpm test` — **157/157** API unit/policy/architecture/security tests + `packages/ui` security-header tests passed
- `pnpm test:integration` — **107/107** Firebase Emulator integration tests passed (including new Phase 8D `OriginProtectionMiddleware` and `GET/PATCH /v1/me` session revocation tests)
- `pnpm openapi:export` — passed
- `test/benchmark-phase-8d.ts` — executed and recorded measured before/after Firestore read deltas

### 7.2 Outstanding Cloud-Dependent Verifications (Blocked Until Owner Approval)

The following steps require live cloud credentials/billing and were **intentionally NOT executed**:

1. Provision separate GCP/Firebase projects (`staging` and `production`) in `asia-south1`, upgrade Auth to Identity Platform, and enable TOTP MFA.
2. Configure GCP Workload Identity Federation pools/providers for GitHub Actions and create least-privilege service accounts + Secret Manager secrets.
3. Deploy Firestore rules, Firestore indexes, Storage rules, PITR, scheduled daily/weekly Firestore backups, and Storage soft-delete/versioning.
4. Build and push container images to Artifact Registry and deploy all 4 Cloud Run services to `staging` first.
5. Configure Cloudflare DNS records (`saas`, `admin`, `portal`, `api`, `*` on `introfinity.com`), Cloudflare Worker edge router with `EDGE_ORIGIN_VERIFY_SECRET`, and Cloudflare for SaaS fallback origin.
6. Verify direct `*.run.app` requests without `X-Edge-Origin-Secret` return `403`, while `introfinity.com` and `www.introfinity.com` stay completely isolated.
7. Configure Resend domain DNS records (`SPF`, `DKIM`, `DMARC`) and validate live transactional email delivery + live Cloudflare cache purge on staging.
8. Perform end-to-end staging operator TOTP MFA enrollment, sign-in challenge, and second-admin recovery drill, plus Cloud Run revision rollback drill and GCP billing alert confirmation.
