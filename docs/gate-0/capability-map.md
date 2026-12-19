# North Star capability map

**Gate 0:** Open  
**Date:** 2026-12-19

Every North Star capability is assigned to an implementation phase or an explicit deferral. Gate 0 records the assignment. Later phases implement it.

| Capability | Source | Assignment |
|---|---|---|
| Modular monolith NestJS API | ADR-001 | Phase 1 |
| pnpm workspace monorepo | ADR-002 | Phase 1 |
| Shared tenant-scoped Firestore per environment | ADR-003 | Phase 1 schema adapter; Phase 3 tenant paths |
| Website, admin, and portal as separate Next.js apps | ADR-004 | Phase 7 |
| Backend owns business-data access and writes | ADR-005 | Phase 1 deny-client rules; enforced in every later API phase |
| Global Firebase Auth identity and tenant memberships | ADR-006 | Phase 2 identity; Phase 3 memberships |
| Versioned REST API and OpenAPI | ADR-007 | Phase 0 contract inventory; Phase 1 generation |
| Foundation separated from Fast & Fit | ADR-008 | Phase 0 boundary; Phase 1 module constraints; Gate 5 proof |
| Isolated dev/test, staging, and production resources | ADR-009 | Phase 0 environment decision; Phase 1 Dockerized emulator; staging before Gate 8 |
| Behavioral, integration, and architectural tests with CI | ADR-010 | Phase 1 harness; expanded at every gate |
| Platform-admin-managed tenant onboarding | ADR-011 | Phase 3 |
| Tenant-defined custom roles | ADR-012 | Phase 4 |
| Platform/product permission catalog | ADR-013 | Phase 0 catalog decision; Phase 4 implementation |
| Role, resource-ownership, and branch checks | ADR-014 | Phase 4 resource scope; Phase 6A branch checks |
| One portal for owners, employees, and customers | ADR-015 | Phase 7 portal; Phase 4 customer-access contract; Phase 6B linking |
| Atomic and idempotent financial operations | ADR-016 | Phase 6D |
| Stateless backend instances | ADR-017 | Phase 1 runtime; Gate 5 multi-instance check |
| Preserve legacy production until validated cutover | ADR-018 | Entire build; Phase 8 execution |
| Bearer ID-token API authentication, admin MFA, `now - auth_time <= 300s` | ADR-019 (approved) | Phase 2 implementation; Identity Platform enablement and Blaze billing each require separate owner approval before staging/prod |
| Hashed invitation token index (no raw token prod fallback) | ADR-020 (approved) | Phase 3 |
| User tenant discovery reverse index (non-exclusive staff & customer) | ADR-021 (approved) | Phase 3 (staff discovery); Phase 6B (independent customer discovery) |
| Independent greenfield schema & synthetic deterministic local seeds | ADR-022 (approved, revised) | Phase 0 schema; Phase 1+ emulator seeds |
| Optional read-only production clone (`tools/legacy-clone`) | ADR-022 (approved, revised) | Preserved; optional and deferred to Phase 8 migration rehearsal |
| Public website information, pricing, contact, access request | System boundaries | Phase 7 |
| Platform tenant provisioning, lifecycle, subscriptions | System boundaries | Phase 3 baseline; Phase 5 entitlement finalization |
| Platform operator administration | System boundaries | Phase 2 bootstrap and Phase 3 operator lifecycle |
| Platform audit inspection | System boundaries | Phase 3 platform audit writes; Phase 5 audit views |
| Tenant switching, settings, roles, employees, product operations | System boundaries | Phase 3 context; Phase 4 roles; Phase 6 product; Phase 7 UI |
| Customer self-service limited to own records | System boundaries | Phase 4 contract; Phase 6B implementation |
| API authentication, authorization, tenant context, validation | System boundaries | Phases 2 to 4 |
| Scoped repositories, transactions, storage | System boundaries | Phase 1 adapters; Phase 6E file access |
| Global identity and profile | Foundation table | Phase 2 |
| Tenant provisioning, settings, lifecycle | Foundation table | Phase 3 |
| Access memberships and invitations | Foundation table | Phases 3 and 4 |
| Permission catalog and custom roles | Foundation table | Phase 4 |
| SaaS subscription records and entitlements | Foundation table | Phase 3 manual baseline; Phase 5 enforcement |
| Audit primitives | Foundation table | Phase 3 onward |
| Notification infrastructure | Foundation table | Phase 3 `NotificationPort` + local deterministic adapter; external provider selection/provisioning deferred; no raw token prod fallback |
| Branch management | Product table | Phase 6A |
| Gym customer records | Product table | Phase 6B |
| Membership plans and gym memberships | Product table | Phase 6C |
| Payments, corrections, renewals | Product table | Phase 6D |
| Reports and reminders | Product table | Phases 6E and 6F |
| Gym-specific notification policies | Product table | Phase 6F |
| Deny by default authorization | Identity section | Phases 2 to 4 |
| Client tenant ID selects context and never grants access | Identity section | Phase 3 |
| Cross-tenant ID substitution denial | Identity section | Gate 4 and later product gates |
| Platform permissions distinct from tenant record access | Platform scope | Phases 2 and 3 |
| No silent impersonation | Platform scope | Approved: no impersonation or tenant business-record access in v1; audited verified owner recovery in Phase 3 |
| Protected owner and nondelegable permissions | Tenant scope | Phase 4 |
| At least one active owner; atomic ownership transfer | Tenant scope | Phases 3 and 4 |
| No indirect self-escalation | Tenant scope | Phase 4 |
| Role changes affect subsequent checks | Tenant scope | Phase 4 |
| Staff and customer capabilities remain distinct | Tenant scope | Phase 6B |
| No public tenant creation | Lifecycle | Phase 3 and Phase 7 website |
| Pending, active, suspended, archived lifecycle | Lifecycle | Phase 3 |
| No automatic permanent deletion | Lifecycle | All phases; deletion automation deferred |
| Hierarchical tenant collections and minimal global collections | Data architecture | Phase 0 greenfield schema; Phase 3 onward |
| Tenant paths derived from verified context | Data architecture | Phase 3 |
| Bounded, indexed, paginated queries | Data architecture | Phase 1 query rules; product queries in Phase 6 |
| Client deny rules for business data and private files | Data architecture | Phase 1 emulator rules; later environment rules after approval |
| Controllers, use cases, domain, repositories | Invariant 2 | Phase 1 conventions |
| No frontend business mutations or duplicate financial rules | Invariant 4 | Phase 7 |
| No credentials or customer exports in Git | Invariant 5 | Phase 1 and CI secret checks |
| No unbounded reads or production fixtures | Invariant 6 | Phase 1; synthetic deterministic seeds |
| Behavioral parity with validated legacy business rules | Invariant 8 | Scoped to Phase 6 per-increment gates (`6A`–`6F`) via legacy source/rule review |
| Cloud Run, structured logs, correlation, secret redaction | Operations | Phase 1 local logging; deploy config before staging |
| Backup, recovery, and cutover strategy before live data changes | Operations | Criteria in Gate 0; proof in Phase 8 |
| Urgent legacy security remediation track | Operations | Parallel owner track; independent of greenfield build |
| Payment-provider charging | Deferred list | Deferred |
| Branded tenant landing pages and custom domains | Deferred list | Deferred |
| SSO | Deferred list | Deferred |
| Multi-product runtime or plugin engine | Deferred list | Deferred |
| Redis, queues, microservices, workflow engine | Deferred list | Deferred |
| Automated data deletion | Deferred list | Deferred |
| Extensive rollup projections | Deferred list | Deferred unless Phase 6 evidence requires them |
| Production migration execution | Deferred list | Phase 8 after written approval |
