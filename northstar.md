# North Star — Multi-Tenant SaaS Foundation

**Version:** 1.1 | **Date:** 2026-12-19  
**First product:** Fast & Fit  
**Purpose:** Stable architectural direction and engineering constraints.  
**Companion:** [implementation.md](implementation.md) — phased delivery and acceptance criteria.

## 1. Mission

Build a greenfield, reusable multi-tenant SaaS foundation that can support independent organizations securely, with Fast & Fit as its first real product. Deliver a maintainable system with explicit boundaries, predictable behavior and verifiable correctness.

Use the existing Fast & Fit application as a behavioral and domain reference — particularly its payment ledger, membership snapshots, renewal calculations, void/refund distinction, timezone handling, audit history and existing workflows — without inheriting legacy architectural constraints.

The existing product remains operational during the build. Design the new tenant-scoped data model independently, develop locally against synthetic deterministic seed data, and never use the live production database as a development environment.

**Success is not a cleaner directory tree or more features. Success is a product whose guarantees survive changes.**

## 2. Decisions and scope

| ADR | Decision | Status |
|---|---|---|
| 001 | Modular monolith backend; NestJS and TypeScript | Approved |
| 002 | pnpm workspace monorepo with independent applications | Approved |
| 003 | Shared, tenant-scoped Firestore per environment | Confirmed |
| 004 | Three separate Next.js frontends: website, admin, portal | Confirmed |
| 005 | Backend owns business-data access and writes | Approved |
| 006 | Global Firebase Auth identity; tenant-specific memberships | Approved |
| 007 | Versioned REST API and OpenAPI contracts | Approved |
| 008 | Reusable SaaS foundation separated from Fast & Fit domain | Confirmed |
| 009 | Isolated development/test, staging and production resources | Approved (no cloud provisioning without explicit approval) |
| 010 | Behavioral, integration and architectural tests with CI | Approved |
| 011 | Platform-admin-managed tenant onboarding | Confirmed |
| 012 | Tenant-defined custom roles | Approved (with scope-aware delegation) |
| 013 | Platform/product-defined permission catalog | Approved (versioned, backend-defined) |
| 014 | Role permissions plus resource-ownership and branch checks | Approved (with scope-aware delegation & non-exclusive staff/customer coexistence) |
| 015 | One tenant portal for owners, employees and end customers | Confirmed (path-based tenant selection) |
| 016 | Atomic and idempotent financial operations | Approved |
| 017 | Stateless backend instances; no local authoritative cache | Approved |
| 018 | Preserve legacy production until validated migration and cutover | Approved |
| 019 | Firebase ID-token bearer authentication, admin MFA, and freshness check | Approved |
| 020 | Hashed global invitation token index | Approved |
| 021 | User-scoped tenant discovery reverse index (non-exclusive staff & customer) | Approved |
| 022 | Greenfield data model, synthetic local seeds; optional production clone deferred to Phase 8 | Approved (revised) |

Confirmed = explicitly selected by the product owner. Approved = explicitly approved by the product owner during Gate 0 review. Any change to these decisions requires an explicit ADR amendment, consequences and owner approval.

## 3. System boundaries

```mermaid
flowchart TD
    W["Website · Next.js"] --> API["REST API · NestJS"]
    A["Platform Admin · Next.js"] --> API
    P["Tenant Portal · Next.js"] --> API
    API --> F["SaaS Foundation"]
    API --> G["Fast & Fit Domain"]
    G --> F
    F --> I["Infrastructure · scoped repositories"]
    G --> I
    I --> DB["Firestore / Cloud Storage"]
    API --> AUTH["Firebase Auth"]
```

| Application | Responsibility |
|---|---|
| Website | Public product information, pricing, contact and request for access; no public tenant creation |
| Platform admin | Provision tenants, manage their lifecycle/subscriptions, administer platform operators, inspect platform audit events |
| Tenant portal | Tenant switching, organization settings, role management, employees, and product operations; customer self-service restricted to own records |
| API | Authenticate and authorize every protected operation, establish tenant context, validate requests, execute use cases and return explicit contracts |
| Infrastructure | Firestore persistence, atomic operations, integrations and storage; no independent business policy |

