'use client';

import * as React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Image as ImageIcon,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ApiClientError,
  fetchTenantWebsiteMediaBlob,
  uploadTenantWebsiteMedia,
} from '@saas/api-client';
import { Button } from '@saas/ui';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';

type MediaSlot = 'logo' | 'hero' | 'gallery_1' | 'gallery_2' | 'gallery_3';

interface WebsiteMediaSlotCardProps {
  tenantId: string;
  slot: MediaSlot;
  title: string;
  helperText: string;
  hasAsset: boolean;
  assetVersion?: string | null;
  canWrite: boolean;
  positionLabel?: string;
  onMovePrev?: () => void;
  onMoveNext?: () => void;
  onChanged: () => void;
}

export function WebsiteMediaSlotCard({
  tenantId,
  slot,
  title,
  helperText,
  hasAsset,
  assetVersion,
  canWrite,
  positionLabel,
  onMovePrev,
  onMoveNext,
  onChanged,
}: WebsiteMediaSlotCardProps) {
  const { apiClient, getAccessToken } = useAuth();
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    if (!hasAsset) {
      setPreviewUrl(null);
      return;
    }

    void fetchTenantWebsiteMediaBlob({
      baseUrl: portalConfig.apiBaseUrl,
      getAccessToken,
      tenantId,
      slot,
    })
      .then((blob) => {
        if (!active || !blob) {
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
      })
      .catch(() => {
        if (active) {
          setPreviewUrl(null);
        }
      });

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [tenantId, slot, hasAsset, assetVersion, reloadNonce, getAccessToken]);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await uploadTenantWebsiteMedia({
        baseUrl: portalConfig.apiBaseUrl,
        getAccessToken,
        tenantId,
        slot,
        file,
      });
      setReloadNonce((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Image upload failed'
      );
    } finally {
      setBusy(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  async function handleDelete() {
    setError(null);
    setBusy(true);
    try {
      await apiClient.DELETE('/v1/tenants/{tenantId}/website/media/{slot}', {
        params: { path: { tenantId, slot } },
      });
      setPreviewUrl(null);
      setReloadNonce((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to remove image'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-xs font-semibold text-[var(--ink-primary)]">
              {title}
            </p>
            {positionLabel ? (
              <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                {positionLabel}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
            {helperText}
          </p>
        </div>
        {canWrite ? (
          <div className="flex items-center gap-1">
            {onMovePrev ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={onMovePrev}
                aria-label={`Move ${title} earlier`}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            {onMoveNext ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={onMoveNext}
                aria-label={`Move ${title} later`}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => void handleFileChange(e)}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              {hasAsset ? 'Replace' : 'Upload'}
            </Button>
            {hasAsset ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void handleDelete()}
                aria-label={`Remove ${title}`}
              >
                <Trash2 className="h-3.5 w-3.5 text-rose-600" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex h-32 items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={title}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-1 text-slate-400">
            <ImageIcon className="h-5 w-5" />
            <span className="text-[11px]">No image uploaded</span>
          </div>
        )}
      </div>

      {error ? (
        <p className="mt-2 text-xs font-medium text-rose-600">{error}</p>
      ) : null}
    </div>
  );
}
