'use client';

import * as React from 'react';
import { Check, ChevronDown, Loader2, Search, X } from 'lucide-react';
import { unwrapApiResponse } from '@saas/api-client';
import { Badge, cn } from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';

export type CustomerComboboxOption = {
  customerId: string;
  fullName: string;
  phone: string;
  email: string | null;
  branchId: string;
  status: 'active' | 'archived';
};

export interface CustomerComboboxProps {
  tenantId: string;
  value: string;
  onChange: (customerId: string, customer?: CustomerComboboxOption) => void;
  branchId?: string | null;
  status?: 'active' | 'archived';
  placeholder?: string;
  allowClear?: boolean;
  clearLabel?: string;
  selectedCustomerHint?: CustomerComboboxOption | null;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  className?: string;
}

export function CustomerCombobox({
  tenantId,
  value,
  onChange,
  branchId,
  status = 'active',
  placeholder = 'Search member by name, phone, or email…',
  allowClear = false,
  clearLabel = 'All members',
  selectedCustomerHint = null,
  disabled = false,
  id,
  ariaLabel = 'Select member',
  className,
}: CustomerComboboxProps) {
  const { apiClient } = useAuth();
  const { authorizedBranches } = useTenantPermissions();

  const branchNameById = React.useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b.name])),
    [authorizedBranches]
  );

  const [open, setOpen] = React.useState(false);
  const [searchInput, setSearchInput] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [items, setItems] = React.useState<CustomerComboboxOption[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [selectedRecord, setSelectedRecord] =
    React.useState<CustomerComboboxOption | null>(selectedCustomerHint);
  const [activeIndex, setActiveIndex] = React.useState(0);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const requestSeqRef = React.useRef(0);

  React.useEffect(() => {
    if (selectedCustomerHint && selectedCustomerHint.customerId === value) {
      setSelectedRecord(selectedCustomerHint);
    } else if (!value) {
      setSelectedRecord(null);
    }
  }, [selectedCustomerHint, value]);

  React.useEffect(() => {
    if (!value) {
      return;
    }
    const existing = items.find((item) => item.customerId === value);
    if (existing) {
      setSelectedRecord(existing);
      return;
    }
    if (selectedRecord?.customerId === value) {
      return;
    }
    let cancelled = false;
    void apiClient
      .GET('/v1/tenants/{tenantId}/customers/{customerId}', {
        params: { path: { tenantId, customerId: value } },
      })
      .then((res) => unwrapApiResponse(res))
      .then((data) => {
        if (!cancelled && data.customer) {
          setSelectedRecord({
            customerId: data.customer.customerId,
            fullName: data.customer.fullName,
            phone: data.customer.phone,
            email: data.customer.email,
            branchId: data.customer.branchId,
            status: data.customer.status,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [apiClient, items, selectedRecord?.customerId, tenantId, value]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchPage = React.useCallback(
    async (cursor?: string | null, append = false) => {
      const seq = ++requestSeqRef.current;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);
      try {
        const res = unwrapApiResponse(
          await apiClient.GET('/v1/tenants/{tenantId}/customers', {
            params: {
              path: { tenantId },
              query: {
                branchId: branchId || undefined,
                status,
                q: debouncedSearch || undefined,
                limit: 20,
                cursor: cursor || undefined,
              },
            },
          })
        );
        if (seq !== requestSeqRef.current) {
          return;
        }
        const mapped: CustomerComboboxOption[] = res.data.map((c) => ({
          customerId: c.customerId,
          fullName: c.fullName,
          phone: c.phone,
          email: c.email,
          branchId: c.branchId,
          status: c.status,
        }));
        setItems((prev) => (append ? [...prev, ...mapped] : mapped));
        setNextCursor(res.page.nextCursor ?? null);
        if (!append) {
          setActiveIndex(0);
        }
      } catch (err) {
        if (seq !== requestSeqRef.current) {
          return;
        }
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to search members'
        );
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [apiClient, branchId, debouncedSearch, status, tenantId]
  );

  React.useEffect(() => {
    if (!open) {
      return;
    }
    void fetchPage(null, false);
  }, [fetchPage, open]);

  React.useEffect(() => {
    if (!open) {
      return;
    }
    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const phoneCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.phone, (counts.get(item.phone) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const handleSelect = (option: CustomerComboboxOption) => {
    setSelectedRecord(option);
    onChange(option.customerId, option);
    setOpen(false);
    setSearchInput('');
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedRecord(null);
    onChange('', undefined);
    setSearchInput('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        items.length === 0 ? 0 : Math.min(prev + 1, items.length - 1)
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => Math.max(prev - 1, 0));
      return;
    }
    if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      handleSelect(items[activeIndex]!);
    }
  };

  const triggerLabel = selectedRecord
    ? `${selectedRecord.fullName} · ${selectedRecord.phone}`
    : allowClear
      ? clearLabel
      : placeholder;

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              window.setTimeout(() => inputRef.current?.focus(), 0);
            }
            return next;
          });
        }}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-left text-sm transition-colors hover:border-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/25 disabled:cursor-not-allowed disabled:opacity-60',
          selectedRecord
            ? 'text-[var(--ink-primary)]'
            : 'text-[var(--ink-muted)]'
        )}
      >
        <span className="min-w-0 flex-1 truncate">{triggerLabel}</span>
        <span className="flex shrink-0 items-center gap-1">
          {allowClear && value ? (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear member selection"
              onClick={handleClear}
              className="rounded p-0.5 text-[var(--ink-muted)] hover:bg-[var(--surface-canvas)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          ) : null}
          <ChevronDown className="h-4 w-4 text-[var(--ink-muted)]" />
        </span>
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-50 mt-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-lg">
          <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              aria-label="Search members"
              className="w-full bg-transparent text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchInput('')}
                className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div
            role="listbox"
            className="max-h-64 overflow-y-auto py-1"
          >
            {allowClear ? (
              <button
                type="button"
                role="option"
                aria-selected={!value}
                onClick={() => {
                  setSelectedRecord(null);
                  onChange('', undefined);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--surface-canvas)]',
                  !value && 'bg-[var(--brand-soft)]/50 font-medium'
                )}
              >
                <span>{clearLabel}</span>
                {!value ? (
                  <Check className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                ) : null}
              </button>
            ) : null}

            {loading ? (
              <div className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-[var(--ink-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Searching members…
              </div>
            ) : errorMessage ? (
              <div className="px-3 py-4 text-xs text-red-600">
                {errorMessage}
              </div>
            ) : items.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-[var(--ink-muted)]">
                {debouncedSearch
                  ? `No members matched "${debouncedSearch}".`
                  : 'No members found in this scope.'}
              </div>
            ) : (
              <>
                {items.map((option, idx) => {
                  const isSelected = option.customerId === value;
                  const branchName = branchNameById.get(option.branchId);
                  const isSharedPhone = (phoneCounts.get(option.phone) ?? 0) > 1;
                  return (
                    <button
                      key={option.customerId}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(option)}
                      className={cn(
                        'flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs transition-colors',
                        idx === activeIndex && 'bg-[var(--surface-canvas)]',
                        isSelected && 'bg-[var(--brand-soft)]/50'
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-[var(--ink-primary)]">
                            {option.fullName}
                          </span>
                          {option.status === 'archived' ? (
                            <Badge tone="neutral">Archived</Badge>
                          ) : null}
                          {isSharedPhone ? (
                            <Badge tone="warning">Shared phone</Badge>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ink-muted)]">
                          <span className="font-mono">{option.phone}</span>
                          {branchName ? (
                            <span className="truncate">{String(branchName)}</span>
                          ) : null}
                          {option.email ? (
                            <span className="truncate">{option.email}</span>
                          ) : null}
                        </div>
                      </div>
                      {isSelected ? (
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brand-primary)]" />
                      ) : null}
                    </button>
                  );
                })}
                {nextCursor ? (
                  <div className="border-t border-[var(--border-hairline)] p-1.5">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void fetchPage(nextCursor, true)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium text-[var(--brand-primary)] hover:bg-[var(--surface-canvas)] disabled:opacity-60"
                    >
                      {loadingMore ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Loading more…
                        </>
                      ) : (
                        'Load more members'
                      )}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
