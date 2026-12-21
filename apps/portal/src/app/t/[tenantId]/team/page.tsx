'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Mail,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
  formatDateTime,
  formatStatusLabel,
} from '@saas/ui';
import { SettingsSectionNav } from '@/components/settings/SettingsSectionNav';
import { useIdempotencyKey } from '@/hooks/use-idempotency-key';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type TeamTab = 'staff' | 'invitations' | 'roles';

const PERMISSION_PRESETS: Array<{
  label: string;
  description: string;
  keys: string[];
}> = [
  {
    label: 'Front Desk',
    description: 'Members, memberships, inquiries & payment collection',
    keys: [
      'tenant:customers:read',
      'tenant:customers:write',
      'tenant:inquiries:read',
      'tenant:inquiries:write',
      'tenant:invoices:read',
      'tenant:invoices:write',
      'tenant:payments:read',
      'tenant:payments:record',
      'tenant:notifications:read',
      'tenant:notifications:send',
      'gym:plans:read',
      'gym:memberships:read',
      'gym:memberships:write',
    ],
  },
  {
    label: 'Accountant',
    description: 'Invoices, payments, refunds & financial reports',
    keys: [
      'tenant:customers:read',
      'tenant:invoices:read',
      'tenant:invoices:write',
      'tenant:invoices:void',
      'tenant:payments:read',
      'tenant:payments:record',
      'tenant:payments:reverse',
      'tenant:credit_notes:issue',
      'tenant:refunds:issue',
      'tenant:reports:read',
      'tenant:audit:read',
    ],
  },
  {
    label: 'Branch Manager',
    description: 'Full branch operations including reports & plans',
    keys: [
      'tenant:branches:read',
      'tenant:customers:read',
      'tenant:customers:write',
      'tenant:inquiries:read',
      'tenant:inquiries:write',
      'tenant:invoices:read',
      'tenant:invoices:write',
      'tenant:payments:read',
      'tenant:payments:record',
      'tenant:reports:read',
      'tenant:notifications:read',
      'tenant:notifications:send',
      'gym:plans:read',
      'gym:plans:write',
      'gym:memberships:read',
      'gym:memberships:write',
    ],
  },
];

function permissionCategory(key: string): string {
  if (key.startsWith('gym:')) {
    return 'Gym Plans & Memberships';
  }
  if (
    key.startsWith('tenant:invoices:') ||
    key.startsWith('tenant:payments:') ||
    key.startsWith('tenant:credit_notes:') ||
    key.startsWith('tenant:refunds:')
  ) {
    return 'Billing & Payment Collection';
  }
  if (key.startsWith('tenant:reports:') || key.startsWith('tenant:audit:')) {
    return 'Financial Reports & Audit';
  }
  if (key.startsWith('tenant:customers:')) {
    return 'Member Directory';
  }
  if (
    key.startsWith('tenant:inquiries:') ||
    key.startsWith('tenant:website:')
  ) {
    return 'Inquiries & Website';
  }
  if (key.startsWith('tenant:notifications:')) {
    return 'Reminders & Notifications';
  }
  return 'Workspace, Branches & Team';
}

function humanPermissionLabel(key: string): string {
  const parts = key.split(':').slice(1);
  return parts.map((p) => formatStatusLabel(p)).join(' — ');
}

