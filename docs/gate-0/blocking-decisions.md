# Gate 0 architectural and policy decisions

**Status:** Gate 0 closed (2026-12-19) — all 22 ADRs and Gate 0 policy decisions approved  
**Date:** 2026-12-19

This document records ADR-019 through ADR-022 and the approved Gate 0 policy decisions and amendments. Phase 1 is authorized; subsequent phases remain gated on explicit owner approval.

---

## ADR-019 — API authentication transport, admin MFA, and freshness check

**Status:** Approved  
**Resolves:** API authentication transport, admin MFA policy, and recent-authentication freshness

### Decision

Use Firebase ID tokens as `Authorization: Bearer` credentials on every protected API request.

- Website, admin, and portal obtain ID tokens from Firebase Auth on their own origins.
- The API verifies the token with the Firebase Admin SDK on every request and never trusts caller-supplied UID, tenant ID, role, or email.
- CORS allows only configured frontend origins per environment; CSRF protection is not needed for bearer tokens.
- Token refresh remains in the Firebase client SDK; expired tokens fail as unauthenticated (`401`).
- **Recent authentication freshness check:** Sensitive platform operations (tenant provisioning, suspension/archival, platform admin grant/revoke, owner recovery) and tenant ownership transfer require a fresh authentication:
  ```text
  now - auth_time <= 300 seconds
  ```
  where both `now` (server Unix epoch seconds) and `auth_time` (Firebase ID token claim) are in seconds.
- **Revocation and disabled users:** Run `verifyIdToken(token, true)` on platform routes and sensitive security mutations; run standard `verifyIdToken(token)` plus authoritative Firestore membership-status evaluation on ordinary tenant routes.
- **Platform admin MFA:** Require TOTP MFA for platform admins in staging and production. Local development uses the Dockerized Auth emulator with synthetic users and does not require cloud billing.

### Identity Platform enablement vs. Blaze billing requirements

Identity Platform enablement and Blaze billing are distinct prerequisites:

- **Identity Platform enablement (feature dependency for TOTP MFA):**
  - Base Firebase Authentication does not support MFA. Enabling TOTP MFA requires upgrading Firebase Authentication to **Firebase Authentication with Identity Platform** and requiring verified email addresses on MFA-enrolled accounts.
  - Identity Platform can be enabled on a no-cost **Spark** plan project without a billing instrument, subject to Spark daily active user (DAU) limits (**3,000 DAUs** for Email/Social/Anonymous/Custom; **2 DAUs** for SAML/OIDC).
- **Blaze billing plan (scale & cloud-service dependency):**
  - Separate from Identity Platform enablement, attaching a pay-as-you-go **Blaze** billing account is required to remove Spark DAU limits and to run pay-as-you-go GCP services (such as Cloud Run and Cloud Storage beyond Spark quotas) in staging and production.
  - Under Blaze, Identity Platform switches to Monthly Active User (MAU) billing: **50,000 free MAUs/month** for Tier 1 providers (email, phone, anonymous, social), then **$0.0055/MAU** (50k–100k, scaling down to $0.0025/MAU at 10M+). Tier 2 SAML/OIDC (deferred) includes 50 free MAUs, then $0.015/MAU.
  - **TOTP MFA carries no per-message surcharge** beyond the MAU count (unlike SMS MFA, which is billed per SMS after 10/day).
- **Approval dependency:** Both enabling Identity Platform on a cloud project and attaching Blaze billing require explicit owner approval before staging or production provisioning. Local development uses the Dockerized Auth emulator at $0 with neither enabled.

### Consequences

- API stays stateless across Cloud Run instances (ADR-017).
- Staging/production platform-admin MFA cannot go live until Identity Platform upgrade approval is granted.
- Local/CI tests validate the `firebase.sign_in_second_factor` and `now - auth_time <= 300` checks deterministically without cloud dependencies; staging verifies real TOTP enrollment and claims.

---

## ADR-020 — Invitation acceptance lookup

**Status:** Approved  
**Resolves:** Token-only invitation acceptance versus tenant-scoped invitation documents

### Decision

Keep the invitation source of truth at `tenants/{tenantId}/invitations/{invitationId}`.

Add a global lookup document:

```text
invitationTokenIndex/{tokenHash}
  tenantId
  invitationId
  expiresAt
  status
```

Rules:

- `tokenHash` is a SHA-256 hash of the raw token; the raw token is never stored in Firestore or logs.
- **Production security rule:** Never expose raw invitation tokens in API responses as a production delivery fallback.
- Accepting an invitation requires a verified Firebase identity and the raw token.
- The API hashes the token, looks up `invitationTokenIndex/{tokenHash}`, then loads `tenants/{tenantId}/invitations/{invitationId}`.
- Acceptance rechecks recipient binding, expiry, revocation, single-use status, tenant lifecycle, and authorized scope/role.
- Index writes occur in the same transaction as invitation create, revoke, expire, and accept.
- Clients cannot read or write `invitationTokenIndex`; collection-group queries are not used.

---

## ADR-021 — User tenant discovery reverse index

**Status:** Approved (amended for independent staff/customer coexistence)  
**Resolves:** Listing a user's tenants when memberships live under each tenant

### Decision

Keep `tenants/{tenantId}/memberships/{uid}` (staff) and `tenants/{tenantId}/customers/{customerId}` (customer) as the authoritative sources of truth.

Add a user-scoped discovery index:

