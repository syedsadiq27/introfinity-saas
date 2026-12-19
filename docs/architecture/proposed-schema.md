# Greenfield Firestore foundation schema and index specification

**Status:** Complete for Gate 0 review (pending owner approval to close Gate 0)  
**Date:** 2026-12-19

This tenant-scoped data model is designed independently for the greenfield SaaS platform (ADR-022). It does not inherit legacy collection structures or architectural constraints.

## Foundation collections and field specifications

### `users/{uid}`
- `uid: string` (matches Firebase Auth UID and document ID)
- `email: string | null`
- `displayName: string | null`
- `status: 'active' | 'disabled'`
- `createdAt: Timestamp`, `updatedAt: Timestamp`
- **Invariant:** Self-service `PATCH /v1/me` updates only allowlisted profile fields (`displayName`). `status` is never caller-writable.

### `users/{uid}/tenantMemberships/{tenantId}` (Discovery reverse index — ADR-021)
- `tenantId: string` (matches document ID)
- `staff: { status: 'active' | 'suspended' | 'removed'; roleId: string } | null`
- `customer: { customerId: string; status: 'active' | 'unlinked' } | null`
- `updatedAt: Timestamp`
- **Invariant:** Discovery only — never used for authorization. `staff` and `customer` coexist independently without overwriting each other. Updated in the same transaction as the authoritative tenant-side document.

### `platformAdmins/{uid}`
- `uid: string` (matches document ID)
- `permissions: string[]` (subset of `platform:*` catalog keys)
- `status: 'active' | 'revoked'`
- `grantedByUid: string`, `createdAt: Timestamp`, `updatedAt: Timestamp`
- **Invariant:** Server-verified on every platform request; active status required alongside MFA (staging/prod) and freshness (`now - auth_time <= 300s`) on sensitive mutations.

### `platformAuditLogs/{eventId}`
- `eventId: string`
- `actorUid: string`
- `action: string`
- `targetType: 'tenant' | 'subscription' | 'platformAdmin' | 'invitation'`
- `targetId: string`
- `tenantId: string | null`
- `requestId: string`
- `metadata: Record<string, string | number | boolean | null>` (non-PII only; no tokens)
- `createdAt: Timestamp`
- **Invariant:** Append-only; never updated or deleted by application code.

### `invitationTokenIndex/{tokenHash}` (ADR-020)
- `tokenHash: string` (SHA-256 hex of raw token; matches document ID)
- `tenantId: string`
- `invitationId: string`
- `status: 'pending' | 'accepted' | 'revoked' | 'expired'`
- `expiresAt: Timestamp`, `updatedAt: Timestamp`
- **Invariant:** Written atomically with `tenants/{tenantId}/invitations/{invitationId}`. Raw token is never stored.

### `idempotencyKeys/{scopeHash}`
- `scopeHash: string` (SHA-256 of `actorUid + route + tenantId/platform + Idempotency-Key`)
- `requestHash: string` (SHA-256 of canonical request payload)
- `statusCode: number`
- `responseBody: Record<string, unknown>`
- `createdAt: Timestamp`, `expiresAt: Timestamp`
- **Invariant:** Same key + same `requestHash` returns stored response; same key + different `requestHash` returns `409 IDEMPOTENCY_CONFLICT`.

### `tenants/{tenantId}`
- `tenantId: string` (opaque non-sequential ID; matches document ID)
- `name: string`
- `slug: string`
- `status: 'pending' | 'active' | 'suspended' | 'archived'`
- `activeOwnerCount: number` (transactional counter enforcing `activeOwnerCount >= 1` once active)
- `createdByUid: string`, `createdAt: Timestamp`, `updatedAt: Timestamp`

### `tenants/{tenantId}/memberships/{uid}` (Authoritative staff membership)
- `uid: string` (matches document ID)
- `tenantId: string`
- `roleId: string` (`'owner'` or custom role ID)
- `status: 'active' | 'suspended' | 'removed'`
- `scope: { type: 'tenant' } | { type: 'branches'; branchIds: string[] }`
- `invitedByUid: string | null`, `createdAt: Timestamp`, `updatedAt: Timestamp`
- **Invariant:** Authoritative source for staff authorization. Removing or demoting the last active `owner` (`activeOwnerCount === 1`) is rejected inside a Firestore transaction.

### `tenants/{tenantId}/roles/{roleId}`
- `roleId: string` (`'owner'` for protected system role; opaque ID for custom roles)
- `tenantId: string`
- `name: string`
- `isSystem: boolean` (`true` only for `'owner'`)
- `permissions: string[]` (validated against backend catalog; non-empty)
- `catalogVersion: number`
- `status: 'active' | 'archived'`
- `createdByUid: string`, `createdAt: Timestamp`, `updatedAt: Timestamp`
- **Invariant:** System `'owner'` role cannot be archived or edited via custom role APIs. Archiving a role assigned to active memberships is rejected.

