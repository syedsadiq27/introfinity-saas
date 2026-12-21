import Link from 'next/link';
import {
  ArrowRight,
  Check,
  Clock,
  Globe,
  MapPin,
  MessageCircle,
  Sparkles,
} from 'lucide-react';
import { PlatformInquiryForm } from '@/components/platform-inquiry-form';
import { SaasHeroShowcase } from '@/components/saas-hero-showcase';
import { SaasStoryChapter } from '@/components/saas-story-chapter';
import { SaasWorkflowExplorer } from '@/components/saas-workflow-explorer';
import { getWebsiteDomainTopology } from '@/lib/config';

export default function MarketingHomePage() {
  const portalUrl = getWebsiteDomainTopology().portalOrigin;

  return (
    <div className="min-h-screen bg-[#f7f5f0] text-[#111214]">
      <header className="sticky top-0 z-40 border-b border-[#111214]/10 bg-[#f7f5f0]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#111214] font-[family-name:var(--font-display-saas)] text-base font-bold text-[#e84d1c]">
              K
            </span>
            <div className="leading-none">
              <span className="block font-[family-name:var(--font-display-saas)] text-base font-bold tracking-tight text-[#111214]">
                Kinetiq
              </span>
              <span className="hidden text-[11px] font-medium text-[#5c5f66] sm:block">
                Gym &amp; Club Software
              </span>
            </div>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 whitespace-nowrap text-sm font-medium text-[#45474c] lg:flex"
          >
            <a
              href="#why-kinetiq"
              className="transition-colors hover:text-[#111214]"
            >
              Why Kinetiq
            </a>
            <a
              href="#workflows"
              className="transition-colors hover:text-[#111214]"
            >
              Interactive Tour
            </a>
            <a
              href="#club-websites"
              className="transition-colors hover:text-[#111214]"
            >
              Club Websites
            </a>
            <a
              href="#book-demo"
              className="transition-colors hover:text-[#111214]"
            >
              Book a Demo
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
            <a
              href={portalUrl}
              className="inline-flex rounded-full px-3 py-2 text-xs font-semibold text-[#45474c] transition-colors hover:text-[#111214] sm:px-4"
            >
              Sign In
            </a>
            <a
              href="#book-demo"
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#111214] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#e84d1c] sm:px-5"
            >
              Book Demo
              <ArrowRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main>
        <SaasHeroShowcase />

        <SaasStoryChapter />

        <SaasWorkflowExplorer />

        <section
          id="club-websites"
          className="bg-[#111214] py-20 text-white sm:py-28 lg:py-32"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-center gap-12 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#e84d1c]">
                  <Sparkles className="h-3.5 w-3.5" />
                  Included With Every Club
                </p>
                <h2 className="mt-4 font-[family-name:var(--font-display-saas)] text-3xl font-bold leading-tight tracking-[-0.03em] text-white sm:text-5xl">
                  A club website that feels like your gym—not a generic form.
                </h2>
                <p className="mt-5 text-sm leading-relaxed text-white/70 sm:text-base">
                  Showcase your training floors, recovery rooms, branch hours,
                  and membership plans on a fast, mobile-first site styled with
                  your own colors and photography. Every tour request lands
                  straight on your front desk.
                </p>

                <ul className="mt-7 space-y-3 text-sm text-white/80">
                  <li className="flex items-start gap-3">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#e84d1c]" />
                    Choose whether to display prices publicly or invite custom
                    quotes
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#e84d1c]" />
                    Highlight each branch&apos;s hours, phone, map directions,
                    and WhatsApp link
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#e84d1c]" />
                    Preview drafts privately and publish or unpublish anytime
                  </li>
                </ul>

                <div className="mt-9 flex flex-wrap items-center gap-3">
                  <a
                    href="#book-demo"
                    className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-sm font-semibold text-[#111214] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-[#e84d1c] hover:text-white"
                  >
                    <Globe className="h-4 w-4" />
                    Launch Your Club Website
                    <ArrowRight className="h-4 w-4" />
                  </a>
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="overflow-hidden rounded-[28px] border border-white/10 bg-[#181b20] shadow-2xl">
                  <div className="flex items-center justify-between border-b border-white/10 bg-[#121519] px-5 py-3.5">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
                      <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
                      <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
                    </div>
                    <span className="rounded-full bg-white/5 px-3 py-1 font-[family-name:var(--font-mono)] text-[11px] text-white/65">
                      yourclub.com · Custom Domain Ready
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Published
                    </span>
                  </div>

                  <div className="relative overflow-hidden bg-[radial-gradient(circle_at_82%_18%,rgba(16,185,129,0.28),transparent_48%),linear-gradient(135deg,#0f172a_0%,#090b0f_100%)] p-6 sm:p-8">
                    <p className="font-[family-name:var(--font-mono)] text-[11px] uppercase tracking-[0.2em] text-emerald-300">
                      Sample Branded Club Storefront
                    </p>
                    <p className="mt-3 font-[family-name:var(--font-display-gym)] text-4xl font-extrabold uppercase leading-[0.9] tracking-tight text-white sm:text-5xl">
                      Northstar Athletic Club
                    </p>
                    <p className="mt-3 max-w-lg text-sm text-white/75">
                      Strength floors, coached conditioning, and recovery suites
                      across Downtown and Harbor branches.
                    </p>

                    <div className="mt-6 flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white">
                        Book Free Gym Tour
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white">
                        <MessageCircle className="h-3.5 w-3.5" />
                        WhatsApp Front Desk
                      </span>
                    </div>

                    <div className="mt-7 grid gap-3 sm:grid-cols-3">
                      <div className="rounded-2xl border border-white/10 bg-black/30 p-3.5">
                        <p className="font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-emerald-300">
                          3 Months
                        </p>
                        <p className="mt-1 font-[family-name:var(--font-display-gym)] text-xl font-bold uppercase text-white">
                          Quarterly Gold
                        </p>
                        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-white/70">
                          <Check className="h-3 w-3 text-emerald-400" />
                          24/7 floor &amp; classes
                        </p>
                      </div>
                      <div className="rounded-2xl border border-white/10 bg-black/30 p-3.5">
                        <p className="font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-white/55">
                          Locations
                        </p>
                        <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-white">
                          <MapPin className="h-3.5 w-3.5 text-emerald-400" />2
                          Active Branches
                        </p>
                        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-white/70">
                          <Clock className="h-3 w-3 text-white/55" />
                          Live hours &amp; map links
                        </p>
                      </div>
                      <div className="rounded-2xl border border-white/10 bg-black/30 p-3.5">
                        <p className="font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-white/55">
                          Media Controls
                        </p>
                        <p className="mt-1 text-xs font-semibold text-white">
                          Logo, Hero &amp; Gallery
                        </p>
                        <p className="mt-2 text-[11px] text-white/70">
                          Upload, reorder &amp; preview in portal
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          id="book-demo"
          className="bg-[#f7f5f0] py-20 sm:py-28 lg:py-32"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-start gap-12 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#e84d1c]">
                  Guided Onboarding
                </p>
                <h2 className="mt-3 font-[family-name:var(--font-display-saas)] text-3xl font-bold leading-tight tracking-[-0.03em] text-[#111214] sm:text-5xl">
                  Ready for a calmer front desk? Let&apos;s walk through it
                  together.
                </h2>
                <p className="mt-5 text-sm leading-relaxed text-[#45474c] sm:text-base">
                  Every club is set up personally by our team—including
                  importing your existing members, plans, and balances cleanly
                  so you never start from scratch.
                </p>

                <ol className="mt-8 space-y-4 border-t border-[#111214]/12 pt-6 text-sm text-[#45474c]">
                  <li className="flex items-start gap-3">
                    <span className="font-[family-name:var(--font-mono)] text-xs font-semibold text-[#e84d1c]">
                      01
                    </span>
                    <span>
                      Share your branch count and what you want to simplify.
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="font-[family-name:var(--font-mono)] text-xs font-semibold text-[#e84d1c]">
                      02
                    </span>
                    <span>
                      We run a live 20-minute walkthrough tailored to your club
                      workflow.
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="font-[family-name:var(--font-mono)] text-xs font-semibold text-[#e84d1c]">
                      03
                    </span>
                    <span>
                      Our team helps migrate your member list and launch your
                      club website.
                    </span>
                  </li>
                </ol>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-[28px] border border-[#111214]/10 bg-white p-6 shadow-[0_24px_70px_-36px_rgba(17,18,20,0.2)] sm:p-9">
                  <PlatformInquiryForm />
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#111214]/10 bg-[#f7f5f0] py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 text-xs text-[#5c5f66] sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#111214] font-[family-name:var(--font-display-saas)] text-xs font-bold text-[#e84d1c]">
              K
            </span>
            <span className="font-semibold text-[#111214]">Kinetiq</span>
            <span>· Gym Management, Billing &amp; Club Websites</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href="#why-kinetiq" className="hover:text-[#111214]">
              Why Kinetiq
            </a>
            <a href="#workflows" className="hover:text-[#111214]">
              Interactive Tour
            </a>
            <a href="#club-websites" className="hover:text-[#111214]">
              Club Websites
            </a>
            <a href={portalUrl} className="hover:text-[#111214]">
              Member &amp; Staff Portal
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
