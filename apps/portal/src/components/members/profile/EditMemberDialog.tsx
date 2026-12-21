'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Button,
  Dialog,
  DialogContent,
  ErrorAlert,
  Input,
  Label,
  Select,
  Textarea,
} from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type CustomerSummaryData = {
  customerId: string;
  fullName: string;
  phone: string;
  email: string | null;
  branchId: string;
  communicationPreferences?: {
    whatsappOptIn?: boolean;
  };
};

type GymProfileSummaryData = {
  memberCode: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  fitnessGoal: string | null;
  healthNotes: string | null;
} | null;

export function EditMemberDialog({
  open,
  onOpenChange,
  customer,
  gymProfile,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer: CustomerSummaryData;
  gymProfile: GymProfileSummaryData;
  onSaved: (message: string) => void;
}) {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can, authorizedBranches, enabledProducts } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const hasGymProduct = enabledProducts.includes('gym');
  const canWriteCustomer = can('tenant:customers:write');
  const canWriteGymProfile = hasGymProduct && can('gym:customers:write');
  const canWriteHealthNotes = hasGymProduct && can('gym:health_notes:write');

  const [fullName, setFullName] = React.useState(customer.fullName);
  const [phone, setPhone] = React.useState(customer.phone ?? '');
  const [email, setEmail] = React.useState(customer.email ?? '');
  const [branchId, setBranchId] = React.useState(customer.branchId);
  const [whatsappOptIn, setWhatsappOptIn] = React.useState(
    customer.communicationPreferences?.whatsappOptIn ?? true
  );

  const [memberCode, setMemberCode] = React.useState(
    gymProfile?.memberCode ?? ''
  );
  const [fitnessGoal, setFitnessGoal] = React.useState(
    gymProfile?.fitnessGoal ?? ''
  );
  const [emergencyContactName, setEmergencyContactName] = React.useState(
    gymProfile?.emergencyContactName ?? ''
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = React.useState(
    gymProfile?.emergencyContactPhone ?? ''
  );
  const [healthNotes, setHealthNotes] = React.useState(
    gymProfile?.healthNotes ?? ''
  );

  React.useEffect(() => {
    if (!open) {
      return;
    }
    setFullName(customer.fullName);
    setPhone(customer.phone ?? '');
    setEmail(customer.email ?? '');
    setBranchId(customer.branchId);
    setWhatsappOptIn(customer.communicationPreferences?.whatsappOptIn ?? true);
    setMemberCode(gymProfile?.memberCode ?? '');
    setFitnessGoal(gymProfile?.fitnessGoal ?? '');
    setEmergencyContactName(gymProfile?.emergencyContactName ?? '');
    setEmergencyContactPhone(gymProfile?.emergencyContactPhone ?? '');
    setHealthNotes(gymProfile?.healthNotes ?? '');
  }, [open, customer, gymProfile]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const coreChanged =
        fullName.trim() !== customer.fullName ||
        phone.trim() !== (customer.phone ?? '') ||
        (email.trim() || null) !== (customer.email ?? null) ||
        branchId !== customer.branchId ||
        whatsappOptIn !==
          (customer.communicationPreferences?.whatsappOptIn ?? true);

      const gymChanged =
        (memberCode.trim().toUpperCase() || null) !==
          (gymProfile?.memberCode ?? null) ||
        (fitnessGoal.trim() || null) !== (gymProfile?.fitnessGoal ?? null) ||
        (emergencyContactName.trim() || null) !==
          (gymProfile?.emergencyContactName ?? null) ||
        (emergencyContactPhone.trim() || null) !==
          (gymProfile?.emergencyContactPhone ?? null) ||
        (canWriteHealthNotes &&
          (healthNotes.trim() || null) !== (gymProfile?.healthNotes ?? null));

      if (canWriteCustomer && (coreChanged || !canWriteGymProfile)) {
        unwrapApiResponse(
          await apiClient.PATCH(
            '/v1/tenants/{tenantId}/customers/{customerId}',
            {
              params: { path: { tenantId, customerId: customer.customerId } },
              body: {
                fullName: fullName.trim(),
                phone: phone.trim(),
                email: email.trim() ? email.trim() : null,
                branchId,
                communicationPreferences: {
                  whatsappOptIn,
                },
              },
            }
          )
        );
      }

      if (canWriteGymProfile && (gymChanged || !canWriteCustomer)) {
        unwrapApiResponse(
          await apiClient.PATCH(
            '/v1/tenants/{tenantId}/gym/customers/{customerId}/profile',
            {
              params: { path: { tenantId, customerId: customer.customerId } },
              body: {
                memberCode: memberCode.trim()
                  ? memberCode.trim().toUpperCase()
                  : null,
                emergencyContactName: emergencyContactName.trim() || null,
                emergencyContactPhone: emergencyContactPhone.trim() || null,
                fitnessGoal: fitnessGoal.trim() || null,
                ...(canWriteHealthNotes
                  ? { healthNotes: healthNotes.trim() || null }
                  : {}),
              },
            }
          )
        );
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.all }),
        queryClient.invalidateQueries({
          queryKey: keys.customerGymProfile(customer.customerId),
        }),
      ]);
      onOpenChange(false);
      onSaved('Member profile updated.');
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Edit Member"
        description="Update contact details, branch assignment, communication consent, and training profile in one place."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="max-h-[75vh] space-y-5 overflow-y-auto pr-1"
        >
          {saveMutation.isError ? (
            <ErrorAlert
              message={saveMutation.error.message}
              code={
                saveMutation.error instanceof ApiClientError
                  ? saveMutation.error.code
                  : undefined
              }
            />
          ) : null}

          {canWriteCustomer ? (
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                Contact &amp; Account
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-member-name">Full Name</Label>
                  <Input
                    id="edit-member-name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-member-branch">Home Branch</Label>
                  <Select
                    id="edit-member-branch"
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                  >
                    {authorizedBranches.map((b) => (
                      <option key={b.branchId} value={b.branchId}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-member-phone">Phone</Label>
                  <Input
                    id="edit-member-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-member-email">Email</Label>
                  <Input
                    id="edit-member-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="member@example.com"
                  />
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-secondary)]">
                <input
                  type="checkbox"
                  checked={whatsappOptIn}
                  onChange={(e) => setWhatsappOptIn(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                />
                Opted in to WhatsApp reminders and receipts
              </label>
            </div>
          ) : null}

          {canWriteGymProfile ? (
            <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                Training &amp; Emergency Details
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-member-code">Member Code</Label>
                  <Input
                    id="edit-member-code"
                    value={memberCode}
                    onChange={(e) => setMemberCode(e.target.value)}
                    placeholder="GYM-1042"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-member-goal">Fitness Goal</Label>
                  <Input
                    id="edit-member-goal"
                    value={fitnessGoal}
                    onChange={(e) => setFitnessGoal(e.target.value)}
                    placeholder="Strength, fat loss, mobility…"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-emergency-name">Emergency Contact</Label>
                  <Input
                    id="edit-emergency-name"
                    value={emergencyContactName}
                    onChange={(e) => setEmergencyContactName(e.target.value)}
                    placeholder="Contact name"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-emergency-phone">Emergency Phone</Label>
                  <Input
                    id="edit-emergency-phone"
                    value={emergencyContactPhone}
                    onChange={(e) => setEmergencyContactPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                  />
                </div>
              </div>

              {canWriteHealthNotes ? (
                <div className="space-y-1.5">
                  <Label htmlFor="edit-health-notes">
                    Health &amp; Coaching Notes
                  </Label>
                  <Textarea
                    id="edit-health-notes"
                    rows={3}
                    value={healthNotes}
                    onChange={(e) => setHealthNotes(e.target.value)}
                    placeholder="Injuries, medical notes, or coaching preferences…"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
