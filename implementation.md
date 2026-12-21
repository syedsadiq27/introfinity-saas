# Implementation Guide — Multi-Tenant SaaS Foundation

**Version:** 1.5 | **Date:** 2026-12-19  
**Companion:** [northstar.md](northstar.md) — architectural decisions and invariants.  
**Status:** Gate 0 closed (2026-12-19). Phase 1 authorized; stop at Gate 1 for owner approval. Greenfield SaaS platform with Fast & Fit behavioral reference scoped to Phase 6 increments (`6A`–`6F`). Dockerized local emulator is retained; `tools/legacy-clone` is preserved for optional Phase 8 migration use only (do not execute). No cloud provisioning, paid services, production access, frontend scaffolding, or Phase 2+ work is authorized without explicit approval.

## 1. Mission and execution policy

Build a greenfield, reusable multi-tenant SaaS foundation with Fast & Fit as its first product. Use the existing Fast & Fit application's source code, schema, business rules and workflows as a behavioral and domain reference without inheriting legacy architectural constraints. Start with the backend: architecture approval, domains, contracts and security boundaries before UI implementation. Deliver independently reviewable increments.

Read the North Star before every implementation task. If a requirement contradicts an ADR or changes scope, present the trade-off and stop for owner approval. Do not silently resolve material architectural uncertainty.

**Agent operating rules**
- Work only on the owner-approved phase and bounded change.
- Read existing code and specifications when relevant. Preserve validated behavior, integrations and tests.
- Provide a short change summary, changed files, risks and commands for owner-controlled validation. Do not claim execution or acceptance without evidence.
- No autonomous trial-and-error tuning, repeated validation runs, production deployment, live data operations, history rewrites or irreversible deletion. The owner controls execution and approves promotions.
- Build tests as part of each increment; the owner runs/evaluates them or explicitly authorizes execution. CI validation is part of the design.
- Do not create large scaffolds or placeholder features without an accepted use case. No new dependencies without rationale.
- Where legacy behavior is uncertain or appears incorrect, document it; do not silently change the business rule or canonize a bug in a regression test.

## 2. Immediate parallel track: existing product safety

The existing application's reported tracked credentials, customer exports, public signup, authorization gaps and weak receipt access are urgent and separate from the rebuild. These findings were reported by a static code review, not independently verified here.

Before any destructive cleanup: verify exposure and dependencies, rotate/revoke affected keys in coordination with the owner, contain access, assess logs and customer-data exposure, and plan safe secret/data removal. Restrict signup and unsafe endpoints as necessary. Do not rewrite Git history, erase customer records or break working production access without an approved remediation plan. Never put real member exports in the new repo.

The rebuild is not a substitute for securing a live system.

## 3. Target repository

```text
saas/
  apps/
    api/
      src/
        foundation/{identity,tenants,access-control,invitations,subscriptions,audit}/
        products/fast-and-fit/
        infrastructure/
    website/
    admin/
    portal/
  packages/{contracts,ui,config}/
  infrastructure/
  docs/{architecture,adr,domain}/
  AGENTS.md
  northstar.md
  implementation.md
  pnpm-workspace.yaml
```

Only create directories/packages as required by the approved phase. Reserve the three frontend applications but defer frontend generation until the backend gate. Foundation code must not depend on Fast & Fit internals.

Baseline stack: pnpm, TypeScript, NestJS, Firebase Auth/Admin, Firestore, OpenAPI; later Next.js, TanStack Query and Playwright; Cloud Run and GitHub Actions. Select exact supported versions and lockfiles during scaffolding; verify official documentation then.

## 4. Delivery phases

All gates require explicit owner acceptance. A deadline is a target, not permission to bypass a gate.

### Phase 0 — Architecture and domain discovery

**Deliver:** approved ADR register (`ADR-001` through `ADR-022`), domain glossary, actor/permission matrix and protected capabilities, tenant lifecycle and subscription precedence matrix, foundation threat model, independent greenfield Firestore foundation schema and index matrix, and finalized foundation API contract inventory.

- Resolve all foundation architecture and policy decisions before scaffolding.
- Design the new tenant-scoped data model independently; do not inherit legacy architectural constraints.
- Scope legacy Fast & Fit behavioral reference extraction (source code, schema, business rules, and workflows using synthetic examples) to Phase 6 increments (`6A`–`6F`), unblocking Phases 1–5 foundation. Production database access and production cloning are deferred to Phase 8.
- Establish what is reusable versus Fast & Fit-specific. No generalized plugin engine or future-product design.

