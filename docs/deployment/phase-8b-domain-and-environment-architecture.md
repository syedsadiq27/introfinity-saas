# Phase 8B — Domain Architecture & Environment Configuration

**Status:** Ready for Gate 8B Owner Review (Verified Locally Across All 4 Apps)  
**Date:** 2026-12-21  
**Provisioning / DNS Changes / Production Deployment:** **NONE** — No paid infrastructure, DNS edits, or production deployment performed.

---

## 1. Configurable Domain Topology (Zero Hardcoded Production URLs)

All four applications (`apps/api`, `apps/website`, `apps/portal`, `apps/admin`) derive every surface origin, tenant subdomain, portal entry point, and strict CORS allowlist from centralized domain policy modules (`apps/api/src/config/domain-policy.ts` and `packages/ui/src/domain-config.ts`).

Switching between direct root hosting (`PLATFORM_BASE_DOMAIN=introfinity.com`) and a dedicated SaaS namespace (`PLATFORM_BASE_DOMAIN=saas.introfinity.com` with `PLATFORM_PARENT_DOMAIN=introfinity.com`) requires **environment configuration changes only** — zero code changes.

| Surface | Derived Formula | Topology A (`PLATFORM_BASE_DOMAIN=introfinity.com`) | Topology B (`PLATFORM_BASE_DOMAIN=saas.introfinity.com`, `PLATFORM_PARENT_DOMAIN=introfinity.com`) | Local Development (Unset) |
| --- | --- | --- | --- | --- |
| **Parent Company** | `PLATFORM_PARENT_DOMAIN` | Shared with SaaS marketing or overridden via `PLATFORM_MARKETING_ORIGIN` | `https://introfinity.com` (+ `www.introfinity.com`) **strictly reserved; never resolves as tenant** | `localhost` |
| **SaaS Marketing** | `{protocol}://{PLATFORM_BASE_DOMAIN}` | `https://introfinity.com` | `https://saas.introfinity.com` (`www.saas.introfinity.com` → `308` canonical redirect) | `http://localhost:3000` |
| **Platform Admin** | `{protocol}://admin.{PLATFORM_BASE_DOMAIN}` | `https://admin.introfinity.com` | `https://admin.saas.introfinity.com` | `http://localhost:3003` |
| **Operations & Member Portal** | `{protocol}://portal.{PLATFORM_BASE_DOMAIN}` | `https://portal.introfinity.com` | `https://portal.saas.introfinity.com` | `http://localhost:3002` |
| **Tenant Portal Entry** | `{portalOrigin}/enter/{tenantSlug}` | `https://portal.introfinity.com/enter/{tenantSlug}` | `https://portal.saas.introfinity.com/enter/{tenantSlug}` | `http://localhost:3002/enter/{tenantSlug}` |
| **Backend API** | `{protocol}://api.{PLATFORM_BASE_DOMAIN}` | `https://api.introfinity.com` | `https://api.saas.introfinity.com` | `http://localhost:3001` |
| **Tenant Public Website (Subdomain)** | `{protocol}://{tenantSlug}.{PLATFORM_TENANT_SUBDOMAIN_BASE}` | `https://{tenantSlug}.introfinity.com` | `https://{tenantSlug}.saas.introfinity.com` | `http://localhost:3000/sites/{tenantSlug}` or `http://{tenantSlug}.localhost:3000` |
| **Tenant Public Website (Custom Domain)** | Verified tenant-owned FQDN | `https://www.fitnfast.in` | `https://www.fitnfast.in` | Resolved via `/v1/public/sites/resolve?host=...` |

Optional per-service origin overrides (`PLATFORM_MARKETING_ORIGIN`, `PLATFORM_ADMIN_ORIGIN`, `PLATFORM_PORTAL_ORIGIN`, `PLATFORM_API_ORIGIN`, `PLATFORM_TENANT_SUBDOMAIN_BASE`, `PLATFORM_EXTRA_RESERVED_SUBDOMAINS`) allow staged rollouts (for example, pointing `staging.saas.introfinity.com` or keeping `introfinity.com` for the parent company while running product marketing on `saas.introfinity.com`).

---