UI boundaries are not security boundaries. All frontends use the same API, but platform operations and tenant operations require different authorization scopes. Frontends may use Firebase Auth for identity flows; they may not directly access business documents or private business files outside explicitly authorized mechanisms.

Reuse shared contracts, UI primitives and configuration; do not share internal backend repositories or domain implementations with frontends.

## 4. Foundation vs. product

| Reusable foundation | Fast & Fit product |
|---|---|
| Global identity and profile | Branch management |
| Tenant provisioning, settings, lifecycle | Gym customer records |
| Access memberships and invitations | Membership plans and gym memberships |
| Permission catalog and custom roles | Payments, corrections and renewal flows |
| SaaS subscription records and entitlements | Reports and reminders |
| Audit primitives and notification infrastructure | Gym-specific notification policies and reports |

Product modules may consume foundation contracts. Foundation modules must not import product internals. Separate SaaS subscriptions from gym membership plans; separate account access memberships from gym memberships.

Reuse initially means maintaining a clean foundation boundary in this codebase. Whether future products share the same running platform or use independent deployments is deferred. Do not build a plugin runtime, code generator or multi-product billing engine now.

## 5. Identity, tenant, authorization, and domain glossary

### Domain glossary

| Term | Definition |
|---|---|
| `user` | Global Firebase Auth identity (`uid`) with an application profile at `users/{uid}`. |
| `platformAdmin` | User granted explicit platform operator permissions at `platformAdmins/{uid}`. Never grants automatic access to tenant business records. |
| `tenant` | An independent organization using the SaaS platform (`tenants/{tenantId}`). |
| `access membership` | Staff relationship linking a `user` to a `tenant` with status, assigned role, and resource/branch scope (`tenants/{tenantId}/memberships/{uid}`). Distinct from a `gym membership`. |
| `role` | Tenant-owned named bundle of catalog permissions (`tenants/{tenantId}/roles/{roleId}`), plus the system-protected `owner` role. |
| `permission` | Backend-defined, versioned capability key (`domain:resource:action`). Tenants cannot invent executable permissions. |
| `invitation` | Expiring, revocable, single-use grant bound to recipient identity, tenant, role, and authorized scope (`tenants/{tenantId}/invitations/{invitationId}` + `invitationTokenIndex/{tokenHash}`). |
| `SaaS subscription` | Platform-level entitlement/billing state for a tenant (`tenants/{tenantId}/subscriptions/{subscriptionId}`). Distinct from a gym `membership plan`. |
| `branch` | Product-owned organizational unit (`tenants/{tenantId}/branches/{branchId}`, Phase 6A) used as a resource scope boundary. |
| `customer` | Tenant-owned business record (`tenants/{tenantId}/customers/{customerId}`, Phase 6B), optionally linked to a verified `user` `uid`. Coexists independently with any staff `access membership` for the same `uid` in the same tenant. |
| `membership plan` / `gym membership` | Fast & Fit product entities (Phase 6C) for gym pricing templates and purchased customer access. Never conflated with `SaaS subscription` or `access membership`. |
| `audit event` | Append-only record of security or financial mutations (`platformAuditLogs/{eventId}`, `tenants/{tenantId}/auditLogs/{eventId}`) containing actor UID, resource IDs, action, correlation ID, and non-PII diff metadata. |

Authorization evaluates authenticated identity, operation, tenant status, subscription status, active authoritative membership or verified customer link, assigned role/permissions, and resource/branch scope. Deny by default. A client-supplied tenant identifier selects a proposed context; it never grants access. Reverse discovery indexes never grant access. Changing a resource identifier must never allow cross-tenant access.

### Permission catalog (v1 foundation) and protected capabilities

