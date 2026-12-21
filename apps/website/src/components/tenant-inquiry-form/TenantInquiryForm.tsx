'use client';

import * as React from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import {
  Button,
  Input,
  Select,
  Textarea,
  getReadableContrastText,
} from '@saas/ui';
import {
  getBrowserApiBaseUrl,
  type PublicWebsiteBranch,
} from '@/lib/public-api';

interface TenantInquiryFormProps {
  tenantSlug: string;
  businessName: string;
  branches: PublicWebsiteBranch[];
  serviceOptions: string[];
  selectedService?: string;
  ctaLabel: string;
  accentColor: string;
}

export function TenantInquiryForm({
  tenantSlug,
  businessName,
  branches,
  serviceOptions,
  selectedService,
  ctaLabel,
  accentColor,
}: TenantInquiryFormProps) {
  const [branchId, setBranchId] = React.useState(
    branches.length === 1 ? branches[0]!.branchId : ''
  );
  const [fullName, setFullName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [interestedService, setInterestedService] = React.useState(
    selectedService ?? ''
  );
  const [message, setMessage] = React.useState('');
  const [websiteTrap, setWebsiteTrap] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [receipt, setReceipt] = React.useState<{
    inquiryId: string;
    receivedAt: string;
  } | null>(null);
  const mountedAtRef = React.useRef<number>(Date.now());

  React.useEffect(() => {
    if (selectedService) {
      setInterestedService(selectedService);
    }
  }, [selectedService]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch(
        `${getBrowserApiBaseUrl()}/v1/public/sites/${encodeURIComponent(tenantSlug)}/inquiries`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            branchId: branchId || null,
            fullName: fullName.trim(),
            phone: phone.trim(),
            email: email.trim() || null,
            interestedService: interestedService.trim() || null,
            message: message.trim() || null,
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
            'Unable to send your inquiry right now. Please verify your contact details and try again.'
        );
        return;
      }

      setReceipt({
        inquiryId: payload?.inquiryId ?? 'received',
        receivedAt: payload?.receivedAt ?? new Date().toISOString(),
      });
      setFullName('');
      setPhone('');
      setEmail('');
      setMessage('');
    } catch {
      setError('Connection error while sending inquiry. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (receipt) {
    return (
      <div
        role="status"
        className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-6"
      >
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div className="space-y-2">
            <h3 className="text-base font-semibold text-slate-950">
              Inquiry sent to {businessName}
            </h3>
            <p className="text-sm text-slate-700">
              Thank you for reaching out. The team has received your inquiry and
              will follow up shortly.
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
                Send another message
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="tenant-inquiry-name"
            className="text-xs font-medium text-slate-700"
          >
            Full name *
          </label>
          <Input
            id="tenant-inquiry-name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Your full name"
          />
        </div>
        <div className="space-y-1.5">
          <label
            htmlFor="tenant-inquiry-phone"
            className="text-xs font-medium text-slate-700"
          >
            Phone / WhatsApp *
          </label>
          <Input
            id="tenant-inquiry-phone"
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+971 50 123 4567"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="tenant-inquiry-email"
            className="text-xs font-medium text-slate-700"
          >
            Email (optional)
          </label>
          <Input
            id="tenant-inquiry-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </div>

        {branches.length > 0 ? (
          <div className="space-y-1.5">
            <label
              htmlFor="tenant-inquiry-branch"
              className="text-xs font-medium text-slate-700"
            >
              Preferred branch
            </label>
            <Select
              id="tenant-inquiry-branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              <option value="">Any location</option>
              {branches.map((branch) => (
                <option key={branch.branchId} value={branch.branchId}>
                  {branch.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="tenant-inquiry-service"
          className="text-xs font-medium text-slate-700"
        >
          Interested membership or service
        </label>
        {serviceOptions.length > 0 ? (
          <div className="space-y-2">
            <Select
              id="tenant-inquiry-service"
              value={
                serviceOptions.includes(interestedService)
                  ? interestedService
                  : ''
              }
              onChange={(e) => setInterestedService(e.target.value)}
            >
              <option value="">Select a plan or service (optional)</option>
              {serviceOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <Input
            id="tenant-inquiry-service"
            value={interestedService}
            onChange={(e) => setInterestedService(e.target.value)}
            placeholder="e.g. Monthly Membership, Personal Training, Trial Visit"
          />
        )}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="tenant-inquiry-message"
          className="text-xs font-medium text-slate-700"
        >
          Message (optional)
        </label>
        <Textarea
          id="tenant-inquiry-message"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Preferred time to visit, fitness goals, or questions for our team."
        />
      </div>

      <div className="sr-only" aria-hidden="true">
        <label htmlFor="tenant-inquiry-trap">Leave blank</label>
        <input
          id="tenant-inquiry-trap"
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

      <button
        type="submit"
        disabled={submitting}
        style={{
          backgroundColor: accentColor,
          color: getReadableContrastText(accentColor),
        }}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold shadow-sm transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 disabled:opacity-60 sm:w-auto"
      >
        <Send className="h-4 w-4" />
        {submitting ? 'Sending…' : ctaLabel}
      </button>
    </form>
  );
}
