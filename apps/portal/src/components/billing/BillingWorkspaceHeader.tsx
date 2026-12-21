'use client';

import * as React from 'react';
import Link from 'next/link';
import { BookOpen, ChevronDown, ChevronUp } from 'lucide-react';
import { Badge, Button } from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { getBillingSections, type BillingSectionKey } from '@/lib/navigation';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export function BillingWorkspaceHeader({
  activeSection,
  title,
  description,
  actions,
  openDuesCount,
}: {
  activeSection: BillingSectionKey;
  title: string;
  description: string;
  actions?: React.ReactNode;
  openDuesCount?: number;
}) {
  const { tenantId } = useTenantWorkspace();
  const { can, canAny } = useTenantPermissions();

  const sections = getBillingSections(tenantId, can, canAny);
  const primarySections = sections.filter((s) => s.group === 'primary');
  const accountingSections = sections.filter((s) => s.group === 'accounting');
  const isAccountingActive = accountingSections.some(
    (s) => s.key === activeSection
  );

  const [accountingOpen, setAccountingOpen] =
    React.useState(isAccountingActive);

  React.useEffect(() => {
    if (isAccountingActive) {
      setAccountingOpen(true);
    }
  }, [isAccountingActive]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            {title}
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            {description}
          </p>
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)]">
          <nav
            aria-label="Billing sections"
            className="flex flex-wrap items-center gap-1"
          >
            {primarySections.map((item) => {
              const active = item.key === activeSection;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                      : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {item.label}
                  {item.key === 'dues' &&
                  typeof openDuesCount === 'number' &&
                  openDuesCount > 0 ? (
                    <Badge tone="warning">{openDuesCount}</Badge>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          {accountingSections.length > 0 ? (
            <div className="pb-1.5">
              <Button
                type="button"
                size="sm"
                variant={isAccountingActive ? 'secondary' : 'ghost'}
                aria-expanded={accountingOpen}
                onClick={() => setAccountingOpen((prev) => !prev)}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Accounting
                {accountingOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </Button>
            </div>
          ) : null}
        </div>

        {accountingOpen && accountingSections.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 px-3 py-2">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Accounting
            </span>
            {accountingSections.map((item) => {
              const active = item.key === activeSection;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[var(--brand-primary)] text-white shadow-2xs'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-card)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
