'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Lock,
  Plus,
  ShieldCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import {
  ApiClientError,
  platformQueryKeys,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  formatDateTime,
  Input,
  Label,
  Skeleton,
} from '@saas/ui';
import { AdminShell } from '@/components/admin-shell';
import {
  useAdminAuth,
  type PlatformPermissionKey,
} from '@/providers/admin-auth-provider';

type ListAdminsResponse = components['schemas']['ListPlatformAdminsResponse'];
type PlatformAdminRecord = components['schemas']['PlatformAdminRecord'];

const PAGE_LIMIT = 25;

function OperatorsContent() {
  const queryClient = useQueryClient();
  const { apiClient, platformMe, handleSensitiveError } = useAdminAuth();

  const currentUid = platformMe?.operator.uid ?? '';
  const availablePermissions = platformMe?.availablePermissions ?? [];

  const [cursorStack, setCursorStack] = React.useState<
    Array<string | undefined>
  >([undefined]);
  const currentCursor = cursorStack[cursorStack.length - 1];

  const [grantOpen, setGrantOpen] = React.useState(false);
  const [editingOperator, setEditingOperator] =
    React.useState<PlatformAdminRecord | null>(null);
  const [identifierMode, setIdentifierMode] = React.useState<'email' | 'uid'>(
    'email'
  );
  const [targetEmail, setTargetEmail] = React.useState('');
  const [targetUid, setTargetUid] = React.useState('');
  const [selectedPermissions, setSelectedPermissions] = React.useState<
    PlatformPermissionKey[]
  >([]);
  const [formError, setFormError] = React.useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] =
    React.useState<PlatformAdminRecord | null>(null);
  const [revokeError, setRevokeError] = React.useState<string | null>(null);

  const adminsQuery = useQuery<ListAdminsResponse, ApiClientError>({
    queryKey: platformQueryKeys.admins({ cursor: currentCursor ?? null }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/platform/admins', {
          params: {
            query: {
              limit: PAGE_LIMIT,
              ...(currentCursor ? { cursor: currentCursor } : {}),
            },
          },
        })
      ),
  });

  const admins = adminsQuery.data?.data ?? [];
  const nextCursor = adminsQuery.data?.page.nextCursor ?? null;

  const activeManagerCount = admins.filter(
    (entry) =>
      entry.status === 'active' &&
      entry.permissions.includes('platform:admins:manage')
  ).length;

  const permissionLabel = (key: PlatformPermissionKey) =>
    availablePermissions.find((entry) => entry.key === key)?.label ?? key;

  const openGrantDialog = () => {
    setEditingOperator(null);
    setIdentifierMode('email');
    setTargetEmail('');
    setTargetUid('');
    setSelectedPermissions(['platform:tenants:read']);
    setFormError(null);
    setGrantOpen(true);
  };

  const openEditDialog = (operator: PlatformAdminRecord) => {
    setEditingOperator(operator);
    setIdentifierMode('uid');
    setTargetUid(operator.uid);
    setTargetEmail(operator.email ?? '');
    setSelectedPermissions([...operator.permissions]);
    setFormError(null);
    setGrantOpen(true);
  };

  const upsertMutation = useMutation({
    mutationFn: async () => {
      const body = editingOperator
        ? { uid: editingOperator.uid, permissions: selectedPermissions }
        : identifierMode === 'email'
          ? {
              email: targetEmail.trim().toLowerCase(),
              permissions: selectedPermissions,
            }
          : { uid: targetUid.trim(), permissions: selectedPermissions };

      return unwrapApiResponse(
        await apiClient.POST('/v1/platform/admins', {
          body,
        })
      );
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['platform', 'admins'] }),
        queryClient.invalidateQueries({ queryKey: ['platform', 'audit'] }),
      ]);
      setGrantOpen(false);
      setEditingOperator(null);
      setFormError(null);
    },
    onError: (err) => {
      if (handleSensitiveError(err, () => upsertMutation.mutate())) {
        return;
      }
      setFormError(
        err instanceof Error
          ? err.message
          : 'Unable to save operator permissions.'
      );
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (uid: string) =>
      unwrapApiResponse(
        await apiClient.DELETE('/v1/platform/admins/{uid}', {
          params: { path: { uid } },
        })
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['platform', 'admins'] }),
        queryClient.invalidateQueries({ queryKey: ['platform', 'audit'] }),
      ]);
      setRevokeTarget(null);
      setRevokeError(null);
    },
    onError: (err) => {
      if (
        revokeTarget &&
        handleSensitiveError(err, () => revokeMutation.mutate(revokeTarget.uid))
      ) {
        return;
      }
      setRevokeError(
        err instanceof Error ? err.message : 'Unable to revoke operator access.'
      );
    },
  });

  const togglePermission = (key: PlatformPermissionKey) => {
    setSelectedPermissions((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleSaveSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!editingOperator) {
      if (identifierMode === 'email' && !targetEmail.trim()) {
        setFormError('Enter an existing account email address.');
        return;
      }
      if (identifierMode === 'uid' && !targetUid.trim()) {
        setFormError('Enter an existing account ID.');
        return;
      }
    }
    if (selectedPermissions.length === 0) {
      setFormError('Select at least one platform permission.');
      return;
    }
    upsertMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Platform Operators
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Grant least-privilege control-plane permissions and revoke operator
            access with last-manager protection.
          </p>
        </div>

        <Button onClick={openGrantDialog}>
          <Plus className="h-4 w-4" />
          Grant operator access
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-xs">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-slate-700" />
          <div>
            <p className="font-semibold text-slate-900">
              Last-Manager & Self-Edit Safeguards
            </p>
            <p className="mt-0.5 leading-relaxed">
              Operators cannot modify or revoke their own permissions, and the
              final active operator manager cannot be demoted or removed.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-xs">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-700" />
          <div>
            <p className="font-semibold text-slate-900">
              Recent Verification & MFA Policy
            </p>
            <p className="mt-0.5 leading-relaxed">
              Permission grants and revocations require sign-in verification
              within 5 minutes.{' '}
              {platformMe?.operator.mfaRequired
                ? 'Authenticator MFA is enforced in this environment.'
                : 'Authenticator MFA is automatically enforced in staging and production.'}
            </p>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Authorized Operators</CardTitle>
          <CardDescription>
            Active and revoked control-plane operator records.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {adminsQuery.error ? (
            <ErrorAlert
              title="Unable to load platform operators"
              message={adminsQuery.error.message}
              code={adminsQuery.error.code}
              requestId={adminsQuery.error.requestId}
            />
          ) : adminsQuery.isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : admins.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No operators found"
              description="Grant platform permissions to authorize operators."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="pb-2.5 pr-4">Operator</th>
                      <th className="pb-2.5 pr-4">Status</th>
                      <th className="pb-2.5 pr-4">Permissions</th>
                      <th className="pb-2.5 pr-4">Updated</th>
                      <th className="pb-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {admins.map((operator) => {
                      const isSelf = operator.uid === currentUid;
                      const isActiveManager =
                        operator.status === 'active' &&
                        operator.permissions.includes('platform:admins:manage');
                      const isLastManager =
                        isActiveManager && activeManagerCount <= 1;

                      return (
                        <tr key={operator.uid}>
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-[var(--ink-primary)]">
                                {operator.displayName ||
                                  operator.email ||
                                  operator.uid}
                              </span>
                              {isSelf ? <Badge tone="brand">You</Badge> : null}
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                              {operator.email ?? 'No email cached'} ·{' '}
                              <span className="font-mono">{operator.uid}</span>
                            </p>
                          </td>
                          <td className="py-3.5 pr-4">
                            <Badge
                              tone={
                                operator.status === 'active'
                                  ? 'success'
                                  : 'neutral'
                              }
                            >
                              {operator.status === 'active'
                                ? 'Active'
                                : 'Revoked'}
                            </Badge>
                          </td>
                          <td className="py-3.5 pr-4">
                            <div className="flex max-w-md flex-wrap gap-1">
                              {operator.permissions.map((perm) => (
                                <Badge key={perm} tone="neutral">
                                  {permissionLabel(perm)}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="whitespace-nowrap py-3.5 pr-4 text-[var(--ink-muted)]">
                            {formatDateTime(operator.updatedAt)}
                          </td>
                          <td className="whitespace-nowrap py-3.5 text-right">
                            {isSelf ? (
                              <span className="text-[11px] text-[var(--ink-muted)]">
                                Self-edit protected
                              </span>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => openEditDialog(operator)}
                                >
                                  {operator.status === 'revoked'
                                    ? 'Re-grant'
                                    : 'Edit'}
                                </Button>
                                {operator.status === 'active' ? (
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    disabled={isLastManager}
                                    title={
                                      isLastManager
                                        ? 'Cannot revoke the last active operator manager'
                                        : 'Revoke operator access'
                                    }
                                    onClick={() => {
                                      setRevokeError(null);
                                      setRevokeTarget(operator);
                                    }}
                                  >
                                    <UserMinus className="h-3.5 w-3.5" />
                                    Revoke
                                  </Button>
                                ) : null}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-4">
                <p className="text-xs text-[var(--ink-muted)]">
                  Page {cursorStack.length} · Showing {admins.length}{' '}
                  operator(s)
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={cursorStack.length <= 1}
                    onClick={() =>
                      setCursorStack((prev) =>
                        prev.length > 1 ? prev.slice(0, -1) : prev
                      )
                    }
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!nextCursor}
                    onClick={() => {
                      if (nextCursor) {
                        setCursorStack((prev) => [...prev, nextCursor]);
                      }
                    }}
                  >
                    Next
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={grantOpen}
        onOpenChange={(open) => {
          setGrantOpen(open);
          if (!open) {
            setFormError(null);
          }
        }}
      >
        <DialogContent
          title={
            editingOperator
              ? 'Update Operator Permissions'
              : 'Grant Platform Operator Access'
          }
          description="Assign only the permissions required for this operator's responsibilities."
          className="max-h-[90vh] max-w-lg overflow-y-auto"
        >
          <form onSubmit={handleSaveSubmit} className="space-y-4">
            {formError ? (
              <ErrorAlert
                title="Unable to save permissions"
                message={formError}
              />
            ) : null}

            {editingOperator ? (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] px-3.5 py-2.5 text-xs">
                <p className="font-medium text-[var(--ink-primary)]">
                  {editingOperator.displayName ||
                    editingOperator.email ||
                    editingOperator.uid}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
                  {editingOperator.uid}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIdentifierMode('email')}
                    className={
                      identifierMode === 'email'
                        ? 'rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white'
                        : 'rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)]'
                    }
                  >
                    Lookup by Email
                  </button>
                  <button
                    type="button"
                    onClick={() => setIdentifierMode('uid')}
                    className={
                      identifierMode === 'uid'
                        ? 'rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white'
                        : 'rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)]'
                    }
                  >
                    Account ID
                  </button>
                </div>

                {identifierMode === 'email' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="operator-email">
                      Existing Account Email
                    </Label>
                    <Input
                      id="operator-email"
                      type="email"
                      value={targetEmail}
                      onChange={(event) => setTargetEmail(event.target.value)}
                      placeholder="operator@company.com"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="operator-uid">Account ID</Label>
                    <Input
                      id="operator-uid"
                      value={targetUid}
                      onChange={(event) => setTargetUid(event.target.value)}
                      placeholder="Existing user identifier"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label>Platform Permissions</Label>
              <div className="space-y-2">
                {availablePermissions.map((perm) => {
                  const checked = selectedPermissions.includes(perm.key);
                  return (
                    <label
                      key={perm.key}
                      className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePermission(perm.key)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                      />
                      <div>
                        <p className="font-semibold text-[var(--ink-primary)]">
                          {perm.label}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                          {perm.description}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setGrantOpen(false)}
                disabled={upsertMutation.isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={upsertMutation.isPending}>
                {upsertMutation.isPending
                  ? 'Saving…'
                  : editingOperator
                    ? 'Save permissions'
                    : 'Grant access'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRevokeTarget(null);
            setRevokeError(null);
          }
        }}
      >
        <DialogContent
          title="Revoke Platform Operator Access"
          description="Immediately removes all platform administration capabilities for this operator."
        >
          <div className="space-y-4">
            {revokeError ? (
              <ErrorAlert title="Revocation blocked" message={revokeError} />
            ) : null}

            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="font-semibold">
                  {revokeTarget?.displayName ||
                    revokeTarget?.email ||
                    revokeTarget?.uid}
                </p>
                <p className="mt-0.5">
                  This action is recorded in the platform audit log. Access can
                  be re-granted later if needed.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setRevokeTarget(null)}
                disabled={revokeMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={revokeMutation.isPending || !revokeTarget}
                onClick={() => {
                  if (revokeTarget) {
                    revokeMutation.mutate(revokeTarget.uid);
                  }
                }}
              >
                {revokeMutation.isPending ? 'Revoking…' : 'Confirm revoke'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function AdminOperatorsPage() {
  return (
    <AdminShell requiredPermissions={['platform:admins:manage']}>
      <OperatorsContent />
    </AdminShell>
  );
}