### `tenants/{tenantId}/invitations/{invitationId}`
- `invitationId: string`
- `tenantId: string`
- `kind: 'owner_bootstrap' | 'owner_recovery' | 'staff'`
- `recipientEmail: string` (lowercased, trimmed)
- `roleId: string`
- `scope: { type: 'tenant' } | { type: 'branches'; branchIds: string[] }`
- `tokenHash: string`
- `status: 'pending' | 'accepted' | 'revoked' | 'expired'`
- `invitedByUid: string`
- `verificationNote: string | null` (required for `owner_recovery`, non-PII)
- `expiresAt: Timestamp`, `acceptedByUid: string | null`, `acceptedAt: Timestamp | null`, `createdAt: Timestamp`
- **Invariant:** Single-use; acceptance verifies caller verified email matches `recipientEmail`, status is `pending`, `now < expiresAt`, and rechecks role/scope constraints.

### `tenants/{tenantId}/subscriptions/{subscriptionId}`
- `subscriptionId: string` (`'current'` for active v1 manual record)
- `tenantId: string`
- `planCode: string`
- `status: 'trial' | 'active' | 'past_due' | 'suspended' | 'canceled'`
- `effectiveFrom: Timestamp`, `effectiveUntil: Timestamp | null`
- `updatedByUid: string`, `updatedAt: Timestamp`

### `tenants/{tenantId}/settings/{settingId}`
- `settingId: string` (`'general'`)
- `tenantId: string`
- `displayName: string`
- `timezone: string` (IANA timezone)
- `currency: string` (ISO-4217 currency code)
- `locale: string`
- `updatedByUid: string`, `updatedAt: Timestamp`

### `tenants/{tenantId}/auditLogs/{eventId}`
- `eventId: string`, `tenantId: string`, `actorUid: string`, `action: string`, `targetType: string`, `targetId: string`, `requestId: string`, `metadata: Record<string, string | number | boolean | null>`, `createdAt: Timestamp`
- **Invariant:** Append-only; non-PII metadata only.

## Transactional write boundaries

| Operation | Documents written in one Firestore transaction |
|---|---|
| Provision tenant | `idempotencyKeys/{scopeHash}`, `tenants/{tenantId}`, `roles/owner`, `subscriptions/current`, `settings/general`, `invitations/{invId}`, `invitationTokenIndex/{tokenHash}`, `platformAuditLogs/{eventId}` |
| Accept invitation | `idempotencyKeys/{scopeHash}`, `invitationTokenIndex/{tokenHash}`, `tenants/{tenantId}/invitations/{invId}`, `tenants/{tenantId}` (status/`activeOwnerCount` if owner), `tenants/{tenantId}/memberships/{uid}`, `users/{uid}/tenantMemberships/{tenantId}`, `tenants/{tenantId}/auditLogs/{eventId}` |
| Update/suspend/remove staff membership | `tenants/{tenantId}` (read/update `activeOwnerCount`), `tenants/{tenantId}/memberships/{uid}`, `users/{uid}/tenantMemberships/{tenantId}`, `tenants/{tenantId}/auditLogs/{eventId}` |
| Transfer ownership | `tenants/{tenantId}`, `tenants/{tenantId}/memberships/{fromUid}`, `tenants/{tenantId}/memberships/{toUid}`, `users/{fromUid}/tenantMemberships/{tenantId}`, `users/{toUid}/tenantMemberships/{tenantId}`, `tenants/{tenantId}/auditLogs/{eventId}` |

## Product collections (Fast & Fit — detailed in Phase 6)

```text
tenants/{tenantId}/branches/{branchId}         # Phase 6A
tenants/{tenantId}/customers/{customerId}      # Phase 6B
tenants/{tenantId}/membershipPlans/{planId}    # Phase 6C
tenants/{tenantId}/gymMemberships/{id}         # Phase 6C
tenants/{tenantId}/payments/{paymentId}        # Phase 6D
```

## Query and composite index matrix

| Use case | Path | Filter / Order | Composite index required |
|---|---|---|---|
| Read own profile | `users/{verifiedUid}` | Direct get | None |
| List own tenants (discovery only) | `users/{verifiedUid}/tenantMemberships` | `orderBy(updatedAt desc)`, `limit` | Single-field default |
| Authorize staff operation | `tenants/{verifiedTenantId}/memberships/{verifiedUid}` | Direct get | None |
| Accept invitation | `invitationTokenIndex/{tokenHash}` -> tenant invitation | Direct gets | None |
| List platform tenants | `tenants` | Optional `status ==`, `orderBy(createdAt desc)`, cursor `limit` | `(status ASC, createdAt DESC)` |
| List platform audit logs | `platformAuditLogs` | Optional `tenantId ==`, `orderBy(createdAt desc)`, cursor `limit` | `(tenantId ASC, createdAt DESC)` |
| List tenant memberships | `tenants/{tenantId}/memberships` | Optional `status ==`, `orderBy(createdAt desc)`, cursor `limit` | `(status ASC, createdAt DESC)` |
| List tenant invitations | `tenants/{tenantId}/invitations` | Optional `status ==`, `orderBy(createdAt desc)`, cursor `limit` | `(status ASC, createdAt DESC)` |
| List tenant audit logs | `tenants/{tenantId}/auditLogs` | Optional `action ==`, `orderBy(createdAt desc)`, cursor `limit` | `(action ASC, createdAt DESC)` |

Client SDKs do not read or write these collections directly. Firestore and Storage security rules deny all client access. The Admin SDK still enforces server-side authorization on every request.

Local development and integration testing populate this schema in the Dockerized emulator using synthetic, deterministic seed data.
