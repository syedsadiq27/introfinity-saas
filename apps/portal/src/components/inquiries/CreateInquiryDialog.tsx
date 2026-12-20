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
  Select,
  Textarea,
} from '@saas/ui';
import { useAuth } from '@/providers/auth-provider';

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
  const queryClient = useQueryClient();

  const [source, setSource] = React.useState<'walk_in' | 'phone'>('walk_in');
  const [branchId, setBranchId] = React.useState(defaultBranchId ?? '');
  const [fullName, setFullName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [interestedService, setInterestedService] = React.useState('');
  const [followUpDate, setFollowUpDate] = React.useState('');
  const [assignedStaffUid, setAssignedStaffUid] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setBranchId(defaultBranchId ?? (branches.length === 1 ? branches[0]!.branchId : ''));
      setError(null);
    }
  }, [open, defaultBranchId, branches]);

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.POST('/v1/tenants/{tenantId}/inquiries', {
        params: { path: { tenantId } },
        body: {
          source,
          branchId: branchId || null,
          fullName: fullName.trim(),
          phone: phone.trim(),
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
    createMutation.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Record Walk-in or Phone Inquiry"
        description="Log a front-desk walk-in or telephone prospect directly into the inquiry pipeline."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-source"
                className="text-xs font-semibold text-slate-700"
              >
                Channel *
              </label>
              <Select
                id="new-inq-source"
                value={source}
                onChange={(e) =>
                  setSource(e.target.value as 'walk_in' | 'phone')
                }
              >
                <option value="walk_in">Walk-in Visit</option>
                <option value="phone">Telephone Call</option>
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
                onChange={(e) => setBranchId(e.target.value)}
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

          <div className="grid gap-3 sm:grid-cols-2">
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
                placeholder="Jordan Blake"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="new-inq-phone"
                className="text-xs font-semibold text-slate-700"
              >
                Phone (E.164 recommended) *
              </label>
              <Input
                id="new-inq-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+971501234567"
              />
            </div>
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
            <Button
              type="submit"
              size="sm"
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? 'Saving…' : 'Record Inquiry'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
