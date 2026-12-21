'use client';

import * as React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  BellRing,
  Check,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  Globe,
  MessageCircle,
  Phone,
  RotateCcw,
  UserCheck,
  Users,
} from 'lucide-react';

type WorkflowId = 'inquiries' | 'renewals' | 'billing' | 'website';

const WORKFLOW_TABS: Array<{
  id: WorkflowId;
  step: string;
  label: string;
  headline: string;
  summary: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'inquiries',
    step: '01',
    label: 'Lead to Member',
    headline:
      'Turn every walk-in, phone call, and website visit into a member.',
    summary:
      'Every prospect lands in one branch-aware pipeline with follow-up dates and notes. When they join, convert them in one click without re-typing a single field.',
    icon: Users,
  },
  {
    id: 'renewals',
    step: '02',
    label: 'Smart Renewals',
    headline: 'Catch expiring memberships before members drift away.',
    summary:
      'See exactly who expires this week across every branch, send polite WhatsApp renewal reminders in one tap, and renew seamlessly without losing remaining days.',
    icon: BellRing,
  },
  {
    id: 'billing',
    step: '03',
    label: 'Effortless Billing',
    headline: 'Collect full or partial payments and send crisp PDF receipts.',
    summary:
      'Record cash, card, or bank transfer at the front desk. Balances update immediately and members receive a clean, shareable receipt link.',
    icon: CreditCard,
  },
  {
    id: 'website',
    step: '04',
    label: 'Club Website',
    headline: 'Launch a high-converting gym website you control in minutes.',
    summary:
      'Update your photos, branch hours, programs, and pricing visibility right from your portal—with instant preview and publish controls.',
    icon: Globe,
  },
];

const INITIAL_PROSPECTS = [
  {
    id: 'p1',
    name: 'Rami Haddad',
    source: 'Website',
    branch: 'Downtown Flagship',
    interest: 'Quarterly Gold',
    converted: false,
  },
  {
    id: 'p2',
    name: 'Maya Patel',
    source: 'Walk-in',
    branch: 'Marina Studio',
    interest: 'Monthly Standard',
    converted: false,
  },
  {
    id: 'p3',
    name: 'Omar Farooq',
    source: 'Phone',
    branch: 'Downtown Flagship',
    interest: 'Personal Training',
    converted: true,
  },
];

const INITIAL_RENEWALS = [
  {
    id: 'r1',
    member: 'Layla Hassan',
    plan: 'Quarterly Gold',
    expiresIn: 'Expires in 2 days',
    reminded: false,
  },
  {
    id: 'r2',
    member: 'Zaid Al-Harbi',
    plan: 'Marina Monthly',
    expiresIn: 'Expires in 4 days',
    reminded: false,
  },
  {
    id: 'r3',
    member: 'Sara Mansour',
    plan: 'Monthly Standard',
    expiresIn: 'Expires tomorrow',
    reminded: true,
  },
];