**Gate 0:** Owner approves boundaries, security model, independent greenfield data schema, API conventions, capability map, acceptance criteria, and remaining open decisions/deferrals before Phase 1 scaffolding.

Current Gate 0 artifacts:

- [docs/gate-0/status.md](docs/gate-0/status.md)
- [docs/gate-0/blocking-decisions.md](docs/gate-0/blocking-decisions.md)
- [docs/gate-0/capability-map.md](docs/gate-0/capability-map.md)
- [docs/gate-0/acceptance-criteria.md](docs/gate-0/acceptance-criteria.md)
- [docs/gate-0/decision-vs-implementation.md](docs/gate-0/decision-vs-implementation.md)
- [docs/architecture/proposed-schema.md](docs/architecture/proposed-schema.md)

Preserved for optional future Phase 8 migration use (not a Gate 0 prerequisite):

- [docs/migration/local-clone-pipeline.md](docs/migration/local-clone-pipeline.md)

Gate 0 stays open until the owner explicitly approves the remaining Gate 0 decisions and ADR register. Production credentials and production cloning are not required to close Gate 0.

### Phase 1 — Backend skeleton and infrastructure

**Deliver:** minimal NestJS API workspace, environment validation, Firebase access adapter, health endpoint, standard error mapping, logging/correlation, test setup and CI configuration.

- Establish module dependency constraints and backend-only infrastructure imports.
- One package manager and committed lockfile; sample environment config contains placeholders only.
- Use the retained Dockerized Firebase emulator with synthetic, deterministic seed data for local development and integration testing; do not execute production cloning or require production credentials. Isolate staging and production credentials/resources.
- Prepare least-privilege runtime identity and managed secrets strategy; no checked-in service account keys.
- Add OpenAPI generation/validation mechanism and a consistent API version prefix.
- Configure security checks for repository secrets, unsafe client access and architecture boundaries.

**Gate 1:** API builds; local/test runtime cannot target production by accident; no real secrets or member data tracked; CI and test harness are configured and verified by owner.

### Phase 2 — Global identity and request security

**Deliver:** authenticated identity resolution, user profile, platform authorization context, standard authentication/authorization failures.

- Verify Firebase identity server-side. Reject expired, invalid or unauthorized credentials; follow the approved transport and revocation strategy.
- Never accept caller-supplied UID as authority. Self-service profile reads/writes derive identity from verified context; use field allowlists.
- Protect platform routes by explicit platform permissions, TOTP MFA in staging/production (Identity Platform upgrade gated on explicit approval), and freshness check `now - auth_time <= 300 seconds` on sensitive operations.
- Validate inputs and redact sensitive values from responses/logs. Public routes must be deliberate exceptions.

**Gate 2:** Authentication tests include missing, expired, invalid and revoked/disabled identities where applicable; profile ownership and platform privilege checks cannot be bypassed. Session and cross-origin tests match chosen transport.

### Phase 3 — Tenant provisioning and lifecycle

**Deliver:** admin-managed tenant creation, settings, lifecycle, initial owner invitation and SaaS subscription record.

- Provision with stable IDs and transaction/idempotency boundaries; retries cannot create duplicate organizations or owner invitations for the same operation.
- Tenant creation is platform-authorized, never public.
- Initial owner accepts an expiring single-use invitation bound to intended recipient, tenant and authorized role.
- Pending, active, suspended and archived transitions are validated and audited; define recovery paths explicitly.
- Create protected owner role; ensure approved ownership-transfer invariant.
- Establish tenant selection/context and user-scoped tenant discovery; selection alone is not authorization.
- Implement only the minimum manual subscription status/entitlement baseline agreed by owner; no payment-provider integration yet.

**Gate 3:** Authorized admin can provision an organization; invite acceptance and retries are safe; uninvited identities cannot claim it; suspended/archived tenant operations deny by default; failed provisioning does not leave an active ownerless tenant.

### Phase 4 — Custom RBAC, invitations and resource authorization

**Deliver:** permission catalog, custom role lifecycle, employee membership management, invitations, role assignments and enforced tenant/resource scope.

