'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Link2,
  MessageSquare,
  ShieldCheck,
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
  Dialog,
  DialogContent,
  ErrorAlert,
  Label,
  Skeleton,
  Textarea,
  formatDateTime,
} from '@saas/ui';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';

type TemplateKey =
  | 'membership_renewal_reminder'
  | 'membership_enrolled'
  | 'membership_renewed'
  | 'payment_receipt'
  | 'invoice_summary';

type ContextKind =
  | 'membership'
  | 'invoice'
  | 'payment'
  | 'historical_receipt'
  | 'customer';

type SharedDocKind = 'invoice' | 'payment' | 'historical_receipt';

export type WhatsAppShareDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  customerId: string;
  templateKey: TemplateKey;
  contextKind: ContextKind;
  contextId?: string;
  variables?: Record<string, string>;
  includeDocumentShare?: boolean;
  documentKind?: SharedDocKind;
  documentId?: string;
  dedupeKey?: string;
  title?: string;
  onShared?: () => void;
};

export function WhatsAppShareDialog({
  open,
  onOpenChange,
  tenantId,
  customerId,
  templateKey,
  contextKind,
  contextId,
  variables,
  includeDocumentShare,
  documentKind,
  documentId,
  dedupeKey,
  title = 'Share via WhatsApp',
  onShared,
}: WhatsAppShareDialogProps) {
  const { apiClient } = useAuth();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const [messageBody, setMessageBody] = React.useState('');
  const [openedDeliveryId, setOpenedDeliveryId] = React.useState<string | null>(
    null
  );
  const [confirmedManually, setConfirmedManually] = React.useState(false);
  const [shareRevoked, setShareRevoked] = React.useState(false);

  const previewMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.POST('/v1/tenants/{tenantId}/notifications/preview', {
          params: { path: { tenantId } },
          body: {
            customerId,
            templateKey,
            contextKind,
            ...(contextId ? { contextId } : {}),
            ...(variables ? { variables } : {}),
            ...(includeDocumentShare ? { includeDocumentShare: true } : {}),
            ...(documentKind ? { documentKind } : {}),
            ...(documentId ? { documentId } : {}),
            publicApiBaseUrl: portalConfig.apiBaseUrl,
          },
        })
      ),
    onSuccess: (res) => {
      setMessageBody(res.preview.renderedMessage);
    },
  });

  const variablesKey = React.useMemo(
    () => JSON.stringify(variables ?? {}),
    [variables]
  );

  const previewMutateRef = React.useRef(previewMutation);
  previewMutateRef.current = previewMutation;

  React.useEffect(() => {
    if (open && customerId) {
      setOpenedDeliveryId(null);
      setConfirmedManually(false);
      setShareRevoked(false);
      setMessageBody('');
      previewMutateRef.current.reset();
      previewMutateRef.current.mutate();
    }
  }, [
    open,
    customerId,
    templateKey,
    contextKind,
    contextId,
    includeDocumentShare,
    documentKind,
    documentId,
    variablesKey,
  ]);

  const shareMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/notifications/manual-whatsapp',
          {
            params: { path: { tenantId } },
            body: {
              customerId,
              templateKey,
              contextKind,
              ...(contextId ? { contextId } : {}),
              messageBody: messageBody.trim(),
              ...(previewMutation.data?.preview.documentShare?.shareId
                ? {
                    documentShareId:
                      previewMutation.data.preview.documentShare.shareId,
                  }
                : {}),
              ...(dedupeKey ? { dedupeKey } : {}),
            },
          }
        )
      ),
    onSuccess: async (res) => {
      setOpenedDeliveryId(res.delivery.deliveryId);
      if (typeof window !== 'undefined' && res.whatsappUrl) {
        window.open(res.whatsappUrl, '_blank', 'noopener,noreferrer');
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['tenant', tenantId, 'notifications'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['tenant', tenantId, 'gym', 'reminders'],
        }),
      ]);
      onShared?.();
    },
  });

  const confirmManualMutation = useMutation({
    mutationFn: async (deliveryId: string) =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/notifications/deliveries/{deliveryId}/confirm-manual',
          {
            params: { path: { tenantId, deliveryId } },
          }
        )
      ),
    onSuccess: async () => {
      setConfirmedManually(true);
      await queryClient.invalidateQueries({
        queryKey: keys.notificationDeliveries({}),
      });
      await queryClient.invalidateQueries({
        queryKey: ['tenant', tenantId, 'notifications'],
      });
    },
  });

  const revokeShareMutation = useMutation({
    mutationFn: async (shareId: string) =>
      unwrapApiResponse(
        await apiClient.POST(
          '/v1/tenants/{tenantId}/notifications/document-shares/{shareId}/revoke',
          {
            params: { path: { tenantId, shareId } },
          }
        )
      ),
    onSuccess: () => {
      setShareRevoked(true);
    },
  });

  const preview = previewMutation.data?.preview ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description="Review and customize the message before launching WhatsApp. Opening WhatsApp is logged separately from confirmed delivery."
      >
        <div className="space-y-4">
          {previewMutation.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : previewMutation.isError ? (
            <ErrorAlert
              title="Unable to prepare WhatsApp preview"
              message={previewMutation.error.message}
              code={
                previewMutation.error instanceof ApiClientError
                  ? previewMutation.error.code
                  : undefined
              }
            />
          ) : preview ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 px-3.5 py-2.5 text-xs">
                <div>
                  <p className="font-semibold text-[var(--ink-primary)]">
                    {preview.customerFullName}
                  </p>
                  <p className="font-mono text-[var(--ink-muted)]">
                    {preview.recipientPhone}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge tone={preview.whatsappOptIn ? 'success' : 'danger'}>
                    {preview.whatsappOptIn ? 'WhatsApp opt-in' : 'Opted out'}
                  </Badge>
                  <Badge tone="neutral">v{preview.templateVersion}</Badge>
                </div>
              </div>

              {!preview.canSend && preview.blockedReason ? (
                <div className="flex items-start gap-2 rounded-xl border border-rose-300/70 bg-rose-50/70 p-3 text-xs text-rose-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{preview.blockedReason}</span>
                </div>
              ) : null}

              {preview.documentShare ? (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-primary)]">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      Temporary Secure PDF Link Attached
                    </span>
                    {!shareRevoked ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={revokeShareMutation.isPending}
                        onClick={() =>
                          revokeShareMutation.mutate(
                            preview.documentShare!.shareId
                          )
                        }
                      >
                        <XCircle className="h-3 w-3" />
                        Revoke link
                      </Button>
                    ) : (
                      <Badge tone="danger">Revoked</Badge>
                    )}
                  </div>
                  <p className="text-[var(--ink-muted)]">
                    <Link2 className="mr-1 inline h-3 w-3" />
                    Expires {formatDateTime(preview.documentShare.expiresAt)} ·
                    Max {preview.documentShare.maxDownloads} downloads · Never a
                    permanent public URL.
                  </p>
                </div>
              ) : null}

              {shareMutation.isError ? (
                <ErrorAlert
                  message={shareMutation.error.message}
                  code={
                    shareMutation.error instanceof ApiClientError
                      ? shareMutation.error.code
                      : undefined
                  }
                />
              ) : null}

              {openedDeliveryId ? (
                <div className="rounded-xl border border-amber-300/70 bg-amber-50/70 p-3.5 text-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-amber-950">
                      {confirmedManually
                        ? 'Marked as sent manually'
                        : 'WhatsApp opened — delivery not yet confirmed'}
                    </span>
                    <Badge tone={confirmedManually ? 'success' : 'warning'}>
                      {confirmedManually
                        ? 'Manually confirmed'
                        : 'WhatsApp opened'}
                    </Badge>
                  </div>
                  <p className="text-amber-900/90">
                    {confirmedManually
                      ? 'This manual WhatsApp share has been recorded as sent by staff.'
                      : 'Launching WhatsApp opens a pre-filled draft on your device. Press Send in WhatsApp, then optionally confirm below.'}
                  </p>
                  {!confirmedManually ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={confirmManualMutation.isPending}
                        onClick={() =>
                          confirmManualMutation.mutate(openedDeliveryId)
                        }
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {confirmManualMutation.isPending
                          ? 'Confirming…'
                          : 'Mark as sent manually'}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="wa-message-preview">
                    Editable Message Preview
                  </Label>
                  <Textarea
                    id="wa-message-preview"
                    rows={6}
                    value={messageBody}
                    onChange={(e) => setMessageBody(e.target.value)}
                    disabled={!preview.canSend || shareMutation.isPending}
                    className="font-sans text-sm"
                  />
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    User-initiated manual share via wa.me. No external WhatsApp
                    API is called.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
                  {openedDeliveryId ? 'Done' : 'Cancel'}
                </Button>
                {!openedDeliveryId ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      !preview.canSend ||
                      messageBody.trim().length < 5 ||
                      shareMutation.isPending
                    }
                    onClick={() => shareMutation.mutate()}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    {shareMutation.isPending
                      ? 'Opening WhatsApp…'
                      : 'Open in WhatsApp'}
                    <ExternalLink className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