export default function TeamAndRolesPage() {
  const { apiClient, user } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const inviteIdem = useIdempotencyKey();

  const [tab, setTab] = React.useState<TeamTab>('staff');

  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [inviteEmail, setInviteEmail] = React.useState('');
  const [inviteRoleId, setInviteRoleId] = React.useState('');
  const [inviteScopeType, setInviteScopeType] = React.useState<
    'tenant' | 'branches'
  >('tenant');
  const [inviteBranchIds, setInviteBranchIds] = React.useState<string[]>([]);

  const [editStaffTarget, setEditStaffTarget] = React.useState<{
    uid: string;
    label: string;
    roleId: string;
    status: 'active' | 'suspended';
    scopeType: 'tenant' | 'branches';
    branchIds: string[];
  } | null>(null);

  const [removeStaffTarget, setRemoveStaffTarget] = React.useState<{
    uid: string;
    label: string;
  } | null>(null);
  const [revokeInviteTarget, setRevokeInviteTarget] = React.useState<{
    invitationId: string;
    recipientEmail: string;
  } | null>(null);
  const [deleteRoleTarget, setDeleteRoleTarget] = React.useState<{
    roleId: string;
    name: string;
  } | null>(null);

  const [roleDialogOpen, setRoleDialogOpen] = React.useState(false);
  const [editingRoleId, setEditingRoleId] = React.useState<string | null>(null);
  const [roleName, setRoleName] = React.useState('');
  const [rolePerms, setRolePerms] = React.useState<string[]>([]);

  const branchesQuery = useQuery({
    queryKey: keys.branches({ status: 'active' }),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/branches', {
          params: {
            path: { tenantId },
            query: { status: 'active', limit: 50 },
          },
        })
      ),
  });

  const rolesQuery = useQuery({
    queryKey: keys.roles(),
    enabled: can('tenant:roles:read'),
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/roles', {
          params: { path: { tenantId }, query: { limit: 100 } },
        })
      ),
  });

  const permissionsQuery = useQuery({
    queryKey: keys.permissions(),
    enabled: roleDialogOpen && can('tenant:roles:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/permissions', {
          params: { path: { tenantId } },
        })
      ),
  });

  const staffQuery = useQuery({
    queryKey: keys.staffMemberships({ limit: 50 }),
    enabled: tab === 'staff' && can('tenant:memberships:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/memberships', {
          params: { path: { tenantId }, query: { limit: 50 } },
        })
      ),
  });

  const invitationsQuery = useQuery({
    queryKey: keys.invitations({ limit: 50 }),
    enabled: tab === 'invitations' && can('tenant:memberships:invite'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/invitations', {
          params: { path: { tenantId }, query: { limit: 50 } },
        })
      ),
  });

  const branches = branchesQuery.data?.data ?? [];
  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.name])),
    [branches]
  );
  const roles = rolesQuery.data?.data ?? [];
  const roleNameById = React.useMemo(
    () => new Map(roles.map((r) => [r.roleId, r.name])),
    [roles]
  );
  const delegablePermissions = React.useMemo(
    () => (permissionsQuery.data?.permissions ?? []).filter((p) => p.delegable),
    [permissionsQuery.data]
  );

  const groupedPermissions = React.useMemo(() => {
    const groups = new Map<string, typeof delegablePermissions>();
    for (const perm of delegablePermissions) {
      const cat = permissionCategory(perm.key);
      const list = groups.get(cat) ?? [];
      list.push(perm);
      groups.set(cat, list);
    }
    return Array.from(groups.entries());
  }, [delegablePermissions]);

  const inviteMutation = useMutation({
    mutationFn: async () => {
      if (inviteScopeType === 'branches' && inviteBranchIds.length === 0) {
        throw new Error('Select at least one branch for branch-scoped staff');
      }
      const body = {
        recipientEmail: inviteEmail.trim(),
        roleId: inviteRoleId,
        scope:
          inviteScopeType === 'tenant'
            ? ({ type: 'tenant' } as const)
            : ({ type: 'branches', branchIds: inviteBranchIds } as const),
      };
      const idempotencyKey = inviteIdem.resolveKey(body);
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/invitations', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        })
      );
    },
    onSuccess: async () => {
      inviteIdem.resetKey();
      setInviteOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.invitations() });
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: async (invitationId: string) =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/invitations/{invitationId}/revoke',
          { params: { path: { tenantId, invitationId } } }
        )
      ),
    onSuccess: async () => {
      setRevokeInviteTarget(null);
      await queryClient.invalidateQueries({ queryKey: keys.invitations() });
    },
  });

  const updateStaffMutation = useMutation({
    mutationFn: async () => {
      if (!editStaffTarget) {
        throw new Error('No staff member selected');
      }
      if (
        editStaffTarget.scopeType === 'branches' &&
        editStaffTarget.branchIds.length === 0
      ) {
        throw new Error('Select at least one branch');
      }
      return unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/memberships/{uid}', {
          params: { path: { tenantId, uid: editStaffTarget.uid } },
          body: {
            roleId: editStaffTarget.roleId,
            status: editStaffTarget.status,
            scope:
              editStaffTarget.scopeType === 'tenant'
                ? ({ type: 'tenant' } as const)
                : ({
                    type: 'branches',
                    branchIds: editStaffTarget.branchIds,
                  } as const),
          },
        })
      );
    },
    onSuccess: async () => {
      setEditStaffTarget(null);
      await queryClient.invalidateQueries({
        queryKey: keys.staffMemberships(),
      });
    },
  });

  const removeStaffMutation = useMutation({
    mutationFn: async (uid: string) =>
      unwrapApiResponse(
        await apiClient.DELETE('/v1/tenants/{tenantId}/memberships/{uid}', {
          params: { path: { tenantId, uid } },
        })
      ),
    onSuccess: async () => {
      setRemoveStaffTarget(null);
      await queryClient.invalidateQueries({
        queryKey: keys.staffMemberships(),
      });
    },
  });

  const saveRoleMutation = useMutation({
    mutationFn: async () => {
      if (rolePerms.length === 0) {
        throw new Error('Select at least one permission');
      }
      if (editingRoleId) {
        return unwrapApiResponse(
          await apiClient.PATCH('/v1/tenants/{tenantId}/roles/{roleId}', {
            params: { path: { tenantId, roleId: editingRoleId } },
            body: { name: roleName.trim(), permissions: rolePerms },
          })
        );
      }
      return unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/roles', {
          params: { path: { tenantId } },
          body: { name: roleName.trim(), permissions: rolePerms },
        })
      );
    },
    onSuccess: async () => {
      setRoleDialogOpen(false);
      await queryClient.invalidateQueries({ queryKey: keys.roles() });
    },
  });

  const deleteRoleMutation = useMutation({
    mutationFn: async (roleId: string) =>
      unwrapApiResponse(
        await apiClient.DELETE('/v1/tenants/{tenantId}/roles/{roleId}', {
          params: { path: { tenantId, roleId } },
        })
      ),
    onSuccess: async () => {
      setDeleteRoleTarget(null);
      await queryClient.invalidateQueries({ queryKey: keys.roles() });
    },
  });

  const staffList = staffQuery.data?.data ?? [];
  const invitations = invitationsQuery.data?.data ?? [];

  const toggleBranch = (
    current: string[],
    branchId: string,
    setter: (next: string[]) => void
  ) => {
    setter(
      current.includes(branchId)
        ? current.filter((id) => id !== branchId)
        : [...current, branchId]
    );
  };

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            Team, Invitations &amp; Roles
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Manage staff memberships, branch-scoped access, pending invitations,
            and custom permission roles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can('tenant:roles:write') ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                saveRoleMutation.reset();
                setEditingRoleId(null);
                setRoleName('');
                setRolePerms([]);
                setRoleDialogOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              New role
            </Button>
          ) : null}
          {can('tenant:memberships:invite') ? (
            <Button
              size="sm"
              onClick={() => {
                inviteIdem.resetKey();
                inviteMutation.reset();
                setInviteEmail('');
                const firstAssignable = roles.find((r) => r.roleId !== 'owner');
                setInviteRoleId(
                  firstAssignable?.roleId ?? roles[0]?.roleId ?? ''
                );
                setInviteScopeType('tenant');
                setInviteBranchIds([]);
                setInviteOpen(true);
              }}
            >
              <UserPlus className="h-4 w-4" />
              Invite staff
            </Button>
          ) : null}
        </div>
      </div>

      <SettingsSectionNav activeSection="team" />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
            {(
              [
                ['staff', 'Staff Members'],
                ['invitations', 'Invitations'],
                ['roles', 'Roles & Permissions'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  tab === key
                    ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-2xs'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'staff' ? (
          staffQuery.isError ? (
            <div className="p-5">
              <ErrorAlert message={staffQuery.error.message} />
            </div>
          ) : staffQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : staffList.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="No staff members found"
                description="Invite staff members to delegate branch operations."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Staff Member</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Branch Scope</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {staffList.map((m) => {
                    const label = m.displayName || m.email || m.uid;
                    return (
                      <tr key={m.uid}>
                        <td className="px-5 py-3.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-[var(--ink-primary)]">
                              {label}
                            </span>
                            {m.uid === user?.uid ? (
                              <Badge tone="brand">You</Badge>
                            ) : null}
                          </div>
                          {m.email && m.displayName ? (
                            <p className="text-xs text-[var(--ink-muted)]">
                              {m.email}
                            </p>
                          ) : null}
                          <p className="font-mono text-[10px] text-[var(--ink-muted)]">
                            ID: {m.uid}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs font-medium">
                          {roleNameById.get(m.roleId) ?? m.roleId}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                          {m.scope.type === 'tenant'
                            ? 'All branches'
                            : m.scope.branchIds
                                .map((id) => branchNameById.get(id) ?? id)
                                .join(', ')}
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge
                            tone={m.status === 'active' ? 'success' : 'warning'}
                          >
                            {formatStatusLabel(m.status)}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {can('tenant:memberships:write') &&
                          m.roleId !== 'owner' &&
                          m.uid !== user?.uid ? (
                            <div className="inline-flex items-center gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  updateStaffMutation.reset();
                                  setEditStaffTarget({
                                    uid: m.uid,
                                    label,
                                    roleId: m.roleId,
                                    status:
                                      m.status === 'suspended'
                                        ? 'suspended'
                                        : 'active',
                                    scopeType: m.scope.type,
                                    branchIds:
                                      m.scope.type === 'branches'
                                        ? m.scope.branchIds
                                        : [],
                                  });
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Edit
                              </Button>
                              <span
                                aria-hidden="true"
                                className="mx-1 h-4 w-px bg-[var(--border-hairline)]"
                              />
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                disabled={removeStaffMutation.isPending}
                                onClick={() =>
                                  setRemoveStaffTarget({ uid: m.uid, label })
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Remove
                              </Button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {tab === 'invitations' ? (
          invitationsQuery.isError ? (
            <div className="p-5">
              <ErrorAlert message={invitationsQuery.error.message} />
            </div>
          ) : invitationsQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
            </div>
          ) : invitations.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Mail className="h-5 w-5" />}
                title="No invitations"
                description="Issued staff and member portal invitations appear here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Recipient</th>
                    <th className="px-4 py-3">Kind &amp; Role</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {invitations.map((inv) => (
                    <tr key={inv.invitationId}>
                      <td className="px-5 py-3.5 text-xs font-medium">
                        {inv.recipientEmail}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-secondary)]">
                        {formatStatusLabel(inv.kind)} ·{' '}
                        {roleNameById.get(inv.roleId) ?? inv.roleId}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                        {formatDateTime(inv.expiresAt)}
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge
                          tone={
                            inv.status === 'pending'
                              ? 'warning'
                              : inv.status === 'accepted'
                                ? 'success'
                                : 'neutral'
                          }
                        >
                          {formatStatusLabel(inv.status)}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {inv.status === 'pending' &&
                        can('tenant:memberships:invite') ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                            disabled={revokeInviteMutation.isPending}
                            onClick={() =>
                              setRevokeInviteTarget({
                                invitationId: inv.invitationId,
                                recipientEmail: inv.recipientEmail,
                              })
                            }
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Revoke
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {tab === 'roles' ? (
          rolesQuery.isError ? (
            <div className="p-5">
              <ErrorAlert message={rolesQuery.error.message} />
            </div>
          ) : rolesQuery.isLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-12 w-full" />
            </div>
          ) : roles.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title="No roles found"
                description="Create custom roles with granular permissions."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-5 py-3">Role</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Permissions</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {roles.map((r) => (
                    <tr key={r.roleId}>
                      <td className="px-5 py-3.5 font-medium text-[var(--ink-primary)]">
                        {r.name}
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone={r.isSystem ? 'brand' : 'neutral'}>
                          {r.isSystem ? 'System' : 'Custom'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[var(--ink-muted)]">
                        {r.permissions.length} permission
                        {r.permissions.length === 1 ? '' : 's'}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {!r.isSystem && can('tenant:roles:write') ? (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                saveRoleMutation.reset();
                                setEditingRoleId(r.roleId);
                                setRoleName(r.name);
                                setRolePerms(r.permissions);
                                setRoleDialogOpen(true);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                            <span
                              aria-hidden="true"
                              className="mx-1 h-4 w-px bg-[var(--border-hairline)]"
                            />
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                              disabled={deleteRoleMutation.isPending}
                              onClick={() =>
                                setDeleteRoleTarget({
                                  roleId: r.roleId,
                                  name: r.name,
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </Button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </Card>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent
          title="Invite Staff Member"
          description="Send a role-scoped invitation to add a team member."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              inviteMutation.mutate();
            }}
            className="space-y-4"
          >
            {inviteMutation.isError ? (
              <ErrorAlert
                message={inviteMutation.error.message}
                code={
                  inviteMutation.error instanceof ApiClientError
                    ? inviteMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="inv-email">Recipient Email</Label>
              <Input
                id="inv-email"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="staff@example.com"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-role">Role</Label>
              <Select
                id="inv-role"
                value={inviteRoleId}
                onChange={(e) => setInviteRoleId(e.target.value)}
                required
              >
                <option value="">Select role…</option>
                {roles
                  .filter((r) => r.roleId !== 'owner')
                  .map((r) => (
                    <option key={r.roleId} value={r.roleId}>
                      {r.name}
                    </option>
                  ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-scope">Access Scope</Label>
              <Select
                id="inv-scope"
                value={inviteScopeType}
                onChange={(e) =>
                  setInviteScopeType(e.target.value as 'tenant' | 'branches')
                }
              >
                <option value="tenant">All branches</option>
                <option value="branches">Specific branches only</option>
              </Select>
            </div>
            {inviteScopeType === 'branches' ? (
              <div className="space-y-1.5">
                <Label>Authorized Branches</Label>
                <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--border-hairline)] p-2.5">
                  {branches.map((b) => (
                    <label
                      key={b.branchId}
                      className="flex cursor-pointer items-center gap-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={inviteBranchIds.includes(b.branchId)}
                        onChange={() =>
                          toggleBranch(
                            inviteBranchIds,
                            b.branchId,
                            setInviteBranchIds
                          )
                        }
                      />
                      <span>
                        {b.name} ({b.currency})
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setInviteOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={inviteMutation.isPending}
              >
                {inviteMutation.isPending ? 'Sending…' : 'Send invitation'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editStaffTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setEditStaffTarget(null);
          }
        }}
      >
        <DialogContent
          title={`Edit ${editStaffTarget?.label ?? 'Staff Member'}`}
          description="Update assigned role, branch scope, or active/suspended status."
        >
          {editStaffTarget ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateStaffMutation.mutate();
              }}
              className="space-y-4"
            >
              {updateStaffMutation.isError ? (
                <ErrorAlert message={updateStaffMutation.error.message} />
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="staff-role">Role</Label>
                <Select
                  id="staff-role"
                  value={editStaffTarget.roleId}
                  onChange={(e) =>
                    setEditStaffTarget((s) =>
                      s ? { ...s, roleId: e.target.value } : null
                    )
                  }
                >
                  {roles
                    .filter((r) => r.roleId !== 'owner')
                    .map((r) => (
                      <option key={r.roleId} value={r.roleId}>
                        {r.name}
                      </option>
                    ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="staff-status">Status</Label>
                <Select
                  id="staff-status"
                  value={editStaffTarget.status}
                  onChange={(e) =>
                    setEditStaffTarget((s) =>
                      s
                        ? {
                            ...s,
                            status: e.target.value as 'active' | 'suspended',
                          }
                        : null
                    )
                  }
                >
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="staff-scope">Branch Scope</Label>
                <Select
                  id="staff-scope"
                  value={editStaffTarget.scopeType}
                  onChange={(e) =>
                    setEditStaffTarget((s) =>
                      s
                        ? {
                            ...s,
                            scopeType: e.target.value as 'tenant' | 'branches',
                          }
                        : null
                    )
                  }
                >
                  <option value="tenant">All branches</option>
                  <option value="branches">Specific branches</option>
                </Select>
              </div>
              {editStaffTarget.scopeType === 'branches' ? (
                <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--border-hairline)] p-2.5">
                  {branches.map((b) => (
                    <label
                      key={b.branchId}
                      className="flex cursor-pointer items-center gap-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={editStaffTarget.branchIds.includes(b.branchId)}
                        onChange={() =>
                          setEditStaffTarget((s) =>
                            s
                              ? {
                                  ...s,
                                  branchIds: s.branchIds.includes(b.branchId)
                                    ? s.branchIds.filter(
                                        (id) => id !== b.branchId
                                      )
                                    : [...s.branchIds, b.branchId],
                                }
                              : null
                          )
                        }
                      />
                      <span>{b.name}</span>
                    </label>
                  ))}
                </div>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditStaffTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={updateStaffMutation.isPending}
                >
                  {updateStaffMutation.isPending ? 'Saving…' : 'Save changes'}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={roleDialogOpen} onOpenChange={setRoleDialogOpen}>
        <DialogContent
          title={editingRoleId ? 'Edit Custom Role' : 'Create Custom Role'}
          description="Use a quick preset or customize individual permissions grouped by area."
          className="max-h-[90vh] max-w-2xl overflow-y-auto"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveRoleMutation.mutate();
            }}
            className="space-y-4"
          >
            {saveRoleMutation.isError ? (
              <ErrorAlert
                message={saveRoleMutation.error.message}
                code={
                  saveRoleMutation.error instanceof ApiClientError
                    ? saveRoleMutation.error.code
                    : undefined
                }
              />
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="role-name">Role Name</Label>
              <Input
                id="role-name"
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                placeholder="Front Desk Coordinator"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label>Quick Presets</Label>
              <div className="flex flex-wrap gap-2">
                {PERMISSION_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    type="button"
                    variant="secondary"
                    size="sm"
                    title={preset.description}
                    onClick={() => {
                      const available = new Set(
                        delegablePermissions.map((p) => p.key)
                      );
                      setRolePerms(preset.keys.filter((k) => available.has(k)));
                      if (!roleName.trim()) {
                        setRoleName(preset.label);
                      }
                    }}
                  >
                    {preset.label}
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setRolePerms([])}
                >
                  Clear all
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Permissions ({rolePerms.length} selected)</Label>
              {permissionsQuery.isLoading ? (
                <Skeleton className="h-32 w-full" />
              ) : (
                <div className="max-h-72 space-y-4 overflow-y-auto rounded-lg border border-[var(--border-hairline)] p-3">
                  {groupedPermissions.map(([category, perms]) => (
                    <div key={category} className="space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        {category}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {perms.map((perm) => (
                          <label
                            key={perm.key}
                            className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/50 p-2 text-xs hover:bg-[var(--surface-subtle)]"
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 accent-[var(--brand-primary)]"
                              checked={rolePerms.includes(perm.key)}
                              onChange={() =>
                                setRolePerms((prev) =>
                                  prev.includes(perm.key)
                                    ? prev.filter((k) => k !== perm.key)
                                    : [...prev, perm.key]
                                )
                              }
                            />
                            <div className="min-w-0">
                              <p className="font-medium text-[var(--ink-primary)]">
                                {humanPermissionLabel(perm.key)}
                              </p>
                              <p className="text-[11px] text-[var(--ink-muted)]">
                                {perm.description}
                              </p>
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRoleDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={saveRoleMutation.isPending}
              >
                {saveRoleMutation.isPending ? 'Saving…' : 'Save role'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removeStaffTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRemoveStaffTarget(null);
          }
        }}
        title={`Remove ${removeStaffTarget?.label ?? 'staff member'}?`}
        description="They will immediately lose access to this workspace. You can re-invite them later if needed."
        confirmLabel="Remove staff"
        loading={removeStaffMutation.isPending}
        error={
          removeStaffMutation.isError ? removeStaffMutation.error.message : null
        }
        onConfirm={() => {
          if (removeStaffTarget) {
            removeStaffMutation.mutate(removeStaffTarget.uid);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(revokeInviteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRevokeInviteTarget(null);
          }
        }}
        title={`Revoke invitation for ${revokeInviteTarget?.recipientEmail ?? ''}?`}
        description="The invitation link will no longer work."
        confirmLabel="Revoke invitation"
        loading={revokeInviteMutation.isPending}
        error={
          revokeInviteMutation.isError
            ? revokeInviteMutation.error.message
            : null
        }
        onConfirm={() => {
          if (revokeInviteTarget) {
            revokeInviteMutation.mutate(revokeInviteTarget.invitationId);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteRoleTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteRoleTarget(null);
          }
        }}
        title={`Delete role "${deleteRoleTarget?.name ?? ''}"?`}
        description="Custom roles that are no longer assigned can be permanently deleted."
        confirmLabel="Delete role"
        loading={deleteRoleMutation.isPending}
        error={
          deleteRoleMutation.isError ? deleteRoleMutation.error.message : null
        }
        onConfirm={() => {
          if (deleteRoleTarget) {
            deleteRoleMutation.mutate(deleteRoleTarget.roleId);
          }
        }}
      />
    </div>
  );
}
