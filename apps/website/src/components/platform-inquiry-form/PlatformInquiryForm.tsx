'use client';

import * as React from 'react';
import { Button, Input, Select, Textarea } from '@saas/ui';
import { ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import { getBrowserApiBaseUrl } from '@/lib/public-api';

type InquiryKind = 'demo_request' | 'contact' | 'migration';

export function PlatformInquiryForm() {
  const [kind, setKind] = React.useState<InquiryKind>('demo_request');
  const [fullName, setFullName] = React.useState('');
  const [businessName, setBusinessName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [branchCount, setBranchCount] = React.useState('1');
  const [message, setMessage] = React.useState('');
  const [websiteTrap, setWebsiteTrap] = React.useState('');
  const [loadedAt] = React.useState<number>(() => Date.now());
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submittedId, setSubmittedId] = React.useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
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
            phone: phone.trim() ? phone.trim() : null,
            branchCount: branchCount ? Number(branchCount) : null,
            message: message.trim(),
            websiteTrap,
            submittedAfterMs: Math.max(0, Date.now() - loadedAt),
          }),
        }
      );

      const json = (await res.json().catch(() => ({}))) as {
        inquiryId?: string;
        error?: { message?: string };
      };

      if (!res.ok) {
        setError(
          json.error?.message ||
            'Unable to submit your request right now. Please try again.'
        );
        return;
      }

      setSubmittedId(json.inquiryId ?? 'received');
    } catch {
      setError('Network error while sending your inquiry. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (submittedId) {
    return (
      <div className="rounded-[24px] bg-[#16332b] p-8 text-white">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-400/20 text-emerald-300">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="space-y-2.5">
            <h3 className="font-[family-name:var(--font-display-saas)] text-xl font-bold text-white">
              We&apos;ve got your request
            </h3>
            <p className="text-sm leading-relaxed text-emerald-100/80">
              Our onboarding specialist will reach out with times for a private
              walkthrough tailored to your club&apos;s branches and member
              workflow.
            </p>
            <p className="font-[family-name:var(--font-mono)] text-xs text-emerald-300">
              Reference: {submittedId}
            </p>
            <div className="pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSubmittedId(null);
                  setFullName('');
                  setBusinessName('');
                  setEmail('');
                  setPhone('');
                  setMessage('');
                }}
              >
                Send another request
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <div className="grid grid-cols-3 gap-2 rounded-full bg-[#f7f5f0] p-1">
        {(
          [
            ['demo_request', 'Book a Demo'],
            ['migration', 'Switch & Migrate'],
            ['contact', 'Ask a Question'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setKind(value)}
            aria-pressed={kind === value}
            className={`rounded-full px-3 py-2 text-xs font-semibold transition-all ${
              kind === value
                ? 'bg-[#111214] text-white shadow-xs'
                : 'text-[#5c5f66] hover:text-[#111214]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="platform-fullName"
            className="text-xs font-semibold text-[#2d3035]"
          >
            Your name *
          </label>
          <Input
            id="platform-fullName"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Alex Rivera"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="platform-businessName"
            className="text-xs font-semibold text-[#2d3035]"
          >
            Gym or club name *
          </label>
          <Input
            id="platform-businessName"
            required
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder="Apex Athletic Club"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="platform-email"
            className="text-xs font-semibold text-[#2d3035]"
          >
            Work email *
          </label>
          <Input
            id="platform-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="alex@apexclub.com"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="platform-phone"
            className="text-xs font-semibold text-[#2d3035]"
          >
            Phone or WhatsApp
          </label>
          <Input
            id="platform-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+971 50 123 4567"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="platform-branches"
          className="text-xs font-semibold text-[#2d3035]"
        >
          How many locations do you operate?
        </label>
        <Select
          id="platform-branches"
          value={branchCount}
          onChange={(e) => setBranchCount(e.target.value)}
        >
          <option value="1">1 location</option>
          <option value="2">2–5 locations</option>
          <option value="6">6–15 locations</option>
          <option value="20">15+ locations</option>
        </Select>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="platform-message"
          className="text-xs font-semibold text-[#2d3035]"
        >
          Tell us about your club *
        </label>
        <Textarea
          id="platform-message"
          required
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Share your locations, rough member count, or what you want to simplify first."
        />
      </div>

      <div className="sr-only" aria-hidden="true">
        <label htmlFor="platform-websiteTrap">Leave empty</label>
        <input
          id="platform-websiteTrap"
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

      <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
        <p className="inline-flex items-center gap-1.5 text-xs text-[#5c5f66]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#16332b]" />
          Personal setup — we never auto-create accounts.
        </p>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-12 items-center gap-2 rounded-full bg-[#e84d1c] px-7 text-sm font-semibold text-white transition-colors hover:bg-[#d14114] disabled:opacity-60"
        >
          {submitting ? 'Sending…' : 'Request Walkthrough'}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}
