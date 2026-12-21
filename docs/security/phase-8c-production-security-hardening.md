# Phase 8C — Production Security & Authentication Hardening

This document records the security and authentication controls implemented and locally verified in Phase 8C, alongside the infrastructure-dependent controls that must be validated in staging before production cutover.

---

## 1. Authentication & Session Controls

### Platform Administrator MFA, Verified Email & Fresh Authentication
- **TOTP MFA Policy (`apps/api/src/foundation/identity/auth-policy.ts`, `platform-auth.guard.ts`)**:
  - `isPlatformMfaRequired(appEnv)` enforces `sign_in_second_factor === 'totp'` (`MFA_REQUIRED`) for all `/v1/platform/*` endpoints in `staging` and `production`.
  - `isPlatformEmailVerificationRequired(appEnv)` enforces `email_verified === true` (`EMAIL_VERIFICATION_REQUIRED`) in `staging` and `production`.
  - `GET /v1/platform/me` reports `mfaRequired`, `mfaVerified`, `emailVerified`, `enrolledSecondFactors`, `authTime`, and `freshAuthExpiresAt`.
  - `apps/admin/src/components/admin-shell.tsx` surfaces explicit operator guidance for `MFA_REQUIRED` (TOTP enrollment/recovery) and `EMAIL_VERIFICATION_REQUIRED`.
- **Fresh Authentication (`@RequireFreshAuth()`)**:
  - Sensitive platform mutations (`POST /v1/platform/admins`, `DELETE /v1/platform/admins/:uid`, `POST /v1/platform/admins/:uid/revoke-sessions`, tenant provisioning/lifecycle, recovery invitations) and tenant ownership transfer (`POST /v1/tenants/:tenantId/ownership/transfer`) require `auth_time` within `300s` (`FRESH_AUTH_REQUIRED`).
- **Session Revocation (`apps/api/src/infrastructure/firebase/identity.repository.ts`)**:
  - `POST /v1/me/revoke-sessions` (`@RequireRevocationCheck()`) allows any authenticated user to revoke all active Firebase Auth refresh tokens ("sign out all devices").
  - `POST /v1/platform/admins/:uid/revoke-sessions` (`@RequirePlatformPermission('platform:admins:manage')`, `@RequireFreshAuth()`) revokes another operator's refresh tokens and writes an append-only `platformAuditLogs` event (`platform_admin.sessions_revoked`).
  - `DELETE /v1/platform/admins/:uid` revokes both the `platformAdmins/{uid}` record AND Firebase Auth refresh tokens immediately after transaction commit.
  - Sensitive endpoints carry `@RequireRevocationCheck()` (`verifyIdToken(token, true)`).

### Invitations, Ownership Transfer & Customer Account Linking
- Single-use SHA-256 hashed invitation tokens (`invitationTokens/{tokenHash}`), never logged or returned after issuance.
- Enforced expiration (`expiresAt`), explicit revocation (`POST /v1/tenants/:tenantId/invitations/:invitationId/revoke`), verified email matching, and uniform anti-enumeration `403` denial for revoked/expired/mismatched tokens.
- Transactional owner bootstrap, owner recovery, ownership transfer (requiring fresh auth + preserving `activeOwnerCount >= 1`), and customer account linking (`POST /v1/customer-links/accept`) with strict non-escalation (linked customers can only read `/v1/tenants/:tenantId/customers/me*` and are denied staff, platform, and cross-tenant endpoints).

### Configurable Transactional Email Provider (`NotificationPort`)
- **Templates (`apps/api/src/infrastructure/notifications/transactional-email-templates.ts`)**:
  - Covers all 5 invitation kinds (`owner_bootstrap`, `owner_recovery`, `staff`, `ownership_transfer`, `customer_link`) plus generic notification emails.
  - Derives portal acceptance URLs from `env.domainConfig.portalOrigin` (zero hardcoded URLs) and HTML-escapes all untrusted values.
- **Provider Adapter (`apps/api/src/infrastructure/notifications/transactional-email.adapter.ts`)**:
  - Configurable via `EMAIL_PROVIDER` (`local` | `disabled` | `resend` | `postmark` | `webhook`), `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO`, `EMAIL_PROVIDER_API_KEY`, and `EMAIL_PROVIDER_ENDPOINT`.
  - Dispatched behind `NOTIFICATION_PORT` via `NotificationDispatcherAdapter`, preserving `LocalNotificationAdapter` untouched for local/emulator development and all existing test suites.
  - Fail-closed startup guards in `apps/api/src/config/env.ts`:
    - `local` / `test` reject external providers (`resend`, `postmark`, `webhook`) so local dev/CI can never accidentally trigger real email delivery.
    - `staging` / `production` reject `EMAIL_PROVIDER=local`.
    - `disabled` fails closed with `503 NOTIFICATION_PROVIDER_UNCONFIGURED` on invitations and `suppressed_provider_disabled` on notifications.
    - `whatsapp_automated` remains `suppressed_provider_disabled` pending explicit future approval.

