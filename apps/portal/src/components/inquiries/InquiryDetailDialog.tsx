'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CheckCircle2,
  Dumbbell,
  Mail,
  MessageSquare,
  Phone,
  UserPlus,
} from 'lucide-react';
import {
  ApiClientError,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  PhoneInput,
  Select,
  Textarea,
  formatDateTime,
  formatStatusLabel,
  resolvePhoneToE164,
  splitE164Phone,
} from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';

type TenantInquiry = components['schemas']['TenantInquiryRecord'];

interface InquiryDetailDialogProps {
  tenantId: string;
  inquiry: TenantInquiry | null;
  onClose: () => void;
  onUpdated: (inquiry: TenantInquiry) => void;
  onConvertedAndEnroll?: (customerId: string, fullName: string) => void;
  branches: Array<{ branchId: string; name: string }>;
  staffOptions: Array<{ uid: string; label: string }>;
  canWrite: boolean;
  canConvert: boolean;
  canEnroll?: boolean;
}

export function InquiryDetailDialog({
  tenantId,
  inquiry,
  onClose,
  onUpdated,
  onConvertedAndEnroll,
  branches,
  staffOptions,
  canWrite,
  canConvert,
  canEnroll = false,
}: InquiryDetailDialogProps) {
  const { apiClient } = useAuth();
  const { getDefaultCallingCode } = useTenantPermissions();
  const queryClient = useQueryClient();

  const [status, setStatus] = React.useState<
    'new' | 'contacted' | 'follow_up' | 'closed'
  >('new');
  const [branchId, setBranchId] = React.useState('');
  const [followUpDate, setFollowUpDate] = React.useState('');
  const [assignedStaffUid, setAssignedStaffUid] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const [commChannel, setCommChannel] = React.useState<
    'phone' | 'whatsapp' | 'email' | 'in_person' | 'note'
  >('phone');
  const [commSummary, setCommSummary] = React.useState('');
  const [commNextFollowUp, setCommNextFollowUp] = React.useState('');

  const [convertBranchId, setConvertBranchId] = React.useState('');
  const [convertPhone, setConvertPhone] = React.useState('');
  const [convertCallingCode, setConvertCallingCode] = React.useState('');
  const [convertPhoneError, setConvertPhoneError] = React.useState<
    string | null
  >(null);
  const [showConvertPanel, setShowConvertPanel] = React.useState(false);

  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!inquiry) {
      return;
    }
    const targetBranch =
      inquiry.branchId ?? (branches.length === 1 ? branches[0]!.branchId : '');
    setStatus(inquiry.status === 'converted' ? 'closed' : inquiry.status);
    setBranchId(inquiry.branchId ?? '');
    setFollowUpDate(inquiry.followUpDate ?? '');
    setAssignedStaffUid(inquiry.assignedStaffUid ?? '');
    setNotes(inquiry.notes ?? '');
    setConvertBranchId(targetBranch);
    const split = splitE164Phone(
      inquiry.phone,
      getDefaultCallingCode(targetBranch)
    );
    setConvertCallingCode(split.callingCode);
    setConvertPhone(split.localNumber);
    setConvertPhoneError(null);
    setShowConvertPanel(false);
    setCommSummary('');
    setCommNextFollowUp('');
    setError(null);
    setNotice(null);
  }, [inquiry, branches, getDefaultCallingCode]);

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!inquiry) {
        throw new Error('No inquiry selected');
      }
      const res = await apiClient.PATCH(
        '/v1/tenants/{tenantId}/inquiries/{inquiryId}',
        {
          params: { path: { tenantId, inquiryId: inquiry.inquiryId } },
          body: {
            ...(inquiry.status !== 'converted' ? { status } : {}),
            branchId: branchId || null,
            followUpDate: followUpDate || null,
            assignedStaffUid: assignedStaffUid || null,
            notes: notes.trim() || null,
          },
        }
      );
      return unwrapApiResponse(res);
    },
    onSuccess: (data) => {
      setError(null);
      setNotice('Inquiry details saved.');
      onUpdated(data.inquiry);
      void queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'inquiries'],
      });
    },
    onError: (err) => {
      setNotice(null);
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to update inquiry'
      );
    },
  });

  const commMutation = useMutation({
    mutationFn: async () => {
      if (!inquiry) {
        throw new Error('No inquiry selected');
      }
      const res = await apiClient.POST(
        '/v1/tenants/{tenantId}/inquiries/{inquiryId}/communications',
        {
          params: { path: { tenantId, inquiryId: inquiry.inquiryId } },
          body: {
            channel: commChannel,
            summary: commSummary.trim(),
            ...(commNextFollowUp ? { nextFollowUpDate: commNextFollowUp } : {}),
          },
        }
      );
      return unwrapApiResponse(res);
    },
    onSuccess: (data) => {
      setError(null);
      setNotice('Communication entry recorded.');
      setCommSummary('');
      setCommNextFollowUp('');
      onUpdated(data.inquiry);
      void queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'inquiries'],
      });
    },
    onError: (err) => {
      setNotice(null);
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to log communication'
      );
    },
  });

  const convertMutation = useMutation({
    mutationFn: async (params: { e164Phone: string; enrollAfter: boolean }) => {
      if (!inquiry) {
        throw new Error('No inquiry selected');
      }
      const res = await apiClient.POST(
        '/v1/tenants/{tenantId}/inquiries/{inquiryId}/convert',
        {
          params: { path: { tenantId, inquiryId: inquiry.inquiryId } },
          body: {
            branchId: convertBranchId,
            phone: params.e164Phone,
          },
        }
      );
      return {
        data: unwrapApiResponse(res),
        enrollAfter: params.enrollAfter,
      };
    },
    onSuccess: ({ data, enrollAfter }) => {
      setError(null);
      setNotice('Inquiry converted into an active member.');
      setShowConvertPanel(false);
      onUpdated(data.inquiry);
      void queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'inquiries'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'customers'],
      });
      if (
        enrollAfter &&
        onConvertedAndEnroll &&
        data.inquiry.convertedCustomerId
      ) {
        onConvertedAndEnroll(
          data.inquiry.convertedCustomerId,
          data.inquiry.fullName
        );
      }
    },
    onError: (err) => {
      setNotice(null);
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to convert inquiry to customer'
      );
    },
  });

  function triggerConvert(enrollAfter: boolean) {
    const resolved = resolvePhoneToE164(convertPhone, convertCallingCode);
    if (!resolved.ok) {
      setConvertPhoneError(resolved.error);
      return;
    }
    setConvertPhoneError(null);
    convertMutation.mutate({ e164Phone: resolved.e164, enrollAfter });
  }

  return (
    <Dialog
      open={Boolean(inquiry)}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        title={inquiry?.fullName ?? 'Inquiry Details'}
        description={
          inquiry
            ? `${formatStatusLabel(inquiry.source)} inquiry · Created ${formatDateTime(inquiry.createdAt)}`
            : undefined
        }
      >
        {inquiry ? (
          <div className="max-h-[75vh] space-y-5 overflow-y-auto pr-1">
            {inquiry.convertedCustomerId ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>
                    Converted to Member on{' '}
                    {inquiry.convertedAt
                      ? formatDateTime(inquiry.convertedAt)
                      : 'record'}
                  </span>
                </div>
                <Button asChild variant="secondary" size="sm">
                  <Link
                    href={`/t/${tenantId}/customers/${inquiry.convertedCustomerId}`}
                  >
                    Open Member Profile
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            ) : null}

            <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-2">
              <div className="flex items-center gap-2 text-slate-800">
                <Phone className="h-3.5 w-3.5 text-slate-400" />
                <span className="font-mono font-medium">{inquiry.phone}</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Mail className="h-3.5 w-3.5 text-slate-400" />
                <span>{inquiry.email ?? 'No email'}</span>
              </div>
              {inquiry.interestedService ? (
                <div className="sm:col-span-2">
                  <span className="font-semibold text-slate-500">
                    Interest:{' '}
                  </span>
                  <span className="text-slate-900">
                    {inquiry.interestedService}
                  </span>
                </div>
              ) : null}
              {inquiry.message ? (
                <div className="sm:col-span-2">
                  <span className="font-semibold text-slate-500">
                    Prospect message:{' '}
                  </span>
                  <span className="text-slate-700">{inquiry.message}</span>
                </div>
              ) : null}
            </div>

            {notice ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
                {notice}
              </div>
            ) : null}
            {error ? (
              <ErrorAlert title="Action failed" message={error} />
            ) : null}

            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-900">
                  Workflow &amp; Assignment
                </p>
                <Badge
                  tone={
                    inquiry.status === 'converted'
                      ? 'success'
                      : inquiry.status === 'new'
                        ? 'info'
                        : inquiry.status === 'follow_up'
                          ? 'warning'
                          : 'neutral'
                  }
                >
                  {formatStatusLabel(inquiry.status)}
                </Badge>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {inquiry.status !== 'converted' ? (
                  <div className="space-y-1">
                    <label
                      htmlFor="inq-detail-status"
                      className="text-[11px] font-medium text-slate-600"
                    >
                      Status
                    </label>
                    <Select
                      id="inq-detail-status"
                      disabled={!canWrite}
                      value={status}
                      onChange={(e) =>
                        setStatus(
                          e.target.value as
                            | 'new'
                            | 'contacted'
                            | 'follow_up'
                            | 'closed'
                        )
                      }
                    >
                      <option value="new">New</option>
                      <option value="contacted">Contacted</option>
                      <option value="follow_up">Follow-up</option>
                      <option value="closed">Closed</option>
                    </Select>
                  </div>
                ) : null}

                <div className="space-y-1">
                  <label
                    htmlFor="inq-detail-branch"
                    className="text-[11px] font-medium text-slate-600"
                  >
                    Branch
                  </label>
                  <Select
                    id="inq-detail-branch"
                    disabled={!canWrite || inquiry.status === 'converted'}
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                  >
                    <option value="">Unspecified</option>
                    {branches.map((b) => (
                      <option key={b.branchId} value={b.branchId}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="inq-detail-followup"
                    className="text-[11px] font-medium text-slate-600"
                  >
                    Follow-up Date
                  </label>
                  <Input
                    id="inq-detail-followup"
                    type="date"
                    disabled={!canWrite}
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="inq-detail-staff"
                    className="text-[11px] font-medium text-slate-600"
                  >
                    Assigned Staff
                  </label>
                  <Select
                    id="inq-detail-staff"
                    disabled={!canWrite}
                    value={assignedStaffUid}
                    onChange={(e) => setAssignedStaffUid(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {staffOptions.map((s) => (
                      <option key={s.uid} value={s.uid}>
                        {s.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="inq-detail-notes"
                  className="text-[11px] font-medium text-slate-600"
                >
                  Summary Notes
                </label>
                <Textarea
                  id="inq-detail-notes"
                  rows={2}
                  disabled={!canWrite}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Key preferences, budget, or follow-up plan..."
                />
              </div>

              {canWrite ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {canConvert && !inquiry.convertedCustomerId ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowConvertPanel((prev) => !prev)}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Convert to Member
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={updateMutation.isPending}
                    onClick={() => updateMutation.mutate()}
                  >
                    {updateMutation.isPending ? 'Saving…' : 'Save Updates'}
                  </Button>
                </div>
              ) : null}
            </div>

            {showConvertPanel && !inquiry.convertedCustomerId ? (
              <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
                <p className="text-xs font-semibold text-slate-900">
                  Convert Inquiry to Active Member
                </p>
                <p className="text-xs text-slate-600">
                  Creates a member record pre-filled with {inquiry.fullName}
                  &apos;s details while preserving this inquiry and all
                  communication history.
                </p>
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="inq-convert-branch"
                      className="text-[11px] font-medium text-slate-700"
                    >
                      Target Branch *
                    </label>
                    <Select
                      id="inq-convert-branch"
                      value={convertBranchId}
                      onChange={(e) => {
                        setConvertBranchId(e.target.value);
                        const nextCode = getDefaultCallingCode(e.target.value);
                        if (nextCode) {
                          setConvertCallingCode(nextCode);
                        }
                      }}
                    >
                      <option value="">Select branch…</option>
                      {branches.map((b) => (
                        <option key={b.branchId} value={b.branchId}>
                          {b.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="inq-convert-phone"
                      className="text-[11px] font-medium text-slate-700"
                    >
                      Phone Number *
                    </label>
                    <PhoneInput
                      id="inq-convert-phone"
                      value={convertPhone}
                      callingCode={convertCallingCode}
                      onValueChange={(val) => {
                        setConvertPhone(val);
                        if (convertPhoneError) {
                          setConvertPhoneError(null);
                        }
                      }}
                      onCallingCodeChange={(code) => {
                        setConvertCallingCode(code);
                        if (convertPhoneError) {
                          setConvertPhoneError(null);
                        }
                      }}
                      error={convertPhoneError}
                      required
                    />
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowConvertPanel(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant={canEnroll ? 'secondary' : 'primary'}
                    size="sm"
                    disabled={!convertBranchId || convertMutation.isPending}
                    onClick={() => triggerConvert(false)}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {convertMutation.isPending ? 'Converting…' : 'Convert only'}
                  </Button>
                  {canEnroll && onConvertedAndEnroll ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={!convertBranchId || convertMutation.isPending}
                      onClick={() => triggerConvert(true)}
                    >
                      <Dumbbell className="h-3.5 w-3.5" />
                      Convert &amp; Enroll
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {canWrite ? (
              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <MessageSquare className="h-3.5 w-3.5 text-slate-500" />
                  Log Communication
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    aria-label="Communication channel"
                    value={commChannel}
                    onChange={(e) =>
                      setCommChannel(
                        e.target.value as
                          | 'phone'
                          | 'whatsapp'
                          | 'email'
                          | 'in_person'
                          | 'note'
                      )
                    }
                  >
                    <option value="phone">Phone Call</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="email">Email</option>
                    <option value="in_person">In-Person Visit</option>
                    <option value="note">Internal Note</option>
                  </Select>
                  <Input
                    type="date"
                    aria-label="Next follow-up date"
                    value={commNextFollowUp}
                    onChange={(e) => setCommNextFollowUp(e.target.value)}
                  />
                </div>
                <Textarea
                  aria-label="Communication summary"
                  rows={2}
                  value={commSummary}
                  onChange={(e) => setCommSummary(e.target.value)}
                  placeholder="Summary of call, WhatsApp message, or tour..."
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={
                      commSummary.trim().length < 2 || commMutation.isPending
                    }
                    onClick={() => commMutation.mutate()}
                  >
                    {commMutation.isPending ? 'Logging…' : 'Add to History'}
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Communication History ({inquiry.communications.length})
              </p>
              <div className="space-y-2">
                {[...inquiry.communications].reverse().map((entry) => (
                  <div
                    key={entry.entryId}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone="neutral">
                        {formatStatusLabel(entry.channel)}
                      </Badge>
                      <span className="text-[11px] text-slate-500">
                        {entry.actorLabel ?? entry.actorUid} ·{' '}
                        {formatDateTime(entry.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-slate-700">{entry.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