## 2. Security Boundaries, Hostname Isolation & Origin Enforcement

### 2.1 Reserved Subdomain Validation
- Tenant slugs (`POST /v1/platform/tenants`) must be DNS-label compliant (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, 2–63 chars) and not in the reserved catalog (`www`, `admin`, `portal`, `api`, `app`, `saas`, `platform`, `auth`, `login`, `sso`, `mail`, `smtp`, `cdn`, `static`, `assets`, `media`, `status`, `docs`, `help`, `support`, `billing`, `checkout`, `webhooks`, `dev`, `staging`, `prod`, `test`, `demo`, `sandbox`, `local`, `localhost`, etc.).
- Non-TLD labels from `PLATFORM_BASE_DOMAIN`, `PLATFORM_PARENT_DOMAIN`, and `PLATFORM_TENANT_SUBDOMAIN_BASE` (for example `introfinity` and `saas`) plus `PLATFORM_EXTRA_RESERVED_SUBDOMAINS` are dynamically reserved at runtime without hardcoding brand names in application code.
- Tenant custom domains (`PUT /v1/tenants/:tenantId/website`) reject malformed hostnames, IPv4/IPv6 literals, `localhost`, `.local`/`.internal`/`.invalid` TLDs, and any hostname equal to or a subdomain of `PLATFORM_BASE_DOMAIN`, `PLATFORM_TENANT_SUBDOMAIN_BASE`, or `PLATFORM_PARENT_DOMAIN`. Valid tenant-owned apex and `www` domains (e.g., `fitnfast.in`, `www.fitnfast.in`) remain allowed.

### 2.2 Safe Hostname Resolution & Tenant Isolation (`apps/website/src/proxy.ts`)
- Incoming `X-Forwarded-Host` / `Host` headers are sanitized by `parseRequestHostHeader`: control characters/CRLF, whitespace, `@`, `/`, `\`, `?`, `#`, invalid ports, double dots, and non-local IP literals are rejected immediately.
- Host classification is deterministic:
  1. `localhost` / `127.0.0.1` / `0.0.0.0` / `website`: preserves local marketing `/` and path-based `/sites/{tenantSlug}`.
  2. `{tenantSlug}.localhost` (non-production only): rewrites `/` to `/sites/{tenantSlug}` for local subdomain verification; blocks reserved labels (`admin.localhost`, `portal.localhost`, `api.localhost`).
  3. `PLATFORM_BASE_DOMAIN`: serves SaaS marketing `/` and path-based `/sites/{tenantSlug}`.
  4. `www.{PLATFORM_BASE_DOMAIN}`: `308` canonical redirect to `{marketingOrigin}{sanitizedPath}`.
  5. `PLATFORM_PARENT_DOMAIN` / `www.{PLATFORM_PARENT_DOMAIN}` (when distinct from `PLATFORM_BASE_DOMAIN`) and any reserved or nested subdomain (`admin.*`, `portal.*`, `api.*`, `a.b.*`): immediately rewrites to `/sites/__domain-unavailable__` (`404`) with **zero Firestore reads**.
  6. `{tenantSlug}.{PLATFORM_TENANT_SUBDOMAIN_BASE}`: rewrites `/` directly to `/sites/{tenantSlug}` (uses precomputed `publicWebsiteSnapshots/{tenantSlug}` with zero custom-domain lookup). Cross-tenant path traversal (`/sites/{otherTenantSlug}`) on any tenant subdomain or custom domain is blocked with `404`.
  7. Any other valid public hostname: resolves via `GET /v1/public/sites/resolve?host=...` backed by `publicWebsiteDomains/{host}` + bounded TTL cache; unverified or unpublished domains return `404`.

