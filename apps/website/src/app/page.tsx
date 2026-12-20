import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Globe, Sparkles } from 'lucide-react';
import { PlatformInquiryForm } from '@/components/platform-inquiry-form';
import { SaasHeroShowcase } from '@/components/saas-hero-showcase';
import { SaasStoryChapter } from '@/components/saas-story-chapter';
import { SaasWorkflowExplorer } from '@/components/saas-workflow-explorer';
import { fetchPublicTenantSite, resolvePublicMediaUrl } from '@/lib/public-api';

export const dynamic = 'force-dynamic';

export default async function MarketingHomePage() {
  const portalUrl =
    process.env.NEXT_PUBLIC_PORTAL_URL || 'http://localhost:3002';
  const showcaseSite = await fetchPublicTenantSite('alpha-athletics');
  const showcaseHeroUrl = resolvePublicMediaUrl(
    showcaseSite?.branding.heroImageUrl ?? null
  );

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

          <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
            <a
              href={portalUrl}
              className="hidden rounded-full px-4 py-2 text-xs font-semibold text-[#45474c] transition-colors hover:text-[#111214] sm:inline-flex"
            >
              Sign In
            </a>
            <a
              href="#book-demo"
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#111214] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#e84d1c]"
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

                <div className="mt-9">
                  <Link
                    href="/sites/alpha-athletics"
                    className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-sm font-semibold text-[#111214] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-[#e84d1c] hover:text-white"
                  >
                    <Globe className="h-4 w-4" />
                    Explore Live Demo Club Website
                    <ArrowUpRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>

              <div className="lg:col-span-7">
                <Link
                  href="/sites/alpha-athletics"
                  className="group relative block overflow-hidden rounded-[28px] bg-[#1a1d21] shadow-2xl"
                >
                  <div className="aspect-[16/10] w-full overflow-hidden">
                    {showcaseHeroUrl ? (
                      <img
                        src={showcaseHeroUrl}
                        alt="Live preview of Alpha Athletics club website"
                        className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#16332b] text-white/70">
                        Alpha Athletics Storefront Preview
                      </div>
                    )}
                  </div>
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-4 p-6 sm:p-8">
                    <div>
                      <p className="font-[family-name:var(--font-mono)] text-[11px] uppercase tracking-widest text-emerald-300">
                        Live Sample Club · /sites/alpha-athletics
                      </p>
                      <p className="mt-1 font-[family-name:var(--font-display-gym)] text-3xl font-extrabold uppercase tracking-wide text-white sm:text-4xl">
                        {showcaseSite?.branding.displayName ??
                          'Alpha Athletics'}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#111214] transition-colors group-hover:bg-[#e84d1c] group-hover:text-white">
                      Open Live Site
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </Link>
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
            <Link
              href="/sites/alpha-athletics"
              className="hover:text-[#111214]"
            >
              Demo Club Site
            </Link>
            <a href={portalUrl} className="hover:text-[#111214]">
              Member &amp; Staff Portal
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