```text
users/{uid}/tenantMemberships/{tenantId}
  tenantId
  staff: { status, roleId } | null
  customer: { customerId, status } | null
  updatedAt
```

Rules:

- `/me` lists tenants only from `users/{verifiedUid}/tenantMemberships`.
- **Discovery only:** This reverse index never grants authorization. Every protected operation still evaluates authoritative tenant-side records (`tenants/{tenantId}/memberships/{uid}` for staff operations; `tenants/{tenantId}/customers/{customerId}` for customer self-service), tenant status, subscription status, role permissions, and resource/branch scope.
- **Non-exclusive coexistence:** `staff` and `customer` relationships coexist independently for the same `uid` within the same tenant. Never model staff vs. customer as a mutually exclusive identity enum.
- Writes to staff membership or customer identity links update the corresponding field on `users/{uid}/tenantMemberships/{tenantId}` atomically in the same transaction without overwriting the other relationship.
- Cross-tenant collection-group queries are not used for tenant discovery.

---

## ADR-022 — Greenfield data model, synthetic local seeds, and deferred production cloning

**Status:** Approved (revised)  
**Resolves:** Development data strategy, greenfield schema independence, and role of the existing Fast & Fit application

### Decision

Build a greenfield SaaS platform with an independently designed, tenant-scoped data model. Treat the existing Fast & Fit application strictly as a behavioral and domain reference.

- **Independent greenfield schema:** Design the tenant-scoped Firestore model from SaaS foundation and product requirements without inheriting legacy architectural constraints.
- **Behavioral reference:** Review existing Fast & Fit source code, schema, business rules, and workflows for functional requirements and behavioral parity; separate intended behavior from known legacy defects.
- **Synthetic deterministic local seeds:** Retain the Dockerized Firebase emulator (`infrastructure/emulator`) and use synthetic, deterministic seed data for all local development and integration testing.
- **Migration deferred to Phase 8:** Preserve `tools/legacy-clone` and `docs/migration/local-clone-pipeline.md` for optional Phase 8 migration rehearsal. Do not execute the clone pipeline or require production credentials during Gate 0 or Phases 1–7.
- **Production untouched:** Existing Fast & Fit production application, Firebase resources, and validated business logic remain unmodified.

---

## Approved Gate 0 policy decisions and amendments

### 2. RBAC (Approved with amendments)
- Versioned, backend-defined permission catalog (`domain:resource:action`).
- Tenant-defined custom roles built exclusively from catalog permissions.
- Protected system-managed `owner` role and transactional ownership transfer preserving `activeOwners >= 1`.
- **Paired permission-to-scope delegation invariant:** Permission delegation (creating/editing roles, assigning roles, issuing invitations) must preserve **permission-to-scope associations**: for every `(permission, scope)` pair in a target grant, the actor must hold that permission on that scope (`∀ (p, s) ∈ targetGrants: actorHolds(p, s)`). Independent permission-subset and scope-subset checks are prohibited because they can create unintended permission/scope combinations (e.g., combining permission `P1` from Branch A with Branch B where the actor only holds `P2`). An actor also cannot edit their own role to escalate privileges.

### 3. Customer identity (Approved with amendments)
- Explicit, verified customer linking (staff-initiated invitation or verified claim code; no silent auto-linking on unverified email/phone).
- Staff and customer relationships coexist independently for the same `uid` within the same tenant; avoid mutually exclusive identity types.
- Reverse indexes (`users/{uid}/tenantMemberships/{tenantId}`) are for discovery only and never confer authorization.

### 4. Tenant routing (Approved)
- Path-based tenant selection in the portal (`/t/:tenantId/...`) and API (`/v1/tenants/:tenantId/...`).
- Server-side authorization on every request; client-supplied tenant ID selects context only and never grants access.

### 5. Subscription enforcement (Approved)
- Manual subscription management for v1 (`trial`, `active`, `past_due`, `suspended`, `canceled`).
- Explicit precedence: `tenant.status` (`pending | active | suspended | archived`) is evaluated first, then `subscription.status`. `suspended` or `canceled` subscriptions deny ordinary tenant operations while allowing owner read access to subscription/account resolution state; `past_due` permits operations with a surfaced warning.
- Payment gateway integration and automated SaaS charging remain deferred.

### 6. Platform support access (Approved)
- No impersonation and no platform-admin access to tenant business records in v1.
- Owner lockout recovery is handled via an audited platform-admin recovery flow that verifies target identity before issuing a new single-use owner invitation.

### 7. Notifications (Abstraction approved; provider deferred)
- Introduce a `NotificationPort` abstraction in the foundation with a deterministic local/test adapter for emulator and CI runs.
- Defer external provider selection and provisioning until staging/production readiness.
- **Hard security rule:** Do not expose raw invitation tokens in API responses or logs as a production delivery fallback.

### 8. Data retention (Partially approved)
- Approved: soft deletion, audited exports, append-only financial history, and non-PII audit log metadata.
- Deferred: exact retention durations pending applicable business and regulatory requirements. Automated physical deletion remains deferred.

### 9. Environments (Approved)
- Strict isolation across `local` (Dockerized emulator), `staging`, and `production`.
- Local emulator-first development with synthetic deterministic seeds.
- **Hard operational rule:** No cloud provisioning, paid services (including Identity Platform upgrades or email providers), or production access without explicit owner approval.
- Deferred: domains and infrastructure sizing.
