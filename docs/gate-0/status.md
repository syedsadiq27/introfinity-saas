# Gate 0 status

**Status:** Closed — Owner approved 2026-12-19  
**Date:** 2026-12-19  
**Next authorized phase:** Phase 1 only (stop at Gate 1 for approval)

All 22 architectural decisions (`ADR-001` through `ADR-022`), all Gate 0 policy decisions (including the paired permission-to-scope delegation invariant), and all 6 foundation Phase 0 specifications are approved. Legacy Fast & Fit behavioral reference extraction is scoped to Phase 6 per-increment gates (`6A`–`6F`).

## Completed Phase 0 deliverables ready for owner review

1. **Approved ADR register (`ADR-001`–`ADR-022`) & policy decisions** — [../../northstar.md](../../northstar.md) (Section 2), [blocking-decisions.md](blocking-decisions.md)
2. **Domain glossary** — [../../northstar.md](../../northstar.md) (Section 5)
3. **Actor & permission matrix + protected capabilities** — [../../northstar.md](../../northstar.md) (Section 5)
4. **Tenant lifecycle & subscription precedence matrix** — [../../northstar.md](../../northstar.md) (Section 6)
5. **Foundation threat model** — [../../northstar.md](../../northstar.md) (Section 8)
6. **Finalized foundation API contract inventory (v1)** — [../../implementation.md](../../implementation.md) (Section 5)
7. **Foundation Firestore field, transaction & composite index specification** — [../architecture/proposed-schema.md](../architecture/proposed-schema.md)
8. **Capability map, acceptance criteria, and Gate 0 vs. implementation split** — [capability-map.md](capability-map.md), [acceptance-criteria.md](acceptance-criteria.md), [decision-vs-implementation.md](decision-vs-implementation.md)

## Scoped to Phase 6 (not blocking Gate 0)

- **Legacy Fast & Fit behavioral reference extraction** — Scoped to Phase 6 increments (`6A`–`6F`) so Phases 1–5 foundation can proceed independently with deterministic synthetic seeds.

## Explicit non-actions

- Existing production application, Firebase resources, and validated business logic are unchanged
- `tools/legacy-clone` is preserved and has not been executed
- No cloud provisioning, paid services, or production credentials have been requested or created
- No frontend scaffolding or Phase 2+ implementation has started
