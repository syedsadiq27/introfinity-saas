'use client';

import * as React from 'react';
import { fetchCustomerPhotoBlob } from '@saas/api-client';
import { cn, getInitials } from '@saas/ui';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';

export function CustomerAvatar({
  tenantId,
  customerId,
  fullName,
  hasPhoto,
  photoVersion,
  size = 'md',
  className,
}: {
  tenantId: string;
  customerId: string;
  fullName: string;
  hasPhoto: boolean;
  photoVersion?: string | number | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const { getAccessToken } = useAuth();
  const [objectUrl, setObjectUrl] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!hasPhoto) {
      setObjectUrl(null);
      return;
    }
    const controller = new AbortController();
    let createdUrl: string | null = null;
    void fetchCustomerPhotoBlob({
      baseUrl: portalConfig.apiBaseUrl,
      getAccessToken,
      tenantId,
      customerId,
      signal: controller.signal,
    })
      .then((blob) => {
        if (blob && !controller.signal.aborted) {
          createdUrl = URL.createObjectURL(blob);
          setObjectUrl(createdUrl);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setObjectUrl(null);
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [tenantId, customerId, hasPhoto, photoVersion, getAccessToken]);

  const sizeClass =
    size === 'sm'
      ? 'h-8 w-8 text-xs'
      : size === 'lg'
        ? 'h-12 w-12 text-sm'
        : 'h-9 w-9 text-xs';

  if (objectUrl) {
    return (
      <img
        src={objectUrl}
        alt={fullName}
        className={cn(
          'shrink-0 rounded-full border border-[var(--border-hairline)] object-cover',
          sizeClass,
          className
        )}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border border-[var(--brand-soft-border)] bg-[var(--brand-soft)] font-semibold text-[var(--brand-primary)]',
        sizeClass,
        className
      )}
    >
      {getInitials(fullName)}
    </span>
  );
}
