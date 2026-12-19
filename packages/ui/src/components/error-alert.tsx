import * as React from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '../lib/cn';

export function ErrorAlert({
  title = 'Unable to complete request',
  message,
  code,
  requestId,
  className,
}: {
  title?: string;
  message: string;
  code?: string;
  requestId?: string | null;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900',
        className
      )}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 text-xs text-rose-800">{message}</p>
        {code || requestId ? (
          <p className="mt-1 font-mono text-[11px] text-rose-700">
            {code ? `code=${code}` : null}
            {code && requestId ? ' · ' : null}
            {requestId ? `requestId=${requestId}` : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}
