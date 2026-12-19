# Gate 0 decisions versus later implementation

**Gate 0:** Closed — Owner approved 2026-12-19 (Phase 1 authorized; stop at Gate 1)  
**Date:** 2026-12-19

Gate 0 approves architecture decisions, boundaries, independent greenfield schema, API conventions, and acceptance criteria. Later phases implement those decisions using synthetic deterministic seed data. Production access, cloud provisioning, and cloning are not Gate 0 prerequisites.

## Gate 0 decision status

| Item | Gate 0 output | Status |
|---|---|---|
| ADR-001, 002, 005, 006, 007, 010, 016, 017 | Baseline architecture defaults | Approved |
| ADR-003, 004, 008, 011, 015 | Confirmed product/architecture boundaries | Confirmed |
| ADR-009, 012, 013, 014, 018 | Environments, RBAC, catalog, scoping, legacy preservation | Approved (with amendments) |
| ADR-019 auth transport | Bearer tokens, staging/prod admin MFA (Identity Platform enablement vs. Blaze billing distinguished), `now - auth_time <= 300s` | Approved (cloud enablement & billing gated on approval) |
| ADR-020 invitation lookup | Hashed `invitationTokenIndex/{tokenHash}`; no raw token production fallback | Approved |
| ADR-021 tenant discovery | Discovery-only `users/{uid}/tenantMemberships/{tenantId}` with independent staff & customer coexistence | Approved |
| ADR-022 greenfield data & deferred clone | Independent schema, synthetic local seeds, optional clone deferred to Phase 8 | Approved (revised) |
| Customer identity | Verified linking; independent staff + customer coexistence for same UID in same tenant | Approved |
| Tenant routing | Path-based tenant selection + server-side auth on every request | Approved |
| Subscription enforcement | Manual v1 statuses; explicit `tenant.status` -> `subscription.status` precedence | Approved (payment gateway deferred) |
| Platform support access | No impersonation; no tenant record access; audited verified owner recovery | Approved |
| Notifications | `NotificationPort` abstraction + local deterministic adapter; no prod raw token fallback | Approved (provider deferred) |
| Data retention | Soft delete, audited exports, append-only financial history | Partially approved (retention periods deferred) |
| Environments & cloud spend | Local/staging/prod isolation; emulator-first; no unauthorized cloud/paid services | Approved (domains & sizing deferred) |
| Capability map & acceptance criteria | Phase-scoped guarantees and deferrals | Complete — ready for final sign-off |
| Foundation Phase 0 specifications (6) | Domain glossary, actor/permission matrix & protected capabilities, tenant lifecycle & subscription precedence, threat model (`northstar.md`); finalized API contract inventory (`implementation.md` §5); Firestore field/transaction/index spec (`docs/architecture/proposed-schema.md`) | Complete — ready for final sign-off |
| Legacy Fast & Fit behavioral reference | Functional rules and known defects reviewed from legacy source/workflows | Scoped to Phase 6 increments (`6A`–`6F`); not a Gate 0 blocker |

## Later implementation deliverables

| Phase | Implements after Gate 0 | Does not belong in Gate 0 |
|---|---|---|
| Phase 1 | NestJS workspace, CI, environment validation, Firebase adapter, deny-client rules, synthetic deterministic seed harness, health endpoint | Product features, cloud provisioning |
| Phase 2 | Bearer verification, `now - auth_time <= 300s` freshness check, MFA claim enforcement, profile bootstrap, platform route protection | Tenant RBAC |
| Phase 3 | Tenant provisioning, owner invitation + `NotificationPort` local adapter, lifecycle & subscription precedence, discovery index writes, platform operator lifecycle, audited verified owner recovery | Gym operations, production email provider provisioning |
| Phase 4 | Versioned permission catalog, custom roles, staff invitations, scope-aware delegation, membership management, customer-access boundary contract | Branch product rules |
| Phase 5 | Foundation regression suite and contract freeze | Frontend apps |
| Phase 6 | Fast & Fit backend increments (reviewing legacy code/rules per increment for behavioral parity; branch-scoped delegation in 6A; non-exclusive customer linking in 6B) | Production cutover |
| Phase 7 | Website, admin, and portal (path-based `/t/:tenantId` routing) | Schema invention in the UI |
| Phase 8 | Approved production migration, optional clone rehearsal (`tools/legacy-clone`), reconciliation, and rollback execution | Unapproved live writes |

## Allowed while Gate 0 is open

- Updating architecture and Gate 0 planning documents
- Retaining the Dockerized Firebase emulator (`infrastructure/emulator`)
- Preserving `tools/legacy-clone` without executing it
- Reviewing legacy source code, schema definitions, business rules, and workflows as a behavioral reference

## Not allowed while Gate 0 is open

- Closing Gate 0 without explicit owner approval
- Starting NestJS, Next.js, or product-module scaffolding
- Provisioning cloud projects, enabling paid services (e.g., Identity Platform / Blaze / email provider), or using production credentials
- Executing `tools/legacy-clone` against production
- Modifying the existing production application, Firebase resources, or validated business logic
