'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiClientError, unwrapApiResponse } from '@saas/api-client';
import {
  Button,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  PhoneInput,
  Select,
  Textarea,
  resolvePhoneToE164,
} from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';

type ManualInquirySource =
  | 'walk_in'
  | 'phone'
  | 'whatsapp'
  | 'instagram'
  | 'referral';

interface CreateInquiryDialogProps {
  tenantId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branches: Array<{ branchId: string; name: string }>;
  staffOptions: Array<{ uid: string; label: string }>;
  defaultBranchId: string | null;
}

export function CreateInquiryDialog({
  tenantId,
  open,
  onOpenChange,
  branches,
  staffOptions,
  defaultBranchId,
}: CreateInquiryDialogProps) {
  const { apiClient } = useAuth();
  const { getDefaultCallingCode } = useTenantPermissions();
  const queryClient = useQueryClient();

  const [source, setSource] = React.useState<ManualInquirySource>('walk_in');
  const [branchId, setBranchId] = React.useState(defaultBranchId ?? '');
  const [fullName, setFullName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [phoneCallingCode, setPhoneCallingCode] = React.useState('');
  const [phoneError, setPhoneError] = React.useState<string | null>(null);
  const [email, setEmail] = React.useState('');
  const [interestedService, setInterestedService] = React.useState('');
  const [followUpDate, setFollowUpDate] = React.useState('');
  const [assignedStaffUid, setAssignedStaffUid] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      const nextBranch =
        defaultBranchId ?? (branches.length === 1 ? branches[0]!.branchId : '');
      setBranchId(nextBranch);
      setPhoneCallingCode(getDefaultCallingCode(nextBranch));
      setPhoneError(null);
      setError(null);
    }
  }, [open, defaultBranchId, branches, getDefaultCallingCode]);

  const createMutation = useMutation({
    mutationFn: async (e164Phone: string) => {
      const res = await apiClient.POST('/v1/tenants/{tenantId}/inquiries', {
        params: { path: { tenantId } },
        body: {
          source,
          branchId: branchId || null,
          fullName: fullName.trim(),
          phone: e164Phone,
          email: email.trim() || null,
          interestedService: interestedService.trim() || null,
          followUpDate: followUpDate || null,
          assignedStaffUid: assignedStaffUid || null,
          notes: notes.trim() || null,
        },
      });
      return unwrapApiResponse(res);
    },
    onSuccess: () => {
      setFullName('');
      setPhone('');
      setPhoneError(null);
      setEmail('');
      setInterestedService('');
      setFollowUpDate('');
      setAssignedStaffUid('');
      setNotes('');
      setError(null);
      void queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'inquiries'],
      });
      onOpenChange(false);
    },
    onError: (err) => {
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to create inquiry'
      );
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const resolved = resolvePhoneToE164(phone, phoneCallingCode);
    if (!resolved.ok) {
      setPhoneError(resolved.error);
      return;
    }
    setPhoneError(null);
    createMutation.mutate(resolved.e164);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Record Prospect Inquiry"
        description="Log a walk-in, phone, WhatsApp, Instagram, or referral prospect into the pipeline."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-source"
                className="text-xs font-semibold text-slate-700"
              >
                Source Channel *
              </label>
              <Select
                id="new-inq-source"
                value={source}
                onChange={(e) =>
                  setSource(e.target.value as ManualInquirySource)
                }
              >
                <option value="walk_in">Walk-in Visit</option>
                <option value="phone">Telephone Call</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="instagram">Instagram</option>
                <option value="referral">Referral</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-branch"
                className="text-xs font-semibold text-slate-700"
              >
                Branch
              </label>
              <Select
                id="new-inq-branch"
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value);
                  const nextCode = getDefaultCallingCode(e.target.value);
                  if (nextCode) {
                    setPhoneCallingCode(nextCode);
                  }
                }}
              >
                <option value="">Unspecified branch</option>
                {branches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="new-inq-name"
              className="text-xs font-semibold text-slate-700"
            >
              Prospect Full Name *
            </label>
            <Input
              id="new-inq-name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Jordan Blake"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="new-inq-phone"
              className="text-xs font-semibold text-slate-700"
            >
              Phone Number *
            </label>
            <PhoneInput
              id="new-inq-phone"
              value={phone}
              callingCode={phoneCallingCode}
              onValueChange={(val) => {
                setPhone(val);
                if (phoneError) {
                  setPhoneError(null);
                }
              }}
              onCallingCodeChange={(code) => {
                setPhoneCallingCode(code);
                if (phoneError) {
                  setPhoneError(null);
                }
              }}
              error={phoneError}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-email"
                className="text-xs font-semibold text-slate-700"
              >
                Email
              </label>
              <Input
                id="new-inq-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="jordan@example.com"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-service"
                className="text-xs font-semibold text-slate-700"
              >
                Interested Plan / Service
              </label>
              <Input
                id="new-inq-service"
                value={interestedService}
                onChange={(e) => setInterestedService(e.target.value)}
                placeholder="Quarterly Strength Membership"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-followup"
                className="text-xs font-semibold text-slate-700"
              >
                Follow-up Date
              </label>
              <Input
                id="new-inq-followup"
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-staff"
                className="text-xs font-semibold text-slate-700"
              >
                Assign Staff
              </label>
              <Select
                id="new-inq-staff"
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

          <div className="space-y-1.5">
            <label
              htmlFor="new-inq-notes"
              className="text-xs font-semibold text-slate-700"
            >
              Notes
            </label>
            <Textarea
              id="new-inq-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Goals, preferred start date, trial visit details..."
            />
          </div>

          {error ? <ErrorAlert title="Unable to save" message={error} /> : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Saving…' : 'Record Inquiry'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
