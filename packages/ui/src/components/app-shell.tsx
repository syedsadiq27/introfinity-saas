'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Menu, X } from 'lucide-react';
import { cn } from '../lib/cn';

export type NavItem = {
  href: string;
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  badge?: string;
};

export type NavSection = {
  title?: string;
  items: NavItem[];
};

export function AppShell({
  brand,
  sections,
  renderLink,
  topBarLeft,
  topBarRight,
  banner,
  sidebarFooter,
  children,
}: {
  brand: React.ReactNode;
  sections: NavSection[];
  renderLink: (
    item: NavItem,
    className: string,
    onNavigate?: () => void
  ) => React.ReactNode;
  topBarLeft?: React.ReactNode;
  topBarRight?: React.ReactNode;
  banner?: React.ReactNode;
  sidebarFooter?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const renderNavContent = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center border-b border-[var(--border-hairline)] px-4">
        {brand}
      </div>
      <nav
        aria-label="Primary navigation"
        className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
      >
        {sections.map((section, idx) => (
          <div key={section.title ?? idx} className="space-y-1">
            {section.title ? (
              <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                {section.title}
              </p>
            ) : null}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const itemClass = cn(
                  'flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]',
                  item.active
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-primary)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'
                );
                return (
                  <li key={item.href}>
                    {renderLink(item, itemClass, onNavigate)}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      {sidebarFooter ? (
        <div className="border-t border-[var(--border-hairline)] p-3">
          {sidebarFooter}
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--ink-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--brand-primary)] focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-[var(--border-hairline)] bg-[var(--surface-card)] lg:block">
        {renderNavContent()}
      </aside>

      <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/40 lg:hidden" />
          <DialogPrimitive.Content
            aria-label="Mobile navigation"
            className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-xl focus:outline-none lg:hidden"
          >
            <DialogPrimitive.Title className="sr-only">
              Navigation menu
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close navigation menu"
              className="absolute right-3 top-3 rounded-lg p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
            {renderNavContent(() => setMobileOpen(false))}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--surface-card)]/95 px-4 backdrop-blur-xs lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            {topBarLeft}
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {topBarRight}
          </div>
        </header>

        {banner}

        <main
          id="main-content"
          className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-8 lg:py-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
