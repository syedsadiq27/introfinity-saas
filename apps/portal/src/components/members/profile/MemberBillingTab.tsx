'use client';

import * as React from 'react';
import Link from 'next/link';
import { CreditCard, FileText, MessageSquare } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Skeleton,
  formatCalendarDate,
  formatMinorCurrency,
  formatStatusLabel,
} from '@saas/ui';
import { PdfDownloadButton } from '@/components/pdf-download-button';

type InvoiceItem = {
  invoiceId: string;
  invoiceNumber: string;
  effectiveDate: string;
  totalMinor: number;
  balanceDueMinor: number;
  currency: string;
  status: string;
};

type HistoricalReceiptItem = {
  receiptId: string;
  receiptNumber?: string | null;
  effectiveDate: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  planName?: string | null;
};

export function MemberBillingTab({
  tenantId,
  customerId,
  invoices,
  invoicesLoading,
  historicalReceipts,
  canRecordPayments,
  canSendNotifications,
  onCollectInvoice,
  onShareInvoice,
}: {
  tenantId: string;
  customerId: string;
  invoices: InvoiceItem[];
  invoicesLoading: boolean;
  historicalReceipts: HistoricalReceiptItem[];
  canRecordPayments: boolean;
  canSendNotifications: boolean;
  onCollectInvoice: (inv: InvoiceItem) => void;
  onShareInvoice: (inv: InvoiceItem) => void;
}) {
  const base = `/t/${tenantId}`;

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              Invoices
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              View dues, collect payment, download PDFs, or share via WhatsApp
            </p>
          </div>
          <Button asChild size="sm" variant="secondary">
            <Link href={`${base}/billing/invoices?customerId=${customerId}`}>
              All member invoices
            </Link>
          </Button>
        </div>

        {invoicesLoading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : invoices.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<FileText className="h-5 w-5" />}
              title="No invoices yet"
              description="Invoices created during enrollment, renewal, or manual billing will appear here."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  <th className="px-4 py-2.5">Invoice #</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Balance Due</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {invoices.map((inv) => (
                  <tr key={inv.invoiceId}>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-[var(--ink-primary)]">
                      {inv.invoiceNumber}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--ink-secondary)]">
                      {formatCalendarDate(inv.effectiveDate)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatMinorCurrency(inv.totalMinor, inv.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">
                      <span
                        className={
                          inv.balanceDueMinor > 0
                            ? 'text-amber-700'
                            : 'text-[var(--ink-muted)]'
                        }
                      >
                        {formatMinorCurrency(inv.balanceDueMinor, inv.currency)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        tone={
                          inv.status === 'paid'
                            ? 'success'
                            : inv.status === 'void'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {formatStatusLabel(inv.status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <PdfDownloadButton
                          tenantId={tenantId}
                          target={{ kind: 'invoice', invoiceId: inv.invoiceId }}
                          label="PDF"
                        />
                        {canSendNotifications ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Share invoice ${inv.invoiceNumber} on WhatsApp`}
                            onClick={() => onShareInvoice(inv)}
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                        {inv.balanceDueMinor > 0 &&
                        inv.status !== 'void' &&
                        canRecordPayments ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => onCollectInvoice(inv)}
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            Collect
                          </Button>
                        ) : null}
                        <Button asChild size="sm" variant="ghost">
                          <Link
                            href={`${base}/billing/invoices/${inv.invoiceId}`}
                          >
                            View / Pay
                          </Link>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {historicalReceipts.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="border-b border-[var(--border-hairline)] px-4 py-3">
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              Migrated Historical Receipts ({historicalReceipts.length})
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              Read-only payment history preserved from prior system records
            </p>
          </div>
          <div className="divide-y divide-[var(--border-hairline)]">
            {historicalReceipts.map((r) => (
              <div
                key={r.receiptId}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
              >
                <div>
                  <p className="font-medium text-[var(--ink-primary)]">
                    {r.receiptNumber ?? r.receiptId}
                    {r.planName ? ` · ${r.planName}` : ''}
                  </p>
                  <p className="text-xs text-[var(--ink-muted)]">
                    {r.effectiveDate
                      ? formatCalendarDate(r.effectiveDate)
                      : '—'}{' '}
                    · {formatStatusLabel(r.method)}
                  </p>
                </div>
                <span className="font-medium tabular-nums text-[var(--ink-primary)]">
                  {formatMinorCurrency(r.amountMinor, r.currency)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