- Permissions are known platform/product capabilities; tenants can combine allowed capabilities, not define executable permissions.
- Validate actor's grantable permissions **and resource scope while preserving permission-to-scope associations (`∀ (p, s) ∈ targetGrants: actorHolds(p, s)`)**, target role, membership, and protected roles. Independent permission and scope subset checks are prohibited so unintended permission/scope combinations can never be created. Prevent direct and indirect self-escalation.
- Invitations are revocable, expiring, single-use, and retain the inviter's authorized permission-to-scope associations; recheck constraints when accepted. Never expose raw invitation tokens as a production delivery fallback.
- Removing/demoting the last active owner is prohibited. Protect ownership transfer against concurrency.
- Resolve authorization using current trusted membership/role state (never reverse discovery indexes, stale client state, or unrestricted Admin SDK paths).
- Implement customer-access boundary contract so staff and customer relationships coexist independently for the same UID within the same tenant; defer gym customer linking to Phase 6B.
- Audit role, membership, invitation and lifecycle changes. Do not log tokens or unnecessary personal data.

**Gate 4:** Test matrix proves cross-tenant reads/writes, ID substitution, disabled membership, role tampering, privilege escalation, cross-scope/unintended permission-to-scope delegation combinations, owner concurrency and invitation replay are denied; allowed cases still work. (Branch-specific delegation tests extend this invariant in Gate 6A.)

### Phase 5 — Foundation acceptance and stabilization

**Deliver:** integrated foundation contracts, regression suite, platform/tenant authorization matrix, documentation and release evidence.

- Exercise representative platform admin and tenant request paths end-to-end with synthetic identities.
- Verify architecture constraints: no product dependency in foundation, no direct business writes from frontends, no unscoped product repository calls.
- Finalize subscription status/entitlement checks for the agreed baseline; reconcile admin lifecycle and operational access policies.
- Establish consistent resource pagination, API errors, structured audit events and request correlation.
- Keep the foundation intentionally narrow. No plugins, SSO, custom domains, Redis or queue infrastructure unless separately approved.

**Gate 5:** The foundation proves tenant isolation and admin onboarding independently before adding gym business modules. Owner approves API contracts.

### Phase 6 — Fast & Fit backend

Implement bounded use cases in dependency order, preserving existing verified semantics.

| Increment | Scope | Essential behavior |
|---|---|---|
| 6A | Branches and product settings | Tenant/branch access, localization, timezone and currency |
| 6B | Customers and customer identity linking | Create/update/soft-delete/restore; verified own-record access; no implicit staff membership |
| 6C | Membership plans and gym memberships | Historical snapshots; agreed activation, expiry and renewal behavior |
| 6D | Payments and corrections | Ledger, partial payments, duplicate protection, atomic renewals, void/refund distinctions, audit |
| 6E | Reports and receipts | Bounded indexed reads, reconciled totals, timezone-aware reporting, secure receipt access |
| 6F | Reminders and existing integrations | Preserve approved WhatsApp/Sheets and other workflows; tenant-scoped credentials, retry and dedup design where needed |

For money-affecting operations, inventory all existing invariants before extraction or reimplementation. Use explicit currency and agreed money representation; check legacy conversion, rounding and partial payment behavior. Store sufficient historical plan/payment data to reproduce prior results. Ledger entries and membership projections must remain consistent through a transaction and idempotency record; define idempotency scope and key conflict behavior. A retried transaction must not send notifications or trigger external effects twice. Use a durable side-effect intent and retry-safe execution where required, with infrastructure selected based on actual requirements.

Use Firestore cursor pagination, indexes and bounded filters. Evaluate native aggregation queries before adding materialized daily rollups; if projections are added, define rebuild/reconciliation and correction rules.

**Gate 6 (per increment):** Legacy behavior reviewed, API contract approved, unit/integration coverage, failure and authorization cases, accepted operator evaluation. Do not advance on unresolved financial divergence. Confirm backend contracts before frontend implementation.

### Phase 7 — Three frontend applications

Only after the relevant backend contracts are accepted: create the independent Next.js applications and shared UI/contracts packages.

- Website: landing/pricing/contact or access-request workflow; no self-provisioning.
- Admin: platform login, tenants, provisioning, status, invitations and agreed subscription views.
- Portal: tenant selection, profile, roles, users, employees, gym operations and customer self-service according to scope.
- Render navigation from permitted capabilities; backend still authorizes each operation.
- Isolate client query caches by user and tenant, clear relevant state on switching/logout and avoid persisting private data unnecessarily. Canonical server state lives in API; no duplicate frontend financial rules.
- Generate or validate typed API clients against accepted OpenAPI; use TanStack Query for server state as needed.
- Validate accessibility, responsive layouts and critical actor workflows; do not expose privileged data in serialized page state.

**Gate 7:** Owner accepts website/admin/portal behavior; E2E tests cover onboarding, tenant selection, roles, customer self-service, authorized payment workflows and denial paths. Each app builds independently.

