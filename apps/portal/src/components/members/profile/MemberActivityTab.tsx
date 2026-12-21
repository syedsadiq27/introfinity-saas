'use client';

import * as React from 'react';
import { History, MessageSquare, RefreshCw, StickyNote } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Select,
  Skeleton,
  Textarea,
  formatCalendarDate,
  formatDateTime,
  formatStatusLabel,
} from '@saas/ui';

type ActivityFilter = 'all' | 'notes' | 'communications' | 'history';

type CommunicationItem = {
  deliveryId: string;
  status: string;
  templateKey: string;
  createdAt: string;
  recipientPhone?: string | null;
  lastErrorMessage?: string | null;
};

type MembershipSummaryItem = {
  membershipId: string;
  planSnapshot: { name: string };
  startDate: string;
  endDate: string;
};

type MembershipEventItem = {
  eventId: string;
  kind: string;
  createdAt: string;
  planSnapshot: { name: string } | null;
  periodStart: string | null;
  periodEnd: string | null;
  reason?: string | null;
};

function deliveryBadge(status: string): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral' | 'brand';
} {
  switch (status) {
    case 'whatsapp_opened':
      return { label: 'WhatsApp opened (unconfirmed)', tone: 'warning' };
    case 'manually_confirmed':
      return { label: 'Manually confirmed', tone: 'success' };
    case 'delivered':
      return { label: 'Delivered (simulated)', tone: 'success' };
    case 'retrying':
      return { label: 'Retrying', tone: 'warning' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'suppressed_opted_out':
      return { label: 'Suppressed (opted out)', tone: 'neutral' };
    default:
      return { label: formatStatusLabel(status), tone: 'brand' };
  }
}

export function MemberActivityTab({
  canReadNotes,
  canWriteNotes,
  healthNotes,
  savingNotes,
  onSaveNotes,
  canReadCommunications,
  canSendNotifications,
  communications,
  communicationsLoading,
  onConfirmManual,
  onRetryDelivery,
  canReadMemberships,
  memberships,
  selectedHistoryMembershipId,
  onSelectHistoryMembershipId,
  historyEvents,
  historyLoading,
}: {
  canReadNotes: boolean;
  canWriteNotes: boolean;
  healthNotes: string;
  savingNotes: boolean;
  onSaveNotes: (nextNotes: string) => void;
  canReadCommunications: boolean;
  canSendNotifications: boolean;
  communications: CommunicationItem[];
  communicationsLoading: boolean;
  onConfirmManual: (deliveryId: string) => void;
  onRetryDelivery: (deliveryId: string) => void;
  canReadMemberships: boolean;
  memberships: MembershipSummaryItem[];
  selectedHistoryMembershipId: string | null;
  onSelectHistoryMembershipId: (id: string) => void;
  historyEvents: MembershipEventItem[];
  historyLoading: boolean;
}) {
  const [filter, setFilter] = React.useState<ActivityFilter>('all');
  const [editingNotes, setEditingNotes] = React.useState(false);
  const [notesDraft, setNotesDraft] = React.useState(healthNotes);

  React.useEffect(() => {
    setNotesDraft(healthNotes);
  }, [healthNotes]);

  const showNotes = canReadNotes && (filter === 'all' || filter === 'notes');
  const showComms =
    canReadCommunications && (filter === 'all' || filter === 'communications');
  const showHistory =
    canReadMemberships && (filter === 'all' || filter === 'history');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--surface-subtle)] p-1">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            filter === 'all'
              ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xs'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
          }`}
        >
          All Activity
        </button>
        {canReadNotes ? (
          <button
            type="button"
            onClick={() => setFilter('notes')}
            className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              filter === 'notes'
                ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xs'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Notes
          </button>
        ) : null}
        {canReadCommunications ? (
          <button
            type="button"
            onClick={() => setFilter('communications')}
            className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              filter === 'communications'
                ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xs'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Communications ({communications.length})
          </button>
        ) : null}
        {canReadMemberships ? (
          <button
            type="button"
            onClick={() => setFilter('history')}
            className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              filter === 'history'
                ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xs'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Membership History
          </button>
        ) : null}
      </div>

      {showNotes ? (
        <Card className="p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
              <StickyNote className="h-4 w-4 text-[var(--brand-primary)]" />
              Health &amp; Coaching Notes
            </h2>
            {canWriteNotes && !editingNotes ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setEditingNotes(true)}
              >
                Edit notes
              </Button>
            ) : null}
          </div>

          {editingNotes ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSaveNotes(notesDraft);
                setEditingNotes(false);
              }}
              className="mt-3 space-y-3"
            >
              <Textarea
                rows={4}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Add injuries, medical considerations, or coaching notes…"
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setNotesDraft(healthNotes);
                    setEditingNotes(false);
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={savingNotes}>
                  {savingNotes ? 'Saving…' : 'Save notes'}
                </Button>
              </div>
            </form>
          ) : (
            <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--ink-secondary)]">
              {healthNotes.trim() ||
                'No health or coaching notes recorded yet.'}
            </p>
          )}
        </Card>
      ) : null}

      {showComms ? (
        <Card className="overflow-hidden">
          <div className="border-b border-[var(--border-hairline)] px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
              <MessageSquare className="h-4 w-4 text-[var(--brand-primary)]" />
              Communications ({communications.length})
            </h2>
          </div>
          {communicationsLoading ? (
            <div className="p-4">
              <Skeleton className="h-20 w-full" />
            </div>
          ) : communications.length === 0 ? (
            <p className="p-4 text-sm text-[var(--ink-muted)]">
              No WhatsApp reminders or billing messages logged for this member
              yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {communications.map((c) => {
                const b = deliveryBadge(c.status);
                return (
                  <div
                    key={c.deliveryId}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={b.tone}>{b.label}</Badge>
                        <span className="font-medium text-[var(--ink-primary)]">
                          {formatStatusLabel(c.templateKey)}
                        </span>
                        <span className="text-xs text-[var(--ink-muted)]">
                          {formatDateTime(c.createdAt)}
                        </span>
                      </div>
                      {c.lastErrorMessage ? (
                        <p className="mt-1 text-xs text-rose-600">
                          {c.lastErrorMessage}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {c.status === 'whatsapp_opened' &&
                      canSendNotifications ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onConfirmManual(c.deliveryId)}
                        >
                          Confirm sent
                        </Button>
                      ) : null}
                      {(c.status === 'failed' || c.status === 'retrying') &&
                      canSendNotifications ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onRetryDelivery(c.deliveryId)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      ) : null}

      {showHistory ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
              <History className="h-4 w-4 text-[var(--brand-primary)]" />
              Membership Events
            </h2>
            {memberships.length > 1 ? (
              <Select
                aria-label="Select membership cycle"
                value={selectedHistoryMembershipId ?? ''}
                onChange={(e) => onSelectHistoryMembershipId(e.target.value)}
                className="h-8 w-64 text-xs"
              >
                {memberships.map((m) => (
                  <option key={m.membershipId} value={m.membershipId}>
                    {m.planSnapshot.name} ({formatCalendarDate(m.startDate)} →{' '}
                    {formatCalendarDate(m.endDate)})
                  </option>
                ))}
              </Select>
            ) : null}
          </div>

          {historyLoading ? (
            <div className="p-4">
              <Skeleton className="h-20 w-full" />
            </div>
          ) : historyEvents.length === 0 ? (
            <p className="p-4 text-sm text-[var(--ink-muted)]">
              No membership lifecycle events recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {historyEvents.map((ev) => (
                <div
                  key={ev.eventId}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          ev.kind === 'canceled'
                            ? 'danger'
                            : ev.kind === 'renewed'
                              ? 'brand'
                              : 'success'
                        }
                      >
                        {ev.kind}
                      </Badge>
                      <span className="font-medium text-[var(--ink-primary)]">
                        {ev.planSnapshot?.name ?? 'Membership'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                      {ev.periodStart && ev.periodEnd
                        ? `${formatCalendarDate(ev.periodStart)} → ${formatCalendarDate(ev.periodEnd)}`
                        : '—'}
                      {ev.reason ? ` · Reason: ${ev.reason}` : ''}
                    </p>
                  </div>
                  <span className="text-xs text-[var(--ink-muted)]">
                    {formatDateTime(ev.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
