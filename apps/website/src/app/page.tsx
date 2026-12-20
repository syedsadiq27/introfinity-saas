import Link from 'next/link';
import {
  ArrowRight,
  BellRing,
  Building2,
  CheckCircle2,
  Dumbbell,
  Globe,
  Layers,
  Lock,
  Scale,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { PlatformInquiryForm } from '@/components/platform-inquiry-form';

const CAPABILITIES = [
  {
    icon: Building2,
    title: 'Multi-Branch Isolation & RBAC',
    description:
      'Operate one flagship studio or twenty regional branches with branch-scoped roles, local currencies, and timezone-aware renewals.',
  },
  {
    icon: Scale,
    title: 'Double-Entry Billing Ledger',
    description:
      'Every invoice, partial payment, opening balance, credit note, and refund posts to an immutable subledger with automated reconciliation.',
  },
  {
    icon: Users,
    title: 'Memberships & Inquiry Pipeline',
    description:
      'Capture website, walk-in, and telephone prospects, track follow-up dates and staff notes, and convert directly into active members.',
  },
  {
    icon: BellRing,
    title: 'Renewal Reminders & WhatsApp Flows',
    description:
      'Queue upcoming renewals, share short-lived authenticated PDF invoices and receipts, and preserve full customer communication logs.',
  },
  {
    icon: Globe,
    title: 'Independent Tenant Websites',
    description:
      'Give every onboarded gym a fast, SEO-ready public storefront with configurable pricing visibility, branch hours, and custom-domain readiness.',
  },
  {
    icon: Lock,
    title: 'Platform Governance & Portability',
    description:
      'Individual tenant onboarding, strict server-side authorization boundaries, and platform-audited data import and portability exports.',
  },
] as const;

export default function MarketingHomePage() {
  const portalUrl =
    process.env.NEXT_PUBLIC_PORTAL_URL || 'http://localhost:3002';

  return (
    <div className="min-h-screen bg-[#f8f7f4] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f8f7f4]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-emerald-400">
              <Dumbbell className="h-4 w-4" />
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-tight text-slate-950">
                Athletic Ops
              </span>
              <span className="hidden text-[11px] font-medium text-slate-500 sm:block">
                Multi-Branch Operations Platform
              </span>
            </div>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-7 text-xs font-semibold text-slate-600 md:flex"
          >
            <a href="#capabilities" className="hover:text-slate-950">
              Capabilities
            </a>
            <a href="#tenant-sites" className="hover:text-slate-950">
              Tenant Websites
            </a>
            <a href="#demo" className="hover:text-slate-950">
              Request Demo
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              href="/sites/alpha-athletics"
              className="hidden rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:inline-flex"
            >
              Live Demo Site
            </Link>
            <a
              href={portalUrl}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
            >
              Portal Sign In
              <ArrowRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main>
        <section className="border-b border-slate-200/80 bg-slate-950 text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-12 lg:px-8">
            <div className="space-y-6 lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Ledger-Backed Multi-Branch Gym SaaS
              </div>

              <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl sm:leading-[1.08]">
                Run every gym branch on one verifiable operations and billing
                backbone.
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-slate-300">
                From branded public websites and walk-in inquiry follow-ups to
                memberships, invoices, WhatsApp renewals, and double-entry
                reconciliation — engineered for multi-location operators who
                refuse messy spreadsheets.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#demo"
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
                >
                  Book a Platform Demo
                  <ArrowRight className="h-4 w-4" />
                </a>
                <Link
                  href="/sites/alpha-athletics"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition-colors hover:border-slate-500"
                >
                  <Globe className="h-4 w-4 text-emerald-400" />
                  Explore Tenant Website
                </Link>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
                <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    <Layers className="h-4 w-4 text-emerald-400" />
                    Platform Architecture
                  </div>
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                    Tenant Isolated
                  </span>
                </div>

                <div className="mt-5 space-y-3">
                  {[
                    {
                      label: '01 · Public Website & Inquiries',
                      detail:
                        'Published tenant storefront, branch hours, spam-protected prospect capture',
                    },
                    {
                      label: '02 · Operations & Memberships',
                      detail:
                        'Lead conversion, branch-scoped staff RBAC, renewals & member portal',
                    },
                    {
                      label: '03 · Financial Subledger',
                      detail:
                        'Invoices, allocations, credits, historical receipts & reconciliation',
                    },
                    {
                      label: '04 · Guided Platform Onboarding',
                      detail:
                        'Dedicated admin-assisted data migration, imports & portability exports',
                    },
                  ].map((layer) => (
                    <div
                      key={layer.label}
                      className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5"
                    >
                      <p className="text-xs font-semibold text-white">
                        {layer.label}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        {layer.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          id="capabilities"
          className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8"
        >
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">
              Platform Capabilities
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
              Everything multi-branch teams need, without bloated CRM overhead
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base">
              Built cleanly around strict tenant boundaries, auditable
              financials, and practical day-to-day front-desk workflows.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <article
                  key={cap.title}
                  className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-950 text-emerald-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-950">
                    {cap.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {cap.description}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        <section
          id="tenant-sites"
          className="border-y border-slate-200 bg-white py-16 sm:py-20"
        >
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
            <div className="space-y-4 lg:col-span-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">
                Branded Tenant Storefronts
              </p>
              <h2 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                Every business controls its own public website and inquiry
                funnel
              </h2>
              <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
                Gym owners manage branding, logos, facility highlights, branch
                hours, and pricing visibility directly from the Tenant Portal —
                with instant preview, publish/unpublish controls, and zero
                exposure of private operational records.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-slate-700">
                {[
                  'Explicit public visibility toggles for pricing, phone, email, and branches',
                  'Direct inquiry routing linked to the tenant and preferred branch',
                  'Custom-domain ready URL resolution with SEO metadata per tenant',
                ].map((point) => (
                  <li key={point} className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
              <div className="pt-3">
                <Link
                  href="/sites/alpha-athletics"
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
                >
                  Preview Alpha Athletics Public Site
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-slate-200 bg-[#f8f7f4] p-6">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3 text-xs text-slate-500">
                  <span className="font-mono">/sites/alpha-athletics</span>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                    Published
                  </span>
                </div>
                <div className="mt-5 space-y-4">
                  <div className="rounded-xl bg-slate-900 p-5 text-white">
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                      Alpha Athletics
                    </p>
                    <p className="mt-1 text-lg font-bold">
                      Performance strength &amp; conditioning across Dubai
                    </p>
                    <p className="mt-2 text-xs text-slate-300">
                      2 Branches · Published Plans · Direct Branch Inquiry Form
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-semibold text-slate-900">
                        Public Data Boundary
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        Only published fields and visible branches are served by
                        public endpoints.
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-semibold text-slate-900">
                        Zero-Friction Lead Conversion
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        Website inquiries flow straight into the portal for
                        follow-up and one-click customer conversion.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          id="demo"
          className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8"
        >
          <div className="grid gap-10 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">
                Onboarding &amp; Demos
              </p>
              <h2 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                Request a tailored platform walkthrough
              </h2>
              <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
                Every business is onboarded individually by our platform team —
                including optional historical data migration, opening balance
                reconciliation, and branch setup.
              </p>
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-xs leading-relaxed text-slate-600">
                <p className="font-semibold text-slate-900">
                  What happens next?
                </p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-4">
                  <li>
                    Your inquiry is logged directly in our platform onboarding
                    queue.
                  </li>
                  <li>
                    We review your branch count, billing setup, and migration
                    scope with you.
                  </li>
                  <li>
                    Authorized platform administrators provision your isolated
                    workspace and owner invitation.
                  </li>
                </ol>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 lg:col-span-7">
              <PlatformInquiryForm />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-slate-500 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Dumbbell className="h-4 w-4 text-emerald-600" />
            Athletic Ops
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="#capabilities" className="hover:text-slate-900">
              Capabilities
            </a>
            <a href="#demo" className="hover:text-slate-900">
              Book Demo
            </a>
            <Link href="/sites/alpha-athletics" className="hover:text-slate-900">
              Demo Tenant Site
            </Link>
            <a href={portalUrl} className="hover:text-slate-900">
              Tenant Portal
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