### Phase 8 — Migration and production release

No production access or cutover until owner explicitly approves a written migration and rollback plan.

- Inventory legacy collections, documents, files, identity mapping and dependencies. Determine what data can legally and operationally be retained or exported.
- Approve field mappings and tenant assignment, timezone/currency conversion, historical snapshots, ledger semantics, identifiers, receipt links, and integration credentials.
- Preserve old records; repeatable, idempotent migration with checkpoints and reconciliation. Use synthetic data first, then approved isolated copies with appropriate protection (`tools/legacy-clone` and [docs/migration/local-clone-pipeline.md](docs/migration/local-clone-pipeline.md) are preserved as optional rehearsal tooling).
- Reconcile customer counts, membership states, payment ledger totals (including voids/refunds and partials), reports, access assignments and audit history.
- Resolve final delta/cutover strategy: explicit maintenance window or approved controlled synchronization. Avoid accidental dual writes and divergent ledgers.
- Require encrypted/restricted backups, validated restoration, staged cutover, monitoring and rollback procedure. Define how to reconcile writes after cutover before rolling back.
- Keep legacy application and data intact until retention, acceptance and rollback windows are closed by owner. No automatic deletion.
- Production hardening (required before multi-instance production go-live; deferred from Gate 7D):
  - **Distributed cache invalidation:** Cross-instance invalidation (e.g., Cloud Pub/Sub fan-out or Redis keyspace invalidation) for `PublicWebsiteSnapshotService` snapshots, custom-domain mappings, and media caches so tenant suspension, archival, unpublish, and operational rebuilds propagate sub-second across all API replicas.
  - **Browser cache revocation:** Replace or bound client `max-age` windows on public website payloads and media with edge-controlled caching (`s-maxage`) and short/zero browser TTLs so emergency unpublish or suspension takes effect immediately for returning visitors.
  - **CDN integration:** Put public website routes and versioned media behind a CDN supporting surrogate keys per `tenantSlug` and automated edge purge hooks wired into `PublicWebsiteSnapshotService`.
  - **Production Firestore cost monitoring:** Configure Firestore read/write budget alerts, per-route read telemetry, Cloud Storage egress alerts, and in-memory/edge cache hit-ratio monitoring.
- Written plan: [docs/migration/phase-8-migration-and-release-plan.md](docs/migration/phase-8-migration-and-release-plan.md).

**Gate 8:** Rehearsal passed, reconciliation accepted, credentials/access verified, backup and recovery proven, cutover and rollback authorized. Production go-live is a separate owner decision.

## 5. Foundation API contract inventory (v1)

Prefix: `/v1`. OpenAPI specification generated and validated from Phase 1 onward.

### Cross-cutting API conventions

- **Authentication:** `Authorization: Bearer <firebase-id-token>` on every protected route. Public routes are explicit allowlisted exceptions (`/v1/health` in foundation; website public routes in Phase 7).
- **Correlation:** Accept optional `X-Request-Id` header or generate a UUIDv4 per request; echo `X-Request-Id` in every response header and structured log entry.
- **Idempotency:** Require `Idempotency-Key` header on state-creating provisioning, acceptance, and financial mutations. Same key + same payload replays the original response; same key + different payload returns `409 IDEMPOTENCY_CONFLICT`.
- **Cursor pagination:** Bounded list endpoints accept `?limit=<1..100, default 25>&cursor=<opaque>` and return `{ "data": [...], "page": { "nextCursor": "<opaque>|null", "limit": 25 } }`. Unbounded list reads are prohibited.
- **Standard error envelope:**
  ```json
  {
    "error": {
      "code": "FORBIDDEN",
      "message": "Human-readable safe message",
      "requestId": "req-uuid",
      "details": {}
    }
  }
  ```
- **Anti-enumeration status codes:**
  - `401 UNAUTHENTICATED` — missing, malformed, expired, or revoked token.
  - `403 FORBIDDEN` — authenticated caller lacks platform permission, MFA/freshness, tenant membership, active tenant/subscription state, or resource/branch scope. Never return `404` for an unauthorized `tenantId` (prevents cross-tenant enumeration).
  - `404 NOT_FOUND` — resource does not exist **within an already-authorized tenant or platform scope**.
  - `400 VALIDATION_ERROR` — invalid request input; `409 CONFLICT` / `409 IDEMPOTENCY_CONFLICT` — invariant or idempotency violation; `429 RATE_LIMITED` — abuse limit exceeded.

