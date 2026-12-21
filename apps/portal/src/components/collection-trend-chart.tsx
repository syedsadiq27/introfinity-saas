'use client';

import * as React from 'react';
import { formatMinorCurrency } from '@saas/ui';

export type CollectionTrendPoint = {
  bucket: string;
  label: string;
  currency: string;
  operationalCollectionsMinor: number;
  historicalCollectionsMinor: number;
  grossCollectionsMinor: number;
  refundsMinor: number;
  netCollectionsMinor: number;
  invoicedMinor: number;
};

export function CollectionTrendChart({
  points,
  currency,
}: {
  points: CollectionTrendPoint[];
  currency: string;
}) {
  const maxMinor = React.useMemo(() => {
    let max = 0;
    for (const p of points) {
      if (p.grossCollectionsMinor > max) {
        max = p.grossCollectionsMinor;
      }
    }
    return max;
  }, [points]);

  if (points.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No collection data in this date range.
      </p>
    );
  }

  const labelStep =
    points.length <= 8
      ? 1
      : points.length <= 16
        ? 2
        : Math.ceil(points.length / 8);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" />
            Operational payments
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
            Legacy historical receipts
          </span>
        </div>
        <span>Peak: {formatMinorCurrency(maxMinor, currency)}</span>
      </div>

      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/40 p-3">
        <div className="relative">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex flex-col justify-between"
          >
            <div className="border-t border-dashed border-[var(--border-hairline)]" />
            <div className="border-t border-dashed border-[var(--border-hairline)]" />
            <div className="border-t border-[var(--border-hairline)]" />
          </div>

          <div
            className="relative flex h-40 items-end justify-center gap-1.5"
            role="img"
            aria-label={`Collection trend chart in ${currency}`}
          >
            {points.map((point) => {
              const totalHeightPct =
                maxMinor > 0
                  ? Math.max(
                      point.grossCollectionsMinor > 0 ? 6 : 0,
                      Math.round((point.grossCollectionsMinor / maxMinor) * 100)
                    )
                  : 0;
              const opPct =
                point.grossCollectionsMinor > 0
                  ? Math.round(
                      (point.operationalCollectionsMinor /
                        point.grossCollectionsMinor) *
                        100
                    )
                  : 0;
              const histPct = 100 - opPct;
              const tooltip = `${point.bucket}: Gross ${formatMinorCurrency(point.grossCollectionsMinor, currency)} (Operational ${formatMinorCurrency(point.operationalCollectionsMinor, currency)}, Historical ${formatMinorCurrency(point.historicalCollectionsMinor, currency)}, Refunds ${formatMinorCurrency(point.refundsMinor, currency)})`;

              return (
                <div
                  key={point.bucket}
                  title={tooltip}
                  className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
                >
                  <div
                    className="flex w-full max-w-14 flex-col justify-end overflow-hidden rounded-t-md transition-opacity group-hover:opacity-85"
                    style={{ height: `${totalHeightPct}%` }}
                  >
                    {point.historicalCollectionsMinor > 0 ? (
                      <div
                        className="w-full bg-amber-500"
                        style={{ height: `${histPct}%` }}
                      />
                    ) : null}
                    {point.operationalCollectionsMinor > 0 ? (
                      <div
                        className="w-full bg-emerald-600"
                        style={{ height: `${opPct}%` }}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between gap-1 text-[10px] text-muted-foreground">
          {points.map((point, index) => {
            const show =
              index === 0 ||
              index === points.length - 1 ||
              index % labelStep === 0;
            return (
              <span
                key={point.bucket}
                className="min-w-0 flex-1 truncate text-center"
              >
                {show ? point.label : ''}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
