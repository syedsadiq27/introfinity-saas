import * as React from 'react';
import { AlertTriangle } from 'lucide-react';

export function SubscriptionWarningBanner({
  message = 'Your tenant subscription requires attention. Please review subscription status with your account owner to avoid service interruption.',
  action,
}: {
  message?: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 lg:px-8"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
        <span className="font-medium">{message}</span>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