Permissions are backend-defined and versioned (`catalogVersion: 1`). Product permissions (`gym:*`) are added in Phase 6 and automatically included on the system-managed `owner` role without being auto-added to custom roles.

| Scope | Permission key | Purpose | Constraints |
|---|---|---|---|
| Platform | `platform:tenants:read` | List/view tenants and subscription summaries | Platform admin; MFA in staging/prod |
| Platform | `platform:tenants:create` | Provision tenant and owner bootstrap invite | Platform admin; MFA; `now - auth_time <= 300s` |
| Platform | `platform:tenants:lifecycle` | Suspend, reactivate, or archive tenant | Platform admin; MFA; `now - auth_time <= 300s` |
| Platform | `platform:tenants:recover_owner` | Audited verified owner lockout recovery | Platform admin; MFA; `now - auth_time <= 300s` |
| Platform | `platform:subscriptions:write` | Update manual v1 SaaS subscription status | Platform admin; MFA; `now - auth_time <= 300s` |
| Platform | `platform:admins:manage` | List, grant, or revoke platform admins | Platform admin; MFA; `now - auth_time <= 300s` |
| Platform | `platform:audit:read` | Read bounded platform audit logs | Platform admin; MFA in staging/prod |
| Tenant | `tenant:settings:read` | View organization settings | Active staff membership |
| Tenant | `tenant:settings:write` | Update allowed organization settings | Active staff membership |
| Tenant | `tenant:roles:read` | View catalog and tenant roles | Active staff membership |
| Tenant | `tenant:roles:write` | Create, update, or archive custom roles | Active staff membership; delegation invariants apply |
| Tenant | `tenant:memberships:read` | List/view tenant staff memberships | Active staff membership; respects resource/branch scope |
| Tenant | `tenant:memberships:invite` | Issue or revoke staff invitations | Active staff membership; delegation invariants apply |
| Tenant | `tenant:memberships:write` | Assign roles, update scope, suspend/remove staff | Active staff membership; last-owner & delegation invariants |
| Tenant | `tenant:subscription:read` | Read tenant SaaS subscription status | Active staff; owner allowed even when suspended/canceled |
| Tenant | `tenant:audit:read` | Read bounded tenant audit logs | Active staff membership |
| Protected (Owner) | `tenant:ownership:transfer` | Atomically transfer owner role | System `owner` role only; non-delegable; `now - auth_time <= 300s` |
| Customer boundary | `customer:self:read` | Access verified own customer records (Phase 6B) | Bound strictly to `customer.linkedUid === verifiedUid`; never waivable by tenant roles |

### Actor and delegation matrix

| Actor | Permitted scope | Prohibited / protected boundaries |
|---|---|---|
| Unauthenticated | `GET /v1/health` (and explicit Phase 7 website public routes) | All identity, platform, invitation, and tenant routes |
| Authenticated user | Own profile (`/v1/me`), own discovery index, accepting an invitation bound to verified identity | Creating tenants, reading any tenant without authoritative link |
| Platform admin | Platform routes matching assigned `platform:*` permissions (with MFA in staging/prod and freshness on mutations) | No impersonation; no access to tenant business records; cannot assign tenant roles directly except via audited owner bootstrap/recovery invite |
| Tenant owner | All tenant foundation & product permissions across full tenant scope; `tenant:ownership:transfer` | Cannot delete/edit system `owner` role permissions; cannot remove/demote the last active owner |
| Tenant custom staff | Only permissions on assigned custom role within assigned resource/branch scope | Delegation must preserve permission-to-scope associations (`∀ (p, s) ∈ targetGrants: actorHolds(p, s)`); independent permission and scope subset checks are prohibited so unintended permission/scope combinations can never be created; cannot edit own role to gain privileges; cannot grant protected owner or platform permissions |
| Linked customer | Only `customer:self:read` on verified own customer record(s) (Phase 6B) | No staff membership, no access to other customers or tenant admin endpoints |
| Staff + linked customer (same UID) | Both relationships coexist independently within the same tenant; staff endpoints check staff membership and customer self-service endpoints check verified customer link | Neither relationship escalates or overwrites the other |

