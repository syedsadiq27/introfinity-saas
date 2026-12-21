import * as React from 'react';
import { cn } from '../lib/cn';

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'default',
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'brand' | 'warning';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-[0_1px_2px_rgba(17,19,21,0.03)]',
        tone === 'brand' &&
          'border-[var(--brand-soft-border)] bg-[var(--brand-soft)]/40',
        tone === 'warning' && 'border-amber-200 bg-amber-50/40',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--ink-muted)]">
          {label}
        </span>
        {icon ? (
          <span className="text-[var(--ink-muted)]" aria-hidden="true">
            {icon}
          </span>
        ) : null}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]">
        {value}
      </div>
      {hint ? (
        <p className="mt-1 text-xs text-[var(--ink-muted)]">{hint}</p>
      ) : null}
    </div>
  );
}