### 2.3 Strict Route-Aware CORS (`apps/api/src/create-app.ts`)
- **Authenticated & Platform APIs (`/v1/me`, `/v1/tenants/*`, `/v1/platform/*`, `/v1/invitations/*`, `/v1/public/platform/*`)**: strictly limited to `env.corsOrigins` (derived `marketing`, `admin`, `portal` origins + explicit HTTPS `CORS_ORIGINS`). Wildcard `*`, HTTP origins, and loopback origins are rejected at startup in `staging` and `production`. Tenant subdomains and custom domains are **never** allowed cross-origin on authenticated APIs.
- **Public Tenant Site APIs (`/v1/public/sites/*`)**: allow `env.corsOrigins`, valid non-reserved `{tenantSlug}.{tenantSubdomainBase}` origins, and verified published tenant custom domain origins (checked via `PublicWebsiteSnapshotService.isPublishedCustomDomain` using the bounded domain cache). Arbitrary origins and reserved subdomains are rejected.
- `credentials: false` across all API routes (Firebase Bearer token auth only; no ambient cookies).

### 2.4 Host-Independent Server Authorization & Open-Redirect Defense
- `FirebaseAuthGuard`, `PlatformAuthGuard`, and `TenantContextGuard` derive authorization exclusively from verified Firebase ID tokens, `platformAdmins/{uid}`, and `tenants/{tenantId}/memberships/{uid}`. `Host`, `X-Forwarded-Host`, `Origin`, and `Referer` are **never** used for authorization.
- Tenant portal entry (`/enter/{tenantSlug}` → `/sign-in?tenant={tenantSlug}&next=/enter/{tenantSlug}`) displays a workspace hint without pre-auth tenant lookup, sanitizes all `next` redirect targets via `sanitizeRedirectPath` (blocking `//evil.com`, `https://evil.com`, `/\evil.com`, `javascript:`, and CRLF), and routes into `/t/{tenantId}` or `/c/{tenantId}` **only** when `GET /v1/me` confirms an active server-verified membership for that tenant.

---

## 3. DNS Record Architecture

### 3.1 Topology B Example (`PLATFORM_BASE_DOMAIN=saas.introfinity.com`, Parent `introfinity.com` Reserved)

| Record Name | Type | Target / Value | Purpose |
| --- | --- | --- | --- |
| `introfinity.com` | `A` / `AAAA` | Parent company website load balancer / hosting IP | Parent corporate website (isolated from SaaS platform) |
| `www.introfinity.com` | `CNAME` | `introfinity.com` | Parent company canonical `www` |
| `saas.introfinity.com` | `A` / `AAAA` or `CNAME` (ALIAS/ANAME) | Edge / Website hosting target (`apps/website`) | SaaS marketing site |
| `www.saas.introfinity.com` | `CNAME` | `saas.introfinity.com` | Redirects `308` → `https://saas.introfinity.com` |
| `admin.saas.introfinity.com` | `CNAME` | Admin hosting target (`apps/admin`) | Platform Admin control plane |
| `portal.saas.introfinity.com` | `CNAME` | Portal hosting target (`apps/portal`) | Operations & Member Portal |
| `api.saas.introfinity.com` | `CNAME` | Cloud Run / Load Balancer target (`apps/api`) | NestJS REST API |
| `*.saas.introfinity.com` | `CNAME` | Edge / Website hosting target (`apps/website`) | Wildcard tenant public websites (`{tenantSlug}.saas.introfinity.com`) |
| `saas.introfinity.com` | `CAA` | `0 issue "pki.goog"` / `0 issue "letsencrypt.org"` / `0 issuewild "letsencrypt.org"` | Restrict certificate issuance to approved CAs |

> **Topology A (`PLATFORM_BASE_DOMAIN=introfinity.com`)**: Replace `saas.introfinity.com` with `introfinity.com` (`admin.introfinity.com`, `portal.introfinity.com`, `api.introfinity.com`, `*.introfinity.com`).

### 3.2 Tenant-Owned Custom Domain Onboarding Flow
For each tenant custom domain (e.g., `www.fitnfast.in` or apex `fitnfast.in`):
1. **Ownership verification TXT record (pre-activation):** `_saas-verify.<tenant-domain> TXT "<verification-token>"` (verified before binding TLS/routing at the edge proxy).
2. **Routing record:**
   - Subdomain (`www.fitnfast.in`): `CNAME www.fitnfast.in -> domains.<PLATFORM_BASE_DOMAIN>` (or hosting custom-domain CNAME target).
   - Apex (`fitnfast.in`): `ALIAS` / `ANAME` / Cloudflare CNAME flattening (or static edge `A`/`AAAA` anycast IPs).