### Platform scope

Platform operators can provision and manage tenants only according to platform permissions. Platform administration does not grant access to tenant business records. No impersonation in v1. Owner lockout recovery uses an audited, identity-verified platform recovery invitation flow.

### Tenant scope

- Custom role names and permission sets are allowed within the tenant's allowed catalog.
- Reserve protected owner and platform capabilities; prevent users from granting unheld permissions or expanding resource/branch scope beyond their own assigned scope.
- Preserve at least one active owner; ownership transfer must be explicit and atomic.
- Do not permit role editing to increase the editor's own authority directly or indirectly.
- Role changes, suspensions and removals must affect subsequent authorization checks; do not rely on stale client state, token claims, or reverse discovery indexes.
- End customers access only verified own records and allowed customer operations. Resource ownership cannot be waived by an arbitrary tenant-defined role.
- Staff and customer capabilities must remain distinct and non-exclusive even when one identity has both relationships in the same tenant.

## 6. Tenant lifecycle and subscription precedence

Platform admin creates an organization and provisions initial settings plus an invited owner. The owner accepts a verified, expiring, single-use invitation, then configures roles and invites authorized users. There is no public self-service organization creation.

### Tenant lifecycle transitions

| From | To | Actor & requirements | Side effects & rules |
|---|---|---|---|
| *(new)* | `pending` | Platform admin (`platform:tenants:create`, MFA, `now - auth_time <= 300s`, `Idempotency-Key`) | Creates tenant, protected `owner` role, initial manual subscription, and single-use owner bootstrap invitation atomically |
| `pending` | `active` | Invited owner (`POST /v1/invitations/accept`, verified recipient + token) | Activates tenant, creates owner membership + discovery index, consumes invitation + token index atomically |
| `pending` | `archived` | Platform admin (`platform:tenants:lifecycle`, MFA, freshness) | Cancels onboarding and revokes pending bootstrap invitation; audited |
| `active` | `suspended` | Platform admin (`platform:tenants:lifecycle`, MFA, freshness) | Denies ordinary tenant operations immediately; audited |
| `suspended` | `active` | Platform admin (`platform:tenants:lifecycle`, MFA, freshness) | Restores tenant operations (subject to subscription status); audited |
| `active` / `suspended` | `archived` | Platform admin (`platform:tenants:lifecycle`, MFA, freshness) | Denies all tenant operations; retains records (no physical deletion); audited |
| `archived` | `active` | Platform admin (`platform:tenants:lifecycle`, MFA, freshness, explicit reason) | Exceptional audited reactivation |

**Audited owner lockout recovery:** If a tenant has no reachable active owner, a platform admin (`platform:tenants:recover_owner`, MFA, `now - auth_time <= 300s`) verifies recipient identity out-of-band, records the verification basis in both platform and tenant audit logs, and issues a single-use expiring owner recovery invitation via `NotificationPort` (never exposing raw tokens in API responses and never impersonating a tenant user).

### Lifecycle and subscription enforcement precedence

Authorization evaluates `tenant.status` first, then `subscription.status`:

| Step | State | Ordinary tenant reads/writes | Exceptions allowed |
|---|---|---|---|
| 1. `tenant.status` | `pending` | Denied (`403`) | Initial owner invitation acceptance; platform admin management |
| 1. `tenant.status` | `suspended` | Denied (`403`) | Owner `GET /v1/tenants/:tenantId/subscription`; platform admin recovery/reactivation |
| 1. `tenant.status` | `archived` | Denied (`403`) | Platform admin metadata/audit view and exceptional reactivation |
| 1. `tenant.status` | `active` | Proceed to Step 2 | — |
| 2. `subscription.status` | `trial` / `active` | Allowed (subject to RBAC/scope) | — |
| 2. `subscription.status` | `past_due` | Allowed (subject to RBAC/scope) | Response flags `subscriptionWarning: true` |
| 2. `subscription.status` | `suspended` / `canceled` | Denied (`403`) | Owner `GET /v1/tenants/:tenantId/subscription`; platform admin updates |

