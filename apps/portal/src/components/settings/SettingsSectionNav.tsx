'use client';

import * as React from 'react';
import Link from 'next/link';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { getSettingsSections, type SettingsSectionKey } from '@/lib/navigation';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

export function SettingsSectionNav({
  activeSection,
}: {
  activeSection: SettingsSectionKey;
}) {
  const { tenantId } = useTenantWorkspace();
  const { enabledProducts, can, canAny } = useTenantPermissions();

  const sections = getSettingsSections(tenantId, enabledProducts, can, canAny);
  if (sections.length <= 1) {
    return null;
  }

  return (
    <nav
      aria-label="Settings sections"
      className="-mx-1 flex items-center gap-1 overflow-x-auto border-b border-[var(--border-hairline)] px-1"
    >
      {sections.map((section) => {
        const active = section.key === activeSection;
        return (
          <Link
            key={section.key}
            href={section.href}
            className={`shrink-0 border-b-2 px-3 py-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
              active
                ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {section.label}
          </Link>
        );
      })}
    </nav>
  );
}
