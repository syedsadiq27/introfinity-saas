'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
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
  EmptyState,
  ErrorAlert,
  Input,
  PageHeader,
  Select,
  Skeleton,
  StatCard,
  formatCalendarDate,
  formatDateTime,
  formatStatusLabel,
  type BadgeProps,
} from '@saas/ui';
import { CreateInquiryDialog } from '@/components/inquiries/CreateInquiryDialog';
import { InquiryDetailDialog } from '@/components/inquiries/InquiryDetailDialog';
import { MembershipBillingDialog } from '@/components/membership-billing-dialog';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type TenantInquiry = components['schemas']['TenantInquiryRecord'];
type ListInquiriesResponse =
  components['schemas']['ListTenantInquiriesResponse'];

function statusTone(status: TenantInquiry['status']): BadgeProps['tone'] {
  switch (status) {
    case 'new':
      return 'info';
    case 'contacted':
      return 'neutral';
    case 'follow_up':
      return 'warning';
    case 'converted':
      return 'success';
    default:
      return 'neutral';
  }
}

function sourceLabel(source: TenantInquiry['source']): string {
  switch (source) {
    case 'walk_in':
      return 'Walk-in';
    case 'phone':
      return 'Phone';
    case 'whatsapp':
      return 'WhatsApp';
    case 'instagram':
      return 'Instagram';
    case 'referral':
      return 'Referral';
    default:
      return 'Website';
  }
}