---

## 2. Application Security Controls

### Security Headers (CSP, HSTS, Anti-Framing, MIME, Referrer, Permissions)
- **Next.js Apps (`packages/ui/src/security-headers.ts` wired into `apps/website/next.config.ts`, `apps/portal/next.config.ts`, `apps/admin/next.config.ts`)**:
  - `poweredByHeader: false` across all three apps.
  - `Content-Security-Policy` tailored per app surface (`website` omits Firebase Auth connect origins; `portal` and `admin` allow Firebase Identity Toolkit/SecureToken + configured `apiOrigin`; `frame-ancestors 'none'`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `upgrade-insecure-requests` on HTTPS production).
  - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy` (disabling camera/mic/geolocation/payment/interest-cohort).
  - `Referrer-Policy`: `no-referrer` on `admin`, `strict-origin-when-cross-origin` on `website` and `portal`.
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` enabled strictly when `NODE_ENV === 'production'` and `topology.protocol === 'https'`.
- **NestJS API (`apps/api/src/common/security-headers.middleware.ts`, `apps/api/src/config/security-policy.ts`, `apps/api/src/create-app.ts`)**:
  - `expressInstance.disable('x-powered-by')`.
  - Sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, strict API `Content-Security-Policy`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: cross-origin` exclusively for `/v1/public/sites/:slug/media/:slot` (and `same-site` everywhere else), plus `Strict-Transport-Security` in `staging`/`production`.

### Rate Limiting, Abuse Protection & Trusted Proxy Headers
- **Trusted Proxy (`apps/api/src/create-app.ts`, `apps/api/src/config/env.ts`)**:
  - `TRUST_PROXY_HOPS` configures Express `trust proxy` (`0` in local/test so spoofed `X-Forwarded-For` headers are ignored; defaults to `1` in staging/production behind a single reverse proxy/load balancer).
- **Tiered Bounded Rate Limiter (`apps/api/src/common/rate-limit.middleware.ts`, `BoundedRateLimiter`)**:
  - Bounded in-memory LRU bucket map (`maxKeys = 20,000`) preventing memory exhaustion under IP-spray attacks.
  - Three configurable tiers: `RATE_LIMIT_SENSITIVE_AUTH_RPM` (default `60` — invitation/customer-link acceptance, session revocation, platform admin management, public inquiries, custom-domain verification), `RATE_LIMIT_PUBLIC_SITE_RPM` (default `600` — `/v1/public/sites/*`), and `RATE_LIMIT_DEFAULT_API_RPM` (default `1200`).
  - Exempts `OPTIONS` preflights and `/v1/health` liveness probes; emits `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, and `429 RATE_LIMITED` with `Retry-After`.
  - Cannot be disabled (`RATE_LIMIT_ENABLED=false`) in `staging` or `production`.

### Custom-Domain Ownership Verification Before Activation
- **DNS TXT Challenge (`apps/api/src/config/security-policy.ts`, `apps/api/src/infrastructure/dns/dns-txt-resolver.service.ts`, `website.repository.ts`, `public-website-snapshot.service.ts`)**:
  - Configuring or changing a tenant `customDomain` generates a 128-bit random token (`_saas-verify.<domain>` -> `saas-site-verify=<hex>`), sets `customDomainVerification.status = 'pending'`, and records `verified: false` in `publicWebsiteDomains/{domain}`.
  - `POST /v1/tenants/:tenantId/website/custom-domain/verify` (`@RequireTenantPermission('tenant:website:write')`, `@RequireRevocationCheck()`) resolves DNS TXT records via injectable `DnsTxtResolver` (5s timeout), verifies exact match, updates `websiteConfig/default`, `websiteConfig/published`, and `publicWebsiteDomains/{domain}`, invalidates `domainCache`, and writes tenant audit logs (`tenant.website.custom_domain_verified` / `custom_domain_verification_failed`).
  - When `CUSTOM_DOMAIN_VERIFICATION_REQUIRED=true` (mandatory and non-disableable in `staging` and `production`), `resolvePublishedCustomDomain` and `isPublishedCustomDomain` (including public-site CORS) refuse unverified custom domains while keeping `publicWebsiteSnapshots/{tenantSlug}` single-document read performance completely untouched.
  - Portal UI (`apps/portal/src/app/t/[tenantId]/website/page.tsx`) displays the verification status badge, TXT host/value instructions, and **Verify Domain** action.

### Security Architecture & Privacy Review
- **Firestore & Storage Rules (`infrastructure/emulator/firestore.rules`, `infrastructure/emulator/storage.rules`)**: Verified default-deny (`allow read, write: if false;`); all data access is mediated through the NestJS API via Firebase Admin SDK.
- **CORS & Redirects**: Strict allowlist on platform/auth/tenant routes (`apps/api/src/create-app.ts`), public-site CORS scoped strictly to `/v1/public/sites/*` with verified custom domains; `sanitizeRelativeNextPath` in `@saas/ui/domain-config` blocks external/protocol-relative open redirects.
- **Secrets, Logging & PII (`apps/api/src/common/request-context.middleware.ts`, `apps/api/src/common/logger.ts`)**:
  - HTTP request logs strip query strings so query-parameter tokens or PII are never persisted.
  - `redactForLog` redacts JWTs, Bearer tokens, inline emails, and sensitive keys (`rawToken`, `idToken`, `refreshToken`, `accessToken`, `apiKey`, `clientSecret`, `email`, `phone`, `whatsappNumber`, `address`, `txtValue`, `passphrase`, `privateKey`, `smtpPass`, `cookie`, `set-cookie`, `session`).
  - Repository static test (`apps/api/test/architecture-and-security.test.ts`) confirms no tracked secrets, service-account JSON keys, or real `.env` files exist.

---

## 3. Locally Verified vs. Staging Infrastructure Requirements

| Control Area | Locally Verified (Automated / Emulator) | Requires Staging / Production Infrastructure |
| --- | --- | --- |
| Platform MFA & Verified Email Policy | Unit tests (`auth-policy.test.ts`, `security-hardening-policy.test.ts`) verify `MFA_REQUIRED` (`totp` only), `EMAIL_VERIFICATION_REQUIRED`, and `FRESH_AUTH_REQUIRED` in `staging`/`production`. | Real Firebase Identity Platform TOTP MFA enrollment, QR provisioning, recovery runbook, and live ID token `firebase.sign_in_second_factor = 'totp'` claim verification (Auth Emulator does not emit real TOTP MFA claims). |
| Session Revocation | Emulator integration test (`security-hardening.integration.test.ts`) verifies `POST /v1/me/revoke-sessions`, `POST /v1/platform/admins/:uid/revoke-sessions`, and `DELETE /v1/platform/admins/:uid` invalidate active ID tokens (`401`). | Multi-device browser sign-out UX verification against live Firebase Auth refresh tokens. |
| Invitations, Ownership Transfer & Customer Linking | Emulator integration tests (`security-hardening.integration.test.ts`, `tenant-provisioning-and-lifecycle.integration.test.ts`, `customers-and-portal.integration.test.ts`) verify expiration, revocation, transfer invariants, and strict customer non-escalation. | End-to-end delivery and link click-through via live transactional email provider. |
| Transactional Email Provider | Unit tests verify template rendering, HTML escaping, fail-closed `disabled`/local guards, and `resend`/`postmark`/`webhook` HTTP request payloads using mocked transport (`0` external calls). | Provisioning real provider credentials in Secret Manager, sender domain DNS records (SPF, DKIM, DMARC), bounce/complaint monitoring, and live staging delivery test. |
| Security Headers (CSP, HSTS, Framing, MIME, Referrer) | Unit tests (`security-hardening-policy.test.ts`, `packages/ui/test/security-headers.test.ts`), API integration tests, and live HTTP header probes on built Next.js servers (`website`, `portal`, `admin`). | Edge TLS termination, live HTTPS HSTS header verification, and browser DevTools CSP violation check on staging domains. |
| Rate Limiting & Trusted Proxy | Unit tests (`BoundedRateLimiter`) and API integration test verifying `429 RATE_LIMITED`, `Retry-After`, `RateLimit-*` headers, and `/v1/health` exemption. | Edge WAF / Cloud Armor / CDN rate limiting for distributed multi-instance API replicas, plus verifying `TRUST_PROXY_HOPS` matches the exact reverse-proxy hop count in staging. |
| Custom-Domain Ownership Verification | Emulator integration test with `CUSTOM_DOMAIN_VERIFICATION_REQUIRED=true` and mocked `DnsTxtResolver` verifies pending -> failed lookup -> verified -> resolution & CORS activation and cross-tenant `403` denial. | Real public DNS TXT propagation test, ingress/load-balancer custom-domain routing, and automated TLS certificate provisioning (e.g., Google-managed certs / Cloudflare for SaaS). |
| Firestore & Storage Rules + Secret Handling | Default-deny emulator rules verified (`emulator-rules.integration.test.ts`), static secret scan (`architecture-and-security.test.ts`), PII/query log redaction unit tests. | Deploying `firestore.rules` and `storage.rules` to staging/production Firebase projects, IAM least-privilege service accounts, Secret Manager rotation, and Cloud Logging sink retention/PII audit. |
