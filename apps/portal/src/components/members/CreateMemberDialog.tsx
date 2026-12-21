'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  ApiClientError,
  createIdempotencyKey,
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
  PhoneInput,
  Select,
  extractApiFieldErrors,
  resolvePhoneToE164,
} from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { getMemberLabels } from '@/lib/navigation';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

const createMemberFormSchema = z.object({
  branchId: z.string().min(1, 'Select a branch'),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  email: z
    .string()
    .trim()
    .email('Enter a valid email')
    .optional()
    .or(z.literal('')),
});

type CreateMemberFormValues = z.infer<typeof createMemberFormSchema>;

export function CreateMemberDialog({
  open,
  onOpenChange,
  onCreatedAndEnroll,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreatedAndEnroll?: (customer: {
    customerId: string;
    fullName: string;
  }) => void;
}) {
  const { apiClient } = useAuth();
  const { tenantId, selectedBranchId } = useTenantWorkspace();
  const { can, authorizedBranches, enabledProducts, getDefaultCallingCode } =
    useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);
  const labels = getMemberLabels(enabledProducts);
  const canEnrollMemberships = labels.isGym && can('gym:memberships:write');

  const [phoneInput, setPhoneInput] = React.useState('');
  const [phoneCallingCode, setPhoneCallingCode] = React.useState('');
  const [phoneError, setPhoneError] = React.useState<string | null>(null);
  const [submitMode, setSubmitMode] = React.useState<
    'create' | 'create_enroll'
  >('create');
  const [idempotencyKey, setIdempotencyKey] = React.useState(() =>
    createIdempotencyKey()
  );

  const form = useForm<CreateMemberFormValues>({
    resolver: zodResolver(createMemberFormSchema),
    defaultValues: {
      branchId: selectedBranchId ?? authorizedBranches[0]?.branchId ?? '',
      fullName: '',
      email: '',
    },
  });

  const watchedBranchId = form.watch('branchId');

  React.useEffect(() => {
    const defaultBranch =
      selectedBranchId ?? authorizedBranches[0]?.branchId ?? '';
    if (defaultBranch && !form.getValues('branchId')) {
      form.setValue('branchId', defaultBranch);
    }
  }, [selectedBranchId, authorizedBranches, form]);

  React.useEffect(() => {
    if (!open) {
      return;
    }
    const defaultCode = getDefaultCallingCode(
      watchedBranchId || selectedBranchId || authorizedBranches[0]?.branchId
    );
    setPhoneCallingCode(defaultCode);
  }, [
    open,
    watchedBranchId,
    selectedBranchId,
    authorizedBranches,
    getDefaultCallingCode,
  ]);

  const createMutation = useMutation({
    mutationFn: async (input: {
      values: CreateMemberFormValues;
      e164Phone: string;
      openEnrollAfter: boolean;
    }) => {
      const res = unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/customers', {
          params: {
            path: { tenantId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body: {
            branchId: input.values.branchId,
            fullName: input.values.fullName,
            phone: input.e164Phone,
            email: input.values.email?.trim()
              ? input.values.email.trim()
              : null,
          },
        })
      );
      return { res, openEnrollAfter: input.openEnrollAfter };
    },
    onSuccess: async ({ res, openEnrollAfter }) => {
      await queryClient.invalidateQueries({ queryKey: keys.all });
      form.reset({
        branchId: selectedBranchId ?? authorizedBranches[0]?.branchId ?? '',
        fullName: '',
        email: '',
      });
      setPhoneInput('');
      setPhoneError(null);
      setIdempotencyKey(createIdempotencyKey());
      onOpenChange(false);
      if (
        openEnrollAfter &&
        canEnrollMemberships &&
        res.customer &&
        onCreatedAndEnroll
      ) {
        onCreatedAndEnroll({
          customerId: res.customer.customerId,
          fullName: res.customer.fullName,
        });
      }
    },
    onError: (err) => {
      const parsed = extractApiFieldErrors(err);
      if (parsed.fieldErrors.phone) {
        setPhoneError(parsed.fieldErrors.phone);
      }
      if (parsed.fieldErrors.fullName) {
        form.setError('fullName', { message: parsed.fieldErrors.fullName });
      }
      if (parsed.fieldErrors.email) {
        form.setError('email', { message: parsed.fieldErrors.email });
      }
      if (parsed.fieldErrors.branchId) {
        form.setError('branchId', { message: parsed.fieldErrors.branchId });
      }
    },
  });

  const handleCreateSubmit = form.handleSubmit((values) => {
    const resolved = resolvePhoneToE164(phoneInput, phoneCallingCode);
    if (!resolved.ok) {
      setPhoneError(resolved.error);
      return;
    }
    setPhoneError(null);
    createMutation.mutate({
      values,
      e164Phone: resolved.e164,
      openEnrollAfter: submitMode === 'create_enroll',
    });
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={`Add ${labels.singularLower}`}
        description={`Create a new ${labels.singularLower} record under an authorized branch.`}
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {createMutation.isError ? (
            <ErrorAlert
              message={extractApiFieldErrors(createMutation.error).summary}
              code={
                createMutation.error instanceof ApiClientError
                  ? createMutation.error.code
                  : undefined
              }
            />
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="create-member-branch">Branch</Label>
            <Select id="create-member-branch" {...form.register('branchId')}>
              <option value="">Select branch…</option>
              {authorizedBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.name} ({b.currency})
                </option>
              ))}
            </Select>
            {form.formState.errors.branchId ? (
              <p className="text-xs text-rose-600">
                {form.formState.errors.branchId.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="create-member-name">Full name</Label>
            <Input
              id="create-member-name"
              placeholder="Aarav Deshmukh"
              {...form.register('fullName')}
            />
            {form.formState.errors.fullName ? (
              <p className="text-xs text-rose-600">
                {form.formState.errors.fullName.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="create-member-phone">Phone number</Label>
            <PhoneInput
              id="create-member-phone"
              value={phoneInput}
              callingCode={phoneCallingCode}
              onCallingCodeChange={setPhoneCallingCode}
              onValueChange={(val) => {
                setPhoneInput(val);
                if (phoneError) {
                  setPhoneError(null);
                }
              }}
              error={phoneError}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="create-member-email">Email (optional)</Label>
            <Input
              id="create-member-email"
              type="email"
              placeholder="member@example.com"
              {...form.register('email')}
            />
            {form.formState.errors.email ? (
              <p className="text-xs text-rose-600">
                {form.formState.errors.email.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={canEnrollMemberships ? 'secondary' : 'primary'}
              disabled={createMutation.isPending}
              onClick={() => setSubmitMode('create')}
            >
              {createMutation.isPending && submitMode === 'create'
                ? 'Creating…'
                : `Create ${labels.singularLower}`}
            </Button>
            {canEnrollMemberships && onCreatedAndEnroll ? (
              <Button
                type="submit"
                disabled={createMutation.isPending}
                onClick={() => setSubmitMode('create_enroll')}
              >
                {createMutation.isPending && submitMode === 'create_enroll'
                  ? 'Creating…'
                  : 'Create & Enroll'}
              </Button>
            ) : null}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
