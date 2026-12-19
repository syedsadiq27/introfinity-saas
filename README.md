# Fast & Fit — Multi-Tenant SaaS Platform

Gates 0–4 are closed (staging MFA verification, GitHub Actions CI execution, and slow unreachable-Firestore integration-test teardown remain explicitly pending). Phase 4 custom RBAC, scoped delegation, staff invitations, and explicit ownership transfer are verified and committed; Phase 5 stabilization review is authorized next. This is a greenfield SaaS platform using the existing Fast & Fit application as a behavioral and domain reference without inheriting legacy architectural constraints.

## Local emulator and API

Local development and integration testing run against the Dockerized Firebase emulator with synthetic, deterministic seed data. No production credentials are required.

```bash
./scripts/emulators-up.sh
pnpm install
pnpm seed:local
pnpm verify
pnpm test:integration
```

- Emulator UI: http://127.0.0.1:4000
- Auth: 127.0.0.1:9099
- Firestore: 127.0.0.1:8080
- Storage: 127.0.0.1:9199

Stop the emulator with `./scripts/emulators-down.sh`.

## Deferred migration tooling

`tools/legacy-clone` is preserved for optional Phase 8 migration rehearsal. Do not execute it during Gate 0 or Phases 1–7. See [docs/migration/local-clone-pipeline.md](docs/migration/local-clone-pipeline.md).

## Gate 0

See [docs/gate-0/status.md](docs/gate-0/status.md).
