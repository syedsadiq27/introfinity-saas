'use client';

import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from './button';
import { Dialog, DialogContent } from './dialog';
import { ErrorAlert } from './error-alert';
import { Input } from './input';
import { Label } from './label';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  loading?: boolean;
  error?: string | null;
  onConfirm: (reason?: string) => void;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  requireReason = false,
  reasonLabel = 'Reason',
  reasonPlaceholder = 'Briefly explain why you are taking this action',
  loading = false,
  error = null,
  onConfirm,
}: ConfirmDialogProps) {
  const [reason, setReason] = React.useState('');

  React.useEffect(() => {
    if (!open) {
      setReason('');
    }
  }, [open]);

  const canSubmit = !loading && (!requireReason || reason.trim().length >= 3);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        <div className="space-y-4">
          {variant === 'danger' ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50/70 p-3 text-xs text-red-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>
                This action is permanent or cannot be easily undone. Please
                review before confirming.
              </span>
            </div>
          ) : null}

          {requireReason ? (
            <div className="space-y-1.5">
              <Label htmlFor="confirm-dialog-reason">{reasonLabel}</Label>
              <Input
                id="confirm-dialog-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={reasonPlaceholder}
                autoFocus
              />
            </div>
          ) : null}

          {error ? <ErrorAlert message={error} /> : null}

          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
            <Button
              type="button"
              variant="secondary"
              disabled={loading}
              onClick={() => onOpenChange(false)}
            >
              {cancelLabel}
            </Button>
            <Button
              type="button"
              variant={variant === 'danger' ? 'danger' : 'primary'}
              disabled={!canSubmit}
              onClick={() => onConfirm(requireReason ? reason.trim() : undefined)}
            >
              {loading ? 'Processing…' : confirmLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