Archival, deletion, reactivation and ownership transfer require explicit authorization and audit. No automatic permanent deletion of tenant or payment records.

## 7. Data architecture

Shared Firestore, greenfield tenant-scoped data model designed independently from legacy schema constraints: hierarchical tenant-owned collections and a minimal set of global platform collections. See [docs/architecture/proposed-schema.md](docs/architecture/proposed-schema.md) for proposed lookup indexes (schema to be approved before coding):

```text
users/{uid}
platformAdmins/{uid}
permissionCatalog/{permissionId}
saasPlans/{planId}
tenants/{tenantId}
  memberships/{uid}
  roles/{roleId}
  invitations/{invitationId}
  subscriptions/{subscriptionId}
  settings/{settingId}
  auditLogs/{eventId}
  branches/{branchId}
  customers/{customerId}
  membershipPlans/{planId}
  gymMemberships/{membershipId}
  payments/{paymentId}
```

- Tenant-owned document paths are derived from verified tenant context.
- Global data access is reserved for explicitly scoped platform use cases.
- User tenant discovery/listing must be scoped to the authenticated user's membership records; cross-tenant collection-group queries are not a general product data-access mechanism.
- Cross-entity references must be verified within the same tenant. Keep branch scoping and currency/timezone semantics explicit.
- Queries must be bounded, indexed and paginated. Persist projections only when justified; define ownership, atomic updates and reconciliation for each.
- All business collections and private storage deny direct unauthorized client access. Firebase server libraries bypass Firestore rules, so trusted backend checks are mandatory; rules protect client access, not Admin SDK calls.
- Tenant archival is not physical deletion. Firestore parent deletion does not erase child collections; any approved purge requires an explicit, verified, retention-aware procedure.