export function SaasWorkflowExplorer() {
  const prefersReducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = React.useState<WorkflowId>('inquiries');

  const [prospects, setProspects] = React.useState(INITIAL_PROSPECTS);
  const [renewals, setRenewals] = React.useState(INITIAL_RENEWALS);
  const [invoicePaid, setInvoicePaid] = React.useState(false);
  const [paymentMethod, setPaymentMethod] = React.useState<'Card' | 'Cash'>(
    'Card'
  );
  const [showPublicPrices, setShowPublicPrices] = React.useState(true);
  const [accentTheme, setAccentTheme] = React.useState<
    '#059669' | '#E84D1C' | '#2563EB'
  >('#059669');

  const currentTab =
    WORKFLOW_TABS.find((t) => t.id === activeTab) ?? WORKFLOW_TABS[0];

  function handleConvertProspect(id: string) {
    setProspects((prev) =>
      prev.map((item) => (item.id === id ? { ...item, converted: true } : item))
    );
  }

  function handleSendReminder(id: string) {
    setRenewals((prev) =>
      prev.map((item) => (item.id === id ? { ...item, reminded: true } : item))
    );
  }

  return (
    <section id="workflows" className="bg-[#f7f5f0] py-20 sm:py-28 lg:py-32">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#e84d1c]">
            Interactive Product Tour
          </p>
          <h2 className="mt-3 font-[family-name:var(--font-display-saas)] text-3xl font-bold tracking-[-0.03em] text-[#111214] sm:text-5xl">
            Click through how your team runs the club every day.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-[#45474c]">
            Every screen below is interactive using sample club data—try
            converting a lead, sending a reminder, collecting a payment, or
            toggling public website pricing.
          </p>
        </div>

        <div className="mt-10 flex flex-wrap gap-2 border-b border-[#111214]/12 pb-5">
          {WORKFLOW_TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative inline-flex items-center gap-2.5 rounded-full px-5 py-2.5 text-sm font-semibold transition-colors ${
                  selected
                    ? 'text-white'
                    : 'text-[#45474c] hover:bg-[#111214]/5 hover:text-[#111214]'
                }`}
              >
                {selected ? (
                  <motion.span
                    layoutId="saas-workflow-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-[#111214]"
                  />
                ) : null}
                <span className="relative z-10 inline-flex items-center gap-2">
                  <span className="font-[family-name:var(--font-mono)] text-[11px] opacity-65">
                    {tab.step}
                  </span>
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-10 grid items-start gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <AnimatePresence mode="wait">
              <motion.div
                key={currentTab.id}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -12 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              >
                <span className="font-[family-name:var(--font-mono)] text-xs font-semibold text-[#e84d1c]">
                  WORKFLOW {currentTab.step}
                </span>
                <h3 className="mt-3 font-[family-name:var(--font-display-saas)] text-2xl font-bold tracking-[-0.025em] text-[#111214] sm:text-3xl">
                  {currentTab.headline}
                </h3>
                <p className="mt-4 text-sm leading-relaxed text-[#45474c] sm:text-base">
                  {currentTab.summary}
                </p>

                <div className="mt-8">
                  <a
                    href="#book-demo"
                    className="inline-flex items-center gap-2 text-sm font-semibold text-[#111214] underline decoration-[#e84d1c] decoration-2 underline-offset-4 transition-colors hover:text-[#e84d1c]"
                  >
                    See this workflow with your own club setup
                    <ArrowRight className="h-4 w-4" />
                  </a>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="lg:col-span-7">
            <div className="overflow-hidden rounded-[26px] border border-[#111214]/12 bg-white shadow-[0_24px_70px_-32px_rgba(17,18,20,0.22)]">
              <div className="flex items-center justify-between border-b border-[#111214]/8 bg-[#faf9f6] px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#111214]/20" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#111214]/20" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#111214]/20" />
                  <span className="ml-2 text-xs font-medium text-[#5c5f66]">
                    Kinetiq Club Portal · Interactive Sample
                  </span>
                </div>
                <span className="font-[family-name:var(--font-mono)] text-[11px] text-[#5c5f66]">
                  Live Demo State
                </span>
              </div>

              <div className="p-5 sm:p-7">
                <AnimatePresence mode="wait">
                  {activeTab === 'inquiries' ? (
                    <motion.div
                      key="pane-inquiries"
                      initial={
                        prefersReducedMotion ? false : { opacity: 0, x: 16 }
                      }
                      animate={{ opacity: 1, x: 0 }}
                      exit={
                        prefersReducedMotion
                          ? undefined
                          : { opacity: 0, x: -16 }
                      }
                      transition={{ duration: 0.25 }}
                      className="space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold uppercase tracking-wider text-[#5c5f66]">
                          Active Prospects
                        </p>
                        <button
                          type="button"
                          onClick={() => setProspects(INITIAL_PROSPECTS)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#5c5f66] hover:text-[#111214]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset
                        </button>
                      </div>

                      {prospects.map((prospect) => (
                        <motion.div
                          key={prospect.id}
                          layout={!prefersReducedMotion}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#111214]/10 bg-[#faf9f6] p-4"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-semibold text-[#111214]">
                                {prospect.name}
                              </p>
                              <span className="rounded-full bg-[#111214]/8 px-2 py-0.5 text-[11px] font-medium text-[#45474c]">
                                {prospect.source}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[#5c5f66]">
                              {prospect.branch} · {prospect.interest}
                            </p>
                          </div>

                          {prospect.converted ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                              <UserCheck className="h-3.5 w-3.5" />
                              Converted to Member
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleConvertProspect(prospect.id)}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#111214] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#e84d1c]"
                            >
                              Convert to Member
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </motion.div>
                      ))}
                    </motion.div>
                  ) : null}

                  {activeTab === 'renewals' ? (
                    <motion.div
                      key="pane-renewals"
                      initial={
                        prefersReducedMotion ? false : { opacity: 0, x: 16 }
                      }
                      animate={{ opacity: 1, x: 0 }}
                      exit={
                        prefersReducedMotion
                          ? undefined
                          : { opacity: 0, x: -16 }
                      }
                      transition={{ duration: 0.25 }}
                      className="space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold uppercase tracking-wider text-[#5c5f66]">
                          Upcoming Renewal Queue
                        </p>
                        <button
                          type="button"
                          onClick={() => setRenewals(INITIAL_RENEWALS)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#5c5f66] hover:text-[#111214]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset
                        </button>
                      </div>

                      {renewals.map((row) => (
                        <div
                          key={row.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#111214]/10 bg-[#faf9f6] p-4"
                        >
                          <div>
                            <p className="text-sm font-semibold text-[#111214]">
                              {row.member}
                            </p>
                            <p className="mt-0.5 text-xs text-[#5c5f66]">
                              {row.plan} ·{' '}
                              <span className="font-medium text-amber-700">
                                {row.expiresIn}
                              </span>
                            </p>
                          </div>

                          {row.reminded ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                              <Check className="h-3.5 w-3.5" />
                              WhatsApp Sent
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSendReminder(row.id)}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#16332b] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              Send Reminder
                            </button>
                          )}
                        </div>
                      ))}
                    </motion.div>
                  ) : null}

                  {activeTab === 'billing' ? (
                    <motion.div
                      key="pane-billing"
                      initial={
                        prefersReducedMotion ? false : { opacity: 0, x: 16 }
                      }
                      animate={{ opacity: 1, x: 0 }}
                      exit={
                        prefersReducedMotion
                          ? undefined
                          : { opacity: 0, x: -16 }
                      }
                      transition={{ duration: 0.25 }}
                      className="space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-[#111214]/10 bg-[#faf9f6] p-5">
                        <div>
                          <p className="font-[family-name:var(--font-mono)] text-xs text-[#5c5f66]">
                            INV-2026-0418 · Quarterly Gold (3 mo)
                          </p>
                          <p className="mt-1 text-base font-bold text-[#111214]">
                            Nadia Al-Mansoor
                          </p>
                          <p className="text-xs text-[#5c5f66]">
                            Downtown Flagship
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs text-[#5c5f66]">Balance Due</p>
                          <p className="font-[family-name:var(--font-mono)] text-2xl font-bold text-[#111214]">
                            {invoicePaid ? 'AED 0.00' : 'AED 540.00'}
                          </p>
                          <span
                            className={`mt-1 inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              invoicePaid
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {invoicePaid
                              ? `Paid via ${paymentMethod}`
                              : 'Unpaid'}
                          </span>
                        </div>
                      </div>

                      {!invoicePaid ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentMethod('Card');
                              setInvoicePaid(true);
                            }}
                            className="inline-flex items-center gap-2 rounded-full bg-[#111214] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#e84d1c]"
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            Record Card Payment
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentMethod('Cash');
                              setInvoicePaid(true);
                            }}
                            className="inline-flex items-center gap-2 rounded-full border border-[#111214]/20 px-5 py-2.5 text-xs font-semibold text-[#111214] transition-colors hover:border-[#111214]"
                          >
                            Record Cash Payment
                          </button>
                        </div>
                      ) : (
                        <motion.div
                          initial={
                            prefersReducedMotion ? false : { opacity: 0, y: 8 }
                          }
                          animate={{ opacity: 1, y: 0 }}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#16332b] p-4 text-white"
                        >
                          <div className="flex items-center gap-3">
                            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
                              <FileText className="h-4 w-4 text-emerald-300" />
                            </span>
                            <div className="text-xs">
                              <p className="font-semibold">
                                Receipt PDF Generated &amp; Ready
                              </p>
                              <p className="text-emerald-100/75">
                                Share securely via WhatsApp or email in one tap.
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setInvoicePaid(false)}
                            className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/25"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Replay
                          </button>
                        </motion.div>
                      )}
                    </motion.div>
                  ) : null}

                  {activeTab === 'website' ? (
                    <motion.div
                      key="pane-website"
                      initial={
                        prefersReducedMotion ? false : { opacity: 0, x: 16 }
                      }
                      animate={{ opacity: 1, x: 0 }}
                      exit={
                        prefersReducedMotion
                          ? undefined
                          : { opacity: 0, x: -16 }
                      }
                      transition={{ duration: 0.25 }}
                      className="space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setShowPublicPrices((v) => !v)}
                          className="inline-flex items-center gap-2 rounded-full border border-[#111214]/15 bg-[#faf9f6] px-4 py-2 text-xs font-semibold text-[#111214]"
                        >
                          {showPublicPrices ? (
                            <Eye className="h-3.5 w-3.5 text-emerald-700" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 text-[#5c5f66]" />
                          )}
                          Public Pricing:{' '}
                          {showPublicPrices ? 'Visible' : 'Hidden'}
                        </button>

                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[#5c5f66]">
                            Brand accent:
                          </span>
                          {(
                            [
                              ['#059669', 'Emerald'],
                              ['#E84D1C', 'Ember'],
                              ['#2563EB', 'Cobalt'],
                            ] as const
                          ).map(([hex, name]) => (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`Use ${name} brand color`}
                              onClick={() => setAccentTheme(hex)}
                              className={`h-6 w-6 rounded-full transition-transform ${
                                accentTheme === hex
                                  ? 'scale-110 ring-2 ring-[#111214] ring-offset-2'
                                  : ''
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-[#111317] p-5 text-white">
                        <div className="flex items-center justify-between">
                          <p className="font-[family-name:var(--font-display-gym)] text-2xl font-bold uppercase tracking-wide">
                            YOUR CLUB NAME
                          </p>
                          <span
                            className="rounded-full px-3 py-1 text-[11px] font-semibold text-white transition-colors"
                            style={{ backgroundColor: accentTheme }}
                          >
                            Book Free Trial
                          </span>
                        </div>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <div className="rounded-xl bg-white/[0.06] p-3.5">
                            <p className="text-xs font-semibold text-white">
                              Quarterly Gold
                            </p>
                            <p className="mt-1 font-[family-name:var(--font-mono)] text-lg font-bold text-white">
                              {showPublicPrices
                                ? 'AED 540.00'
                                : 'Inquire for Rates'}
                            </p>
                            <p className="mt-1 text-[11px] text-white/55">
                              24/7 access · Group classes
                            </p>
                          </div>
                          <div className="rounded-xl bg-white/[0.06] p-3.5">
                            <p className="text-xs font-semibold text-white">
                              Instant Contact
                            </p>
                            <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-white/75">
                              <Phone className="h-3 w-3" />
                              Direct branch routing
                            </p>
                            <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Synced with your portal
                            </p>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
