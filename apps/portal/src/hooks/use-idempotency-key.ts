'use client';

import * as React from 'react';
import { createIdempotencyKey } from '@saas/api-client';

export function useIdempotencyKey() {
  const stateRef = React.useRef<{ fingerprint: string | null; key: string }>({
    fingerprint: null,
    key: createIdempotencyKey(),
  });

  const resolveKey = React.useCallback((payload: unknown): string => {
    const fingerprint = JSON.stringify(payload);
    if (stateRef.current.fingerprint !== fingerprint) {
      stateRef.current = {
        fingerprint,
        key: createIdempotencyKey(),
      };
    }
    return stateRef.current.key;
  }, []);

  const resetKey = React.useCallback(() => {
    stateRef.current = {
      fingerprint: null,
      key: createIdempotencyKey(),
    };
  }, []);

  return { resolveKey, resetKey };
}
