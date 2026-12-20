'use client';

import * as React from 'react';
import { Download, ExternalLink, Loader2 } from 'lucide-react';
import {
  ApiClientError,
  fetchBillingPdfBlob,
  type BillingPdfTarget,
} from '@saas/api-client';
import { Button } from '@saas/ui';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';

export function PdfDownloadButton({
  tenantId,
  target,
  label = 'PDF',
  mode = 'download',
  variant = 'secondary',
  size = 'sm',
  className,
}: {
  tenantId: string;
  target: BillingPdfTarget;
  label?: string;
  mode?: 'download' | 'preview';
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  className?: string;
}) {
  const { getAccessToken } = useAuth();
  const [loading, setLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const handleClick = async () => {
    setErrorMessage(null);
    setLoading(true);
    try {
      const { blob, filename } = await fetchBillingPdfBlob({
        baseUrl: portalConfig.apiBaseUrl,
        getAccessToken,
        tenantId,
        target,
        download: mode === 'download',
      });
      const objectUrl = URL.createObjectURL(blob);
      if (mode === 'preview') {
        const opened = window.open(objectUrl, '_blank', 'noopener,noreferrer');
        if (!opened) {
          const link = document.createElement('a');
          link.href = objectUrl;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          link.remove();
        }
      } else {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to download PDF right now.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        variant={variant}
        size={size}
        disabled={loading}
        onClick={handleClick}
        className={className}
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : mode === 'preview' ? (
          <ExternalLink className="h-3.5 w-3.5" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        <span>{loading ? 'Preparing…' : label}</span>
      </Button>
      {errorMessage ? (
        <span className="text-xs text-destructive">{errorMessage}</span>
      ) : null}
    </div>
  );
}
