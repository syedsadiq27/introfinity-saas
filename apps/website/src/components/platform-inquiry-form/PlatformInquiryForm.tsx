'use client';

import * as React from 'react';
import { CheckCircle2, Send, ShieldCheck } from 'lucide-react';
import { Button, Input, Select, Textarea } from '@saas/ui';
import { getBrowserApiBaseUrl } from '@/lib/public-api';

type InquiryKind = 'demo_request' | 'migration' | 'contact';

export function PlatformInquiryForm() {
  const [kind, setKind] = React.useState<InquiryKind>('demo_request');
  const [fullName, setFullName] = React.useState('');
  const [businessName, setBusinessName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [branchCount, setBranchCount] = React.useState('1');
  const [message, setMessage] = React.useState('');
  const [websiteTrap, setWebsiteTrap] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [receipt, setReceipt] = React.useState<{
    inquiryId: string;
    receivedAt: string;
  } | null>(null);
  const mountedAtRef = React.useRef<number>(Date.now());

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const parsedBranches = Number.parseInt(branchCount, 10);
      const res = await fetch(
        `${getBrowserApiBaseUrl()}/v1/public/platform/inquiries`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind,
            fullName: fullName.trim(),
            businessName: businessName.trim(),
            email: email.trim(),
            phone: phone.trim() || null,
            branchCount:
              Number.isFinite(parsedBranches) && parsedBranches > 0
                ? parsedBranches
                : null,
            message: message.trim(),
            websiteTrap,
            submittedAfterMs: Math.max(1500, Date.now() - mountedAtRef.current),
          }),
        }
      );

      const payload = (await res.json().catch(() => null)) as {
        inquiryId?: string;
        receivedAt?: string;
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        setError(
          payload?.error?.message ??
            'Unable to submit your request right now. Please check all fields and try again.'
        );
        return;
      }

      setReceipt({
        inquiryId: payload?.inquiryId ?? 'submitted',
        receivedAt: payload?.receivedAt ?? new Date().toISOString(),
      });
      setFullName('');
      setBusinessName('');
      setEmail('');
      setPhone('');
      setBranchCount('1');
      setMessage('');
    } catch {
      setError('Network error while submitting request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (receipt) {
    return (
      <div
        role="status"
        className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 text-slate-900"
      >
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div className="space-y-2">
            <h3 className="text-lg font-semibold text-slate-950">
              Request received
            </h3>
            <p className="text-sm leading-relaxed text-slate-700">
              Our onboarding team has logged your inquiry and will respond with
              a tailored walkthrough and migration plan. Workspaces are
              provisioned individually after a guided onboarding review.
            </p>
            <p className="font-mono text-xs text-slate-500">
              Reference: {receipt.inquiryId}
            </p>
            <div className="pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setReceipt(null)}
              >
                Send another inquiry
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Inquiry type">
        {(
          [
            { id: 'demo_request', label: 'Book a Demo' },
            { id: 'migration', label: 'Migration Review' },
            { id: 'contact', label: 'General Contact' },
          ] as const
        ).map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => setKind(option.id)}
            aria-pressed={kind === option.id}
            className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
              kind === option.id
                ? 'border-slate-950 bg-slate-950 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="platform-inquiry-name"
            className="text-xs font-medium text-slate-700"
          >
            Your name *
          </label>
          <Input
            id="platform-inquiry-name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Alex Rivera"
          />
        </div>
        <div className="space-y-1.5">
          <label
            htmlFor="platform-inquiry-business"
            className="text-xs font-medium text-slate-700"
          >
            Business / gym name *
          </label>
          <Input
            id="platform-inquiry-business"
            required
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder="Apex Athletic Club"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5 sm:col-span-1">
          <label
            htmlFor="platform-inquiry-email"
            className="text-xs font-medium text-slate-700"
          >
            Work email *
          </label>
          <Input
            id="platform-inquiry-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="alex@apexclub.com"
          />
        </div>
        <div className="space-y-1.5 sm:col-span-1">
          <label
            htmlFor="platform-inquiry-phone"
            className="text-xs font-medium text-slate-700"
          >
            Phone / WhatsApp
          </label>
          <Input
            id="platform-inquiry-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+971 50 123 4567"
          />
        </div>
        <div className="space-y-1.5 sm:col-span-1">
          <label
            htmlFor="platform-inquiry-branches"
            className="text-xs font-medium text-slate-700"
          >
            Locations
          </label>
          <Select
            id="platform-inquiry-branches"
            value={branchCount}
            onChange={(e) => setBranchCount(e.target.value)}
          >
            <option value="1">1 branch</option>
            <option value="2">2–5 branches</option>
            <option value="6">6–15 branches</option>
            <option value="20">15+ branches</option>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="platform-inquiry-message"
          className="text-xs font-medium text-slate-700"
        >
          How can we help? *
        </label>
        <Textarea
          id="platform-inquiry-message"
          required
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Tell us about your locations, current member volume, billing workflow, or data migration timeline."
        />
      </div>

      <div className="sr-only" aria-hidden="true">
        <label htmlFor="platform-inquiry-company-url">Leave empty</label>
        <input
          id="platform-inquiry-company-url"
          tabIndex={-1}
          autoComplete="off"
          value={websiteTrap}
          onChange={(e) => setWebsiteTrap(e.target.value)}
        />
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          {error}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-1.5 text-xs text-slate-500">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          Guided onboarding — no automated tenant creation.
        </p>
        <Button type="submit" disabled={submitting} size="md">
          <Send className="h-4 w-4" />
          {submitting ? 'Sending request…' : 'Submit Request'}
        </Button>
      </div>
    </form>
  );
}