3. **Application record:** Tenant owner saves custom domain in Portal Website Settings (`PUT /v1/tenants/:tenantId/website`) and publishes (`POST /v1/tenants/:tenantId/website/publish`), populating `publicWebsiteDomains/{host}`.

---

## 4. Wildcard SSL / TLS & Custom-Domain Certificate Strategy

1. **Platform & Wildcard Certificates:**
   - Issue managed TLS 1.2+/1.3 certificates covering:
     - Apex / marketing host (`{PLATFORM_BASE_DOMAIN}` and `www.{PLATFORM_BASE_DOMAIN}`)
     - Explicit platform hosts (`admin.{base}`, `portal.{base}`, `api.{base}`)
     - Wildcard tenant websites (`*.{PLATFORM_TENANT_SUBDOMAIN_BASE}`) via DNS-01 ACME challenge (required for wildcard certificates on Google Cloud Certificate Manager / Cloudflare / Vercel / Let's Encrypt).
   - Enforce HTTPS-only (`301`/`308` HTTP→HTTPS redirect) and `Strict-Transport-Security: max-age=31536000; includeSubDomains` at the edge load balancer (do **not** add `preload` until all subdomains including `introfinity.com` are HTTPS-verified).
2. **Tenant Custom Domain Certificates:**
   - Provision automated per-hostname TLS certificates via Cloudflare for SaaS (Custom Hostnames), Google Cloud Certificate Manager (DNS/Load Balancer Authorization), or Vercel/Caddy On-Demand TLS.
   - **On-Demand TLS Ask/Verification Gate:** Edge TLS issuance must verify that `GET {apiOrigin}/v1/public/sites/resolve?host={hostname}` returns `200 OK` (published & active tenant) before issuing a certificate, preventing certificate-issuance abuse against arbitrary domains.

---

## 5. Firebase Authorized Domains & Authentication Boundaries

Configure **Firebase Console → Authentication → Settings → Authorized domains** per environment (staging and production use separate Firebase projects):

### Staging Firebase Project (`<project-staging>`)
- `staging.saas.introfinity.com` (or `staging.introfinity.com`)
- `admin.staging.saas.introfinity.com`
- `portal.staging.saas.introfinity.com`
- `<project-staging>.firebaseapp.com` (default Firebase auth handler)

### Production Firebase Project (`<project-prod>`)
- **Topology B (`saas.introfinity.com`):**
  - `admin.saas.introfinity.com`
  - `portal.saas.introfinity.com`
  - `saas.introfinity.com` (only if auth flows are ever initiated from marketing)
  - `<project-prod>.firebaseapp.com`
- **Topology A (`introfinity.com`):**
  - `admin.introfinity.com`
  - `portal.introfinity.com`
  - `introfinity.com`
  - `<project-prod>.firebaseapp.com`

**Critical Auth Boundary Rules:**
- **Do NOT** add wildcard tenant subdomains (`*.saas.introfinity.com`) or tenant custom domains (`www.fitnfast.in`) to Firebase Authorized Domains. Tenant public sites are strictly unauthenticated public surfaces; clicking **Portal** navigates to `{portalOrigin}/enter/{tenantSlug}` so Firebase Auth runs exclusively on `portal.{base}` (and `admin.{base}` for platform operators).
- **Do NOT** leave `localhost` authorized in the production Firebase project.
- Keep `admin.{base}` and `portal.{base}` as separate Firebase Auth origins with independent browser storage (`IndexedDB`), ensuring operator credentials on `admin.{base}` are isolated from tenant staff/member sessions on `portal.{base}`.

---

## 6. Environment Configuration Templates

> **Security Reminder:** Never commit real `.env.staging` or `.env.production` files to git (`architecture-and-security.test.ts` fails if any `.env*` other than `.env.example` exists in the repo). Inject all values via Cloud Run / Vercel / Secret Manager environment configuration.

### 6.1 Staging — Topology B (`staging.saas.introfinity.com`)

**`apps/api` (Staging)**
```bash
APP_ENV=staging
PORT=8080
FIREBASE_PROJECT_ID=introfinity-saas-staging
PLATFORM_BASE_DOMAIN=staging.saas.introfinity.com
PLATFORM_PARENT_DOMAIN=introfinity.com
PLATFORM_PROTOCOL=https
PLATFORM_EXTRA_RESERVED_SUBDOMAINS=
# Derived automatically:
# - marketingOrigin: https://staging.saas.introfinity.com
# - adminOrigin:     https://admin.staging.saas.introfinity.com
# - portalOrigin:    https://portal.staging.saas.introfinity.com
# - apiOrigin:       https://api.staging.saas.introfinity.com
# - corsOrigins:     marketingOrigin, adminOrigin, portalOrigin
```

**`apps/website`, `apps/portal`, `apps/admin` (Staging)**
```bash
NEXT_PUBLIC_PLATFORM_BASE_DOMAIN=staging.saas.introfinity.com
NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN=introfinity.com
NEXT_PUBLIC_PLATFORM_PROTOCOL=https
INTERNAL_API_BASE_URL=https://api.staging.saas.introfinity.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=introfinity-saas-staging
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=introfinity-saas-staging.firebaseapp.com
NEXT_PUBLIC_FIREBASE_API_KEY=<staging-web-api-key>
```

### 6.2 Production — Topology B (`saas.introfinity.com`, `introfinity.com` Reserved)

**`apps/api` (Production)**
```bash
APP_ENV=production
PORT=8080
FIREBASE_PROJECT_ID=introfinity-saas-prod
PLATFORM_BASE_DOMAIN=saas.introfinity.com
PLATFORM_PARENT_DOMAIN=introfinity.com
PLATFORM_PROTOCOL=https
PLATFORM_EXTRA_RESERVED_SUBDOMAINS=
```

**`apps/website`, `apps/portal`, `apps/admin` (Production)**
```bash
NEXT_PUBLIC_PLATFORM_BASE_DOMAIN=saas.introfinity.com
NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN=introfinity.com
NEXT_PUBLIC_PLATFORM_PROTOCOL=https
INTERNAL_API_BASE_URL=https://api.saas.introfinity.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=introfinity-saas-prod
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=introfinity-saas-prod.firebaseapp.com
NEXT_PUBLIC_FIREBASE_API_KEY=<production-web-api-key>
```

### 6.3 Production — Topology A (`introfinity.com` Direct Root Alternative)

Swap only `PLATFORM_BASE_DOMAIN` / `NEXT_PUBLIC_PLATFORM_BASE_DOMAIN`:
```bash
PLATFORM_BASE_DOMAIN=introfinity.com
PLATFORM_PARENT_DOMAIN=introfinity.com
PLATFORM_PROTOCOL=https

NEXT_PUBLIC_PLATFORM_BASE_DOMAIN=introfinity.com
NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN=introfinity.com
NEXT_PUBLIC_PLATFORM_PROTOCOL=https
INTERNAL_API_BASE_URL=https://api.introfinity.com
```

---

## 7. Localhost Development & `.localhost` Subdomain Verification

Localhost development works out of the box with zero DNS or `/etc/hosts` edits:
- Marketing: `http://localhost:3000/`
- Path-based tenant site: `http://localhost:3000/sites/{tenantSlug}`
- Subdomain tenant site (modern browsers resolve `*.localhost` to `127.0.0.1`): `http://{tenantSlug}.localhost:3000/`
- Portal: `http://localhost:3002` (tenant entry: `http://localhost:3002/enter/{tenantSlug}`)
- Platform Admin: `http://localhost:3003`
- Backend API: `http://localhost:3001/v1`

To verify proxy host handling via `curl`:
```bash
# Local marketing
curl -i http://127.0.0.1:3000/

# Local tenant subdomain fast-path
curl -i -H "Host: fastnfit.localhost:3000" http://127.0.0.1:3000/

# Negative test: reserved subdomain never resolves as tenant
curl -i -H "Host: admin.localhost:3000" http://127.0.0.1:3000/

# Negative test: cross-tenant path traversal blocked on tenant host
curl -i -H "Host: fastnfit.localhost:3000" http://127.0.0.1:3000/sites/other-tenant
```