### Foundation endpoint inventory

| Method | Path | Use case | Required auth, permission & controls |
|---|---|---|---|
| `GET` | `/v1/health` | Process liveness check (no external dependencies) | Public (no secrets or PII) |
| `GET` | `/v1/ready` | Dependency readiness check with bounded timeout | Public (no secrets or PII) |
| `GET` | `/v1/me` | Verified user profile and discovery tenant list | Authenticated user |
| `PATCH` | `/v1/me` | Update allowlisted self-profile fields (`displayName`) | Authenticated user |
| `GET` | `/v1/platform/tenants` | Paginated tenant list | `platform:tenants:read`, MFA (staging/prod) |
| `POST` | `/v1/platform/tenants` | Provision `pending` tenant + owner bootstrap invite | `platform:tenants:create`, MFA, `now - auth_time <= 300s`, `Idempotency-Key` |
| `GET` | `/v1/platform/tenants/:tenantId` | View tenant metadata & subscription summary | `platform:tenants:read`, MFA |
| `POST` | `/v1/platform/tenants/:tenantId/lifecycle` | Transition tenant (`suspend`, `reactivate`, `archive`; returns `200 OK`) | `platform:tenants:lifecycle`, MFA, `now - auth_time <= 300s`, live token revocation check |
| `PUT` | `/v1/platform/tenants/:tenantId/subscription` | Set manual v1 SaaS subscription status | `platform:subscriptions:write`, MFA, `now - auth_time <= 300s`, live token revocation check |
| `POST` | `/v1/platform/tenants/:tenantId/invitations/owner` | Re-issue owner bootstrap or audited owner recovery invite | `platform:tenants:create` or `platform:tenants:recover_owner`, MFA, `now - auth_time <= 300s`, `Idempotency-Key` |
| `GET` | `/v1/platform/admins` | Paginated list of platform admins | `platform:admins:manage`, MFA |
| `POST` | `/v1/platform/admins` | Grant or update platform admin permissions (`201 Created`) | `platform:admins:manage`, MFA, `now - auth_time <= 300s` |
| `DELETE` | `/v1/platform/admins/:uid` | Revoke platform admin | `platform:admins:manage`, MFA, `now - auth_time <= 300s` |
| `GET` | `/v1/platform/audit` | Paginated platform audit logs | `platform:audit:read`, MFA |
| `POST` | `/v1/invitations/accept` | Accept expiring single-use invite (`owner_bootstrap`, `owner_recovery`, `staff`, `ownership_transfer`; raw token in body) | Authenticated verified recipient, live token revocation check, `Idempotency-Key`, Firestore-backed multi-instance rate limit |
| `GET` | `/v1/tenants/:tenantId` | Read tenant settings | `tenant:settings:read`, active tenant + subscription |
| `PATCH` | `/v1/tenants/:tenantId` | Update allowlisted tenant settings | `tenant:settings:write`, active tenant + subscription |
| `GET` | `/v1/tenants/:tenantId/subscription` | Read manual SaaS subscription status | `tenant:subscription:read` (owner allowed when suspended/canceled) |
| `GET` | `/v1/tenants/:tenantId/permissions` | Read versioned backend permission catalog | `tenant:roles:read`, active tenant + subscription |
| `GET` | `/v1/tenants/:tenantId/roles` | Paginated tenant roles | `tenant:roles:read`, active tenant + subscription |
| `POST` | `/v1/tenants/:tenantId/roles` | Create custom role | `tenant:roles:write`, permission + scope delegation invariant, live token revocation check |
| `PATCH` | `/v1/tenants/:tenantId/roles/:roleId` | Update custom role (system `owner` immutable) | `tenant:roles:write`, permission + scope delegation invariant, no self-escalation, live token revocation check |
| `DELETE` | `/v1/tenants/:tenantId/roles/:roleId` | Archive unused custom role | `tenant:roles:write`, delegation check, live token revocation check |
| `GET` | `/v1/tenants/:tenantId/memberships` | Paginated staff memberships | `tenant:memberships:read`, scope-aware cursor pagination |
| `PATCH` | `/v1/tenants/:tenantId/memberships/:uid` | Update role, scope, or suspend/reactivate staff | `tenant:memberships:write`, delegation & last-owner invariants, live token revocation check |
| `DELETE` | `/v1/tenants/:tenantId/memberships/:uid` | Remove staff membership | `tenant:memberships:write`, last-owner invariant, live token revocation check |
| `POST` | `/v1/tenants/:tenantId/ownership/transfer` | Initiate expiring single-use ownership transfer invitation requiring explicit recipient acceptance (`POST /v1/invitations/accept`); preserves existing owner until acceptance | System `owner` only (`tenant:ownership:transfer`), `now - auth_time <= 300s`, live token revocation check, `Idempotency-Key` |
| `GET` | `/v1/tenants/:tenantId/invitations` | Paginated tenant invitations (non-owners restricted to `staff` invitations within scope) | `tenant:memberships:invite`, scope-aware cursor pagination |
| `POST` | `/v1/tenants/:tenantId/invitations` | Create & dispatch staff invitation via `NotificationPort` | `tenant:memberships:invite`, delegation invariant, live token revocation check, `Idempotency-Key` |
| `POST` | `/v1/tenants/:tenantId/invitations/:invitationId/revoke` | Revoke pending tenant invitation (owner-only for `ownership_transfer`) | `tenant:memberships:invite`, live token revocation check |
| `GET` | `/v1/tenants/:tenantId/audit` | Paginated tenant audit logs | `tenant:audit:read` |
| *(Phase 6)* | `/v1/tenants/:tenantId/{branches,customers,membership-plans,gym-memberships,payments,reports,receipts}` | Fast & Fit product APIs (contracts finalized per Phase 6 increment) | Tenant + product permission + branch/customer ownership |