References: [Firestore server access and rules](https://firebase.google.com/docs/firestore/security/rules-structure), [Firestore data model](https://firebase.google.com/docs/firestore/data-model).

## 8. Engineering invariants

1. Deny access unless all required identity, role, tenant and resource checks pass.
2. Use explicit, typed service contracts. Controllers handle transport; use cases coordinate business behavior and transactions; domain functions express rules; repositories handle scoped persistence. Simple modules need not have artificial layers.
3. Financial mutations are atomic and idempotent. Transaction retries must not duplicate external effects. Preserve ledger history and reproducible membership snapshots.
4. No direct frontend business mutations or duplicate frontend business rules.
5. Never store credentials or customer exports in Git. Use least-privilege service identities, environment configuration and managed secrets; no public service-account keys.
6. No unbounded list reads, production data in fixtures, or authoritative instance-local mutable caches.
7. Tests protect intended behavior and contracts, not accidental implementation details. Do not weaken tests to make a change pass.
8. Existing features, integrations, data and validated logic are engineering investments. Do not delete or rewrite them without evidence, migration impact analysis and approval.
9. New dependencies, abstractions and infrastructure require a demonstrated use case. Prefer simple, well-defined modules.
10. Changes are scoped, reviewable and reversible. No production deployments, migrations, destructive commands or scope expansion by coding agents without approval.

### Threat model (v1 foundation)

| Threat | Primary controls | Verification gate |
|---|---|---|
| Forged, expired, revoked, or stale bearer tokens | Firebase Admin SDK verification on every request; `checkRevoked: true` on platform and security mutations; TOTP MFA in staging/prod; `now - auth_time <= 300s` on sensitive operations | Gate 2 |
| Cross-tenant data access or ID substitution (IDOR) | Server-derived `tenants/{verifiedTenantId}/...` repository paths; authoritative tenant membership + tenant/subscription state evaluation per request; uniform `403` on unauthorized tenant scope to prevent enumeration | Gate 4, Gate 5 |
| Role or scope privilege escalation | Backend versioned permission catalog; delegation enforces paired permission-to-scope association (`∀ (p, s) ∈ targetGrants: actorHolds(p, s)`) rather than independent permission/scope subset checks; no self-role privilege elevation; transactional `activeOwners >= 1` invariant | Gate 4, Gate 6A |
| Invitation token interception, replay, brute force, or wrong-recipient claim | SHA-256 hashed `invitationTokenIndex/{tokenHash}`; single-use atomic transaction; verified recipient match; expiry/revocation recheck; rate limiting; never log raw tokens or return them as a production fallback | Gate 3, Gate 4 |
| Stale or tampered discovery reverse index | `users/{uid}/tenantMemberships/{tenantId}` is discovery-only and never grants access; client writes denied by rules | Gate 1, Gate 3, Gate 4 |
| Staff vs. customer identity confusion | Non-exclusive staff and customer records; explicit verified customer linking (no unverified email auto-link); separate authorization guards | Gate 4, Gate 6B |
| Direct client Firestore or Storage bypass | Deny-all client Firestore and Storage security rules tested in emulator; backend Admin SDK is sole business writer | Gate 1 |
| Weak receipt access or unauthorized bulk exports | Authenticated backend-scoped receipt/file access and audited exports (Phase 6E); no public private-file buckets | Gate 6E |
| Public endpoint abuse | Explicit public-route allowlist (`/v1/health` in foundation; website public endpoints in Phase 7), strict schema validation, rate limiting | Gate 2, Gate 3, Gate 7 |
| Secret or PII exposure in Git, logs, or test data | CI secret scanning, secret/token log redaction, non-PII audit metadata, deterministic synthetic seeds only | Gate 1 |

## 9. Platform and operational constraints

- Separate Firebase projects/resources for the development/test, staging and production environments as a proposed baseline; use the Emulator Suite for isolated local integration tests where applicable.
- Use Cloud Run with least-privilege service identity, structured logs, request correlation, secret redaction and environment-specific deploy credentials.
- CI gates: formatting/lint, type checking, unit/integration tests, relevant end-to-end and architectural checks, dependency/secret scanning, build. Critical failures block release.
- Maintain a backup, recovery and cutover strategy before modifying live data.
- Explicitly track the existing application's reported security findings as urgent remediation, independent of the rebuild.
- Do not add Redis, Kubernetes, a message broker, a microservice split, a workflow engine or generic infrastructure merely for future-proofing.

## 10. Gate 0 closure and deferred dependencies

**Gate 0 closed on 2026-12-19.** All 22 ADRs (ADR-001 through ADR-022), all Gate 0 policy decisions (including paired permission-to-scope delegation), and all 6 foundation Phase 0 specifications are approved by the owner. Legacy Fast & Fit behavioral reference extraction is scoped to Phase 6 increments (`6A`–`6F`). See [docs/gate-0/status.md](docs/gate-0/status.md).

Explicitly deferred (not Gate 0 blockers; require separate owner approval before dependent staging/production work):

- Identity Platform enablement (for staging/production TOTP MFA) and Blaze billing plan attachment (for production MAU scale, Cloud Run, and pay-as-you-go GCP services).
- Transactional notification provider selection and provisioning (no raw invitation token fallback in production).
- Specific statutory/business data retention periods (soft deletion, audited exports, and append-only financial history are approved).
- Cloud project provisioning, paid services, domains, and infrastructure sizing.
- Payment gateway integration and automated SaaS billing.
- Optional branded tenant landing pages, custom domains, SSO, tenant-specific messaging providers, and Phase 8 production migration/cloning.

## 11. Definition of success

The platform admin can safely onboard a tenant. Its owner can configure roles and invite staff. Customers can access their own records. Identical operations in another tenant cannot reveal or mutate the first tenant's data. The architecture remains intact under concurrency, failure and deployment scaling. Fast & Fit can be introduced without contaminating reusable modules, and the legacy product can be migrated without surrendering its established behavior.

This document governs the direction. The implementation guide governs the order and evidence required to proceed.