export default function TenantInquiriesPage() {
  const { apiClient } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches, enabledProducts } = useTenantPermissions();

  const canRead = can('tenant:inquiries:read');
  const canWrite = can('tenant:inquiries:write');
  const canConvert = canWrite && can('tenant:customers:write');
  const canEnroll =
    enabledProducts.includes('gym') && can('gym:memberships:write');
  const canReadStaff = can('tenant:memberships:read');

  const [statusFilter, setStatusFilter] = React.useState(
    () => searchParams.get('status') ?? ''
  );
  const [sourceFilter, setSourceFilter] = React.useState(
    () => searchParams.get('source') ?? ''
  );
  const [dueOnly, setDueOnly] = React.useState(
    () => searchParams.get('dueOnly') === 'true'
  );
  const [search, setSearch] = React.useState(
    () => searchParams.get('q') ?? ''
  );
  const [createOpen, setCreateOpen] = React.useState(false);
  const [activeInquiry, setActiveInquiry] =
    React.useState<TenantInquiry | null>(null);
  const [enrollTarget, setEnrollTarget] = React.useState<{
    customerId: string;
    fullName: string;
  } | null>(null);

  const todayIso = React.useMemo(
    () => new Date().toISOString().slice(0, 10),
    []
  );

  React.useEffect(() => {
    const params = new URLSearchParams();
    if (statusFilter) {
      params.set('status', statusFilter);
    }
    if (sourceFilter) {
      params.set('source', sourceFilter);
    }
    if (dueOnly) {
      params.set('dueOnly', 'true');
    }
    if (search.trim()) {
      params.set('q', search.trim());
    }
    const qs = params.toString();
    router.replace(
      qs ? `/t/${tenantId}/inquiries?${qs}` : `/t/${tenantId}/inquiries`,
      { scroll: false }
    );
  }, [statusFilter, sourceFilter, dueOnly, search, router, tenantId]);

  const queryParams = {
    branchId: selectedBranchId ?? undefined,
    status: (statusFilter || undefined) as TenantInquiry['status'] | undefined,
    source: (sourceFilter || undefined) as TenantInquiry['source'] | undefined,
    dueOnly: (dueOnly ? 'true' : undefined) as 'true' | undefined,
    q: search.trim() || undefined,
    limit: 100,
  };

  const inquiriesQuery = useQuery({
    queryKey: tenantQueryKeys(tenantId).inquiries(queryParams),
    enabled: canRead,
    queryFn: async () => {
      const res = await apiClient.GET('/v1/tenants/{tenantId}/inquiries', {
        params: { path: { tenantId }, query: queryParams },
      });
      return unwrapApiResponse(res) as ListInquiriesResponse;
    },
  });

  const staffQuery = useQuery({
    queryKey: tenantQueryKeys(tenantId).staffMemberships({ status: 'active' }),
    enabled: canRead && canReadStaff,
    queryFn: async () => {
      const res = await apiClient.GET('/v1/tenants/{tenantId}/memberships', {
        params: {
          path: { tenantId },
          query: { status: 'active', limit: 100 },
        },
      });
      return unwrapApiResponse(res);
    },
  });

  const staffOptions = React.useMemo(() => {
    const rows = staffQuery.data?.data ?? [];
    return rows.map((m) => ({
      uid: m.uid,
      label: m.displayName
        ? m.email
          ? `${m.displayName} (${m.email})`
          : m.displayName
        : m.email || m.uid,
    }));
  }, [staffQuery.data]);

  const branchOptions = React.useMemo(
    () =>
      authorizedBranches.map((b) => ({
        branchId: b.branchId,
        name: b.name,
      })),
    [authorizedBranches]
  );

  if (!canRead) {
    return (
      <ErrorAlert
        title="Access restricted"
        message="You do not have permission to view inquiries in this workspace."
      />
    );
  }

  const summary = inquiriesQuery.data?.summary;
  const items = inquiriesQuery.data?.items ?? [];
  const hasFilters =
    Boolean(statusFilter) ||
    Boolean(sourceFilter) ||
    dueOnly ||
    Boolean(search.trim());

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Inquiries"
        description="Manage website, walk-in, phone, WhatsApp, Instagram, and referral prospects, schedule follow-ups, and convert directly into active members."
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
            {canWrite ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Record Inquiry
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
          label="Follow-up Due"
          value={summary ? String(summary.followUpDueCount) : '—'}
        />
        <StatCard
          label="Converted to Members"
          value={summary ? String(summary.convertedCount) : '—'}
        />
      </div>

      <Card>
        <CardHeader className="gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Prospect Pipeline</CardTitle>
            <CardDescription>
              Filter by source, status, or due follow-ups across authorized
              branches.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <Input
                aria-label="Search inquiries"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, phone, service..."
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
              <option value="follow_up">Follow-up</option>
              <option value="converted">Converted</option>
              <option value="closed">Closed</option>
            </Select>
            <Select
              aria-label="Filter by source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-9 w-36 text-xs"
            >
              <option value="">All sources</option>
              <option value="website">Website</option>
              <option value="walk_in">Walk-in</option>
              <option value="phone">Phone</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="instagram">Instagram</option>
              <option value="referral">Referral</option>
            </Select>
            <Button
              type="button"
              variant={dueOnly ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setDueOnly((prev) => !prev)}
            >
              <CalendarClock className="h-3.5 w-3.5" />
              Due Follow-ups
            </Button>
            {hasFilters ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStatusFilter('');
                  setSourceFilter('');
                  setDueOnly(false);
                  setSearch('');
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Clear
              </Button>
            ) : null}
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
              title="Unable to load inquiries"
              message={
                inquiriesQuery.error instanceof ApiClientError
                  ? inquiriesQuery.error.message
                  : 'Failed to load inquiries'
              }
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<MessageSquarePlus className="h-5 w-5" />}
              title="No inquiries match these filters"
              description="Website inquiries appear automatically, or record a new prospect above."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                <thead className="bg-[var(--surface-subtle)] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Prospect</th>
                    <th className="px-4 py-3">Source</th>
                    <th className="px-4 py-3">Branch &amp; Interest</th>
                    <th className="px-4 py-3">Follow-up</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Received</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] bg-white">
                  {items.map((item) => {
                    const isOverdue =
                      Boolean(item.followUpDate) &&
                      item.followUpDate! < todayIso &&
                      item.status !== 'converted' &&
                      item.status !== 'closed';
                    return (
                      <tr key={item.inquiryId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">
                            {item.fullName}
                          </p>
                          <p className="font-mono text-slate-600">
                            {item.phone}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge tone="neutral">
                            {sourceLabel(item.source)}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-800">
                            {item.branchName ?? 'Any branch'}
                          </p>
                          {item.interestedService ? (
                            <p className="text-slate-500">
                              {item.interestedService}
                            </p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-700">
                          {item.followUpDate ? (
                            <div className="flex items-center gap-1.5">
                              <span>
                                {formatCalendarDate(item.followUpDate)}
                              </span>
                              {isOverdue ? (
                                <Badge tone="danger">Overdue</Badge>
                              ) : null}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge tone={statusTone(item.status)}>
                            {formatStatusLabel(item.status)}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                          {formatDateTime(item.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setActiveInquiry(item)}
                          >
                            Manage
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <CreateInquiryDialog
        tenantId={tenantId}
        open={createOpen}
        onOpenChange={setCreateOpen}
        branches={branchOptions}
        staffOptions={staffOptions}
        defaultBranchId={selectedBranchId}
      />

      <InquiryDetailDialog
        tenantId={tenantId}
        inquiry={activeInquiry}
        onClose={() => setActiveInquiry(null)}
        onUpdated={(updated) => setActiveInquiry(updated)}
        onConvertedAndEnroll={(customerId, fullName) => {
          setActiveInquiry(null);
          setEnrollTarget({ customerId, fullName });
        }}
        branches={branchOptions}
        staffOptions={staffOptions}
        canWrite={canWrite}
        canConvert={canConvert}
        canEnroll={canEnroll}
      />

      {enrollTarget ? (
        <MembershipBillingDialog
          open={Boolean(enrollTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setEnrollTarget(null);
            }
          }}
          mode="enroll"
          preselectedCustomerId={enrollTarget.customerId}
          preselectedCustomerName={enrollTarget.fullName}
          onCompleted={() => setEnrollTarget(null)}
        />
      ) : null}
    </div>
  );
}