Use an explicit per-request tenant identifier (path-based URL scope above). Server resolves authoritative tenant context before any data access. Never accept tenant ownership, identity, role assignment or financial authority from a request body without server verification.

## 6. Critical acceptance matrix

| Guarantee | Minimum scenario |
|---|---|
| Authentication | No credential, expired token, invalid identity denied; valid allowed |
| Tenant onboarding | Non-platform user cannot provision; authorized admin creates pending tenant safely |
| Isolation | A cannot list, fetch, update, delete or link B's resources; ID and query manipulation denied |
| Tenant state | Suspended/archived tenant denies ordinary use; pending restricted to approved onboarding |
| Custom roles | Unknown/reserved permissions rejected; no direct or indirect self-escalation; paired permission-to-scope delegation enforced (no unintended permission/scope combinations) |
| Ownership | Last owner removal rejected even under competing operations |
| Invitations | Wrong identity, expired, revoked and replayed invites denied; authorized accept succeeds |
| Customer portal | Own record accessible; another customer or arbitrary tenant resources inaccessible |
| Branch scope | Staff cannot operate on an unassigned branch |
| Payment integrity | Duplicate retries, simultaneous requests and failed atomic writes do not create partial effects |
| Legacy equivalence | Renewal, void, partial payment, snapshots, expiry/timezone and report reconciliation pass expected scenarios |
| Data access | Direct client business-data access denied; scoped repository and file access tested |
| Stability | Tenant cache isolation, bounded reads, correct behavior with multiple instances |
| Security operations | Secrets absent from Git/logs; test and staging cannot use live data by default |

Use unit tests for pure domain functions; integration tests with Firestore emulator for transactions and real repository/auth boundary behavior; staging tests for production-specific semantics and integrations the emulator cannot prove; E2E actor workflows only after frontend exists. Include negative tests, not merely happy paths.

## 7. Change review and completion

For each approved increment provide:
- Scope, requirement and ADR traceability.
- Files changed, dependency changes and API/data impact.
- Tests added/changed, expected results and exact owner-controlled commands.
- Risks, deviations and unresolved decisions; clearly distinguish code written from validation performed.
- Rollback or migration implications.

No phase counts as complete because the agent says implementation is done. Completion requires the relevant gate evidence and explicit owner approval.

## 8. Explicitly deferred

Payment-provider selection and automated SaaS charging, tenant-specific branded landing pages/custom domains, SSO, multi-product runtime, Redis, separate services, queues and distributed jobs, data deletion automation, extensive rollup projections and migration execution are not initial implementation scope. Introduce them only when requirements and evidence justify them.

## 9. Current assignment

**Gates 0–4 closed (2026-12-19; staging MFA verification, GitHub Actions execution, and slow unreachable-Firestore integration-test teardown remain explicitly pending). Phase 5 stabilization and architectural review authorized; stop at Gate 5 before implementing any gym-specific features.**

Do not proceed to Phase 6 without explicit owner approval of Gate 5. Do not provision cloud resources, enable paid services, scaffold frontends, implement gym features, execute production cloning, or touch production.

**Protect the investment. Engineer one accepted boundary at a time.**
