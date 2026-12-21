'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Building2,
  Inbox,
  Mail,
  Phone,
  RefreshCw,
  Search,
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
  PageHeader,
  Select,
  Skeleton,
  StatCard,
  Textarea,
  type BadgeProps,
} from '@saas/ui';
import { AdminShell } from '@/components/admin-shell';
import { useAdminAuth } from '@/providers/admin-auth-provider';

type PlatformInquiry = components['schemas']['PlatformInquiryRecord'];
type ListInquiriesResponse =
  components['schemas']['ListPlatformInquiriesResponse'];

function statusTone(status: PlatformInquiry['status']): BadgeProps['tone'] {
  switch (status) {
    case 'new':
      return 'info';
    case 'contacted':
      return 'warning';
    case 'qualified':
      return 'success';
    default:
      return 'neutral';
  }
}

function kindLabel(kind: PlatformInquiry['kind']): string {
  switch (kind) {
    case 'demo_request':
      return 'Demo Request';
    case 'migration':
      return 'Migration Review';
    default:
      return 'General Contact';
  }
}

function PlatformInquiriesContent() {
  const { apiClient, hasPermission } = useAdminAuth();
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = React.useState<string>('');
  const [kindFilter, setKindFilter] = React.useState<string>('');
  const [search, setSearch] = React.useState('');
  const [selected, setSelected] = React.useState<PlatformInquiry | null>(null);
  const [editStatus, setEditStatus] =
    React.useState<PlatformInquiry['status']>('new');
  const [editNotes, setEditNotes] = React.useState('');
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const canWrite = hasPermission('platform:inquiries:write');
  const canCreateTenant = hasPermission('platform:tenants:create');

  const queryParams = {
    status: (statusFilter || undefined) as
      PlatformInquiry['status'] | undefined,
    kind: (kindFilter || undefined) as PlatformInquiry['kind'] | undefined,
    search: search.trim() || undefined,
    limit: 100,
  };

  const inquiriesQuery = useQuery({
    queryKey: platformQueryKeys.inquiries(queryParams),
    queryFn: async () => {
      const res = await apiClient.GET('/v1/platform/inquiries', {
        params: { query: queryParams },
      });
      return unwrapApiResponse(res) as ListInquiriesResponse;
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (input: {
      inquiryId: string;
      status: PlatformInquiry['status'];
      operatorNotes: string | null;
    }) => {
      const res = await apiClient.PATCH('/v1/platform/inquiries/{inquiryId}', {
        params: { path: { inquiryId: input.inquiryId } },
        body: {
          status: input.status,
          operatorNotes: input.operatorNotes,
        },
      });
      return unwrapApiResponse(res);
    },
    onSuccess: (data) => {
      setSaveError(null);
      setSelected(data.inquiry);
      void queryClient.invalidateQueries({
        queryKey: ['platform', 'inquiries'],
      });
    },
    onError: (err) => {
      setSaveError(
        err instanceof ApiClientError ? err.message : 'Failed to update inquiry'
      );
    },
  });

  function openInquiry(inquiry: PlatformInquiry) {
    setSelected(inquiry);
    setEditStatus(inquiry.status);
    setEditNotes(inquiry.operatorNotes ?? '');
    setSaveError(null);
  }

  const summary = inquiriesQuery.data?.summary;
  const items = inquiriesQuery.data?.items ?? [];

  return (
    <>
      <div className="space-y-6">
        <PageHeader
          title="Platform Onboarding Inquiries"
          description="Inbound demo requests, migration reviews, and contact inquiries submitted on the public SaaS website. Tenants are always onboarded manually."
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void inquiriesQuery.refetch()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </Button>
              {canCreateTenant ? (
                <Button asChild size="sm">
                  <Link href="/tenants/new">
                    <Building2 className="h-3.5 w-3.5" />
                    Onboard Tenant
                  </Link>
                </Button>
              ) : null}
            </div>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Total Inquiries"
            value={summary ? String(summary.total) : '—'}
          />
          <StatCard
            label="New"
            value={summary ? String(summary.newCount) : '—'}
          />
          <StatCard
            label="Contacted"
            value={summary ? String(summary.contactedCount) : '—'}
          />
          <StatCard
            label="Qualified"
            value={summary ? String(summary.qualifiedCount) : '—'}
          />
        </div>

        <Card>
          <CardHeader className="gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Inbound Requests</CardTitle>
              <CardDescription>
                Review prospective gym operators and track offline onboarding
                progress.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search platform onboarding inquiries"
                  placeholder="Search business or contact..."
                  className="h-9 w-52 pl-8 text-xs"
                />
              </div>
              <Select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-9 w-36 text-xs"
              >
                <option value="">All statuses</option>
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="qualified">Qualified</option>
                <option value="archived">Archived</option>
              </Select>
              <Select
                aria-label="Filter by type"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
                className="h-9 w-40 text-xs"
              >
                <option value="">All types</option>
                <option value="demo_request">Demo Request</option>
                <option value="migration">Migration Review</option>
                <option value="contact">General Contact</option>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            {inquiriesQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : inquiriesQuery.isError ? (
              <ErrorAlert
                title="Unable to load onboarding inquiries"
                message={
                  inquiriesQuery.error instanceof ApiClientError
                    ? inquiriesQuery.error.message
                    : 'Failed to load inquiries'
                }
              />
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Inbox className="h-5 w-5" />}
                title="No onboarding inquiries found"
                description="Demo requests and contact messages submitted on the public SaaS website will appear here."
              />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
                <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                  <thead className="bg-[var(--surface-subtle)] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Business &amp; Contact</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Locations</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Submitted</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                    {items.map((item) => (
                      <tr key={item.inquiryId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">
                            {item.businessName}
                          </p>
                          <p className="text-slate-600">
                            {item.fullName} · {item.email}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone="neutral">{kindLabel(item.kind)}</Badge>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {item.branchCount ? `${item.branchCount}` : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={statusTone(item.status)}>
                            {item.status}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                          {formatDateTime(item.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openInquiry(item)}
                          >
                            Review
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) {
            setSelected(null);
          }
        }}
      >
        <DialogContent
          title={selected?.businessName ?? 'Onboarding Inquiry'}
          description={
            selected
              ? `${kindLabel(selected.kind)} · Received ${formatDateTime(selected.createdAt)}`
              : undefined
          }
        >
          {selected ? (
            <div className="space-y-4">
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-semibold text-slate-500">Contact</p>
                  <p className="mt-0.5 font-medium text-slate-900">
                    {selected.fullName}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-slate-500">Locations</p>
                  <p className="mt-0.5 font-medium text-slate-900">
                    {selected.branchCount ?? 'Not specified'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-slate-700">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  <span>{selected.email}</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-700">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  <span>{selected.phone ?? 'No phone provided'}</span>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-700">Message</p>
                <p className="mt-1 whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3.5 text-xs leading-relaxed text-slate-700">
                  {selected.message}
                </p>
              </div>

              <div className="space-y-3 border-t border-slate-200 pt-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="platform-inquiry-status"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Review Status
                  </label>
                  <Select
                    id="platform-inquiry-status"
                    disabled={!canWrite}
                    value={editStatus}
                    onChange={(e) =>
                      setEditStatus(e.target.value as PlatformInquiry['status'])
                    }
                  >
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="qualified">Qualified</option>
                    <option value="archived">Archived</option>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="platform-inquiry-notes"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Operator Notes
                  </label>
                  <Textarea
                    id="platform-inquiry-notes"
                    disabled={!canWrite}
                    rows={3}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Record call notes, onboarding readiness, or migration details..."
                  />
                </div>

                {saveError ? (
                  <ErrorAlert title="Update failed" message={saveError} />
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  {canCreateTenant ? (
                    <Button asChild variant="secondary" size="sm">
                      <Link href="/tenants?new=1">
                        Proceed to Manual Onboarding
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  ) : (
                    <span />
                  )}

                  {canWrite ? (
                    <Button
                      size="sm"
                      disabled={updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({
                          inquiryId: selected.inquiryId,
                          status: editStatus,
                          operatorNotes: editNotes.trim() || null,
                        })
                      }
                    >
                      {updateMutation.isPending ? 'Saving…' : 'Save Review'}
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function PlatformInquiriesPage() {
  return (
    <AdminShell requiredPermissions={['platform:inquiries:read']}>
      <PlatformInquiriesContent />
    </AdminShell>
  );
}
