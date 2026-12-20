'use client';

import * as React from 'react';
import {
  ArrowUpRight,
  Check,
  Clock,
  Dumbbell,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Sparkles,
} from 'lucide-react';
import {
  formatMinorMoney,
  resolvePublicMediaUrl,
  type PublicGymSectionData,
  type PublicWebsiteSite,
} from '@/lib/public-api';
import { TenantInquiryForm } from '@/components/tenant-inquiry-form';

interface TenantPublicSiteViewProps {
  site: PublicWebsiteSite;
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function TenantPublicSiteView({ site }: TenantPublicSiteViewProps) {
  const [selectedService, setSelectedService] = React.useState<
    string | undefined
  >(undefined);

  const gymSection = site.productSections.find((s) => s.productKey === 'gym');
  const gymData = gymSection
    ? (gymSection.data as unknown as PublicGymSectionData)
    : null;

  const logoSrc = resolvePublicMediaUrl(site.branding.logoUrl);
  const heroSrc = resolvePublicMediaUrl(site.branding.heroImageUrl);
  const gallerySrcs = site.branding.galleryImageUrls
    .map((url) => resolvePublicMediaUrl(url))
    .filter((u): u is string => Boolean(u));

  const serviceOptions = React.useMemo(() => {
    const items: string[] = [];
    if (gymData) {
      for (const plan of gymData.plans) {
        items.push(`${plan.name} (${plan.durationMonths} mo)`);
      }
      for (const svc of gymData.services) {
        if (!items.includes(svc)) {
          items.push(svc);
        }
      }
    }
    return items;
  }, [gymData]);

  const primaryColor = site.branding.primaryColor || '#0f172a';
  const accentColor = site.branding.accentColor || '#059669';

  const hasContactDetails = Boolean(
    site.contact.phone ||
      site.contact.email ||
      site.contact.whatsappNumber ||
      site.contact.address
  );

  function handleSelectPlanForInquiry(label: string) {
    setSelectedService(label);
    const target = document.getElementById('inquire');
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  return (
    <div className="min-h-screen bg-[#fafaf8] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a href="#top" className="flex min-w-0 items-center gap-3">
            {logoSrc ? (
              <img
                src={logoSrc}
                alt={`${site.branding.displayName} logo`}
                className="h-9 w-9 shrink-0 rounded-xl border border-slate-200 object-cover"
              />
            ) : (
              <span
                style={{ backgroundColor: primaryColor }}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold tracking-wider text-white"
              >
                {getInitials(site.branding.displayName)}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight text-slate-950">
                {site.branding.displayName}
              </p>
              {site.branding.tagline ? (
                <p className="hidden truncate text-[11px] text-slate-500 sm:block">
                  {site.branding.tagline}
                </p>
              ) : null}
            </div>
          </a>

          <nav
            aria-label="Site navigation"
            className="hidden items-center gap-6 text-xs font-medium text-slate-600 md:flex"
          >
            {gymData && gymData.plans.length > 0 ? (
              <a href="#memberships" className="hover:text-slate-950">
                Memberships
              </a>
            ) : null}
            {gymData &&
            (gymData.facilities.length > 0 || gymData.services.length > 0) ? (
              <a href="#facilities" className="hover:text-slate-950">
                Facilities
              </a>
            ) : null}
            {site.branches.length > 0 ? (
              <a href="#locations" className="hover:text-slate-950">
                Locations
              </a>
            ) : null}
            <a href="#inquire" className="hover:text-slate-950">
              Contact
            </a>
          </nav>

          {site.features.showInquiryForm || hasContactDetails ? (
            <a
              href="#inquire"
              style={{ backgroundColor: accentColor }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-95"
            >
              {site.contact.inquiryCtaLabel}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          ) : null}
        </div>
      </header>

      <main id="top">
        <section
          style={{ backgroundColor: primaryColor }}
          className="relative overflow-hidden text-white"
        >
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-12 lg:px-8">
            <div className="space-y-6 lg:col-span-7">
              {site.branches.length > 0 ? (
                <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-white/90">
                  <MapPin className="h-3.5 w-3.5" />
                  {site.branches.length}{' '}
                  {site.branches.length === 1 ? 'Location' : 'Locations'}
                </div>
              ) : null}

              <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl sm:leading-[1.1]">
                {site.branding.displayName}
              </h1>

              {site.branding.tagline ? (
                <p className="text-lg font-medium text-white/85 sm:text-xl">
                  {site.branding.tagline}
                </p>
              ) : null}

              {site.branding.description ? (
                <p className="max-w-2xl text-sm leading-relaxed text-white/75 sm:text-base">
                  {site.branding.description}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {site.features.showInquiryForm ? (
                  <a
                    href="#inquire"
                    style={{ backgroundColor: accentColor }}
                    className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-white shadow-md transition-opacity hover:opacity-95"
                  >
                    {site.contact.inquiryCtaLabel}
                    <ArrowUpRight className="h-4 w-4" />
                  </a>
                ) : null}
                {gymData && gymData.plans.length > 0 ? (
                  <a
                    href="#memberships"
                    className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/15"
                  >
                    Explore Memberships
                  </a>
                ) : null}
                {site.branches.length > 0 ? (
                  <a
                    href="#locations"
                    className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-4 py-3 text-sm font-medium text-white/90 transition-colors hover:bg-white/10"
                  >
                    View Locations
                  </a>
                ) : null}
              </div>
            </div>

            <div className="lg:col-span-5">
              {heroSrc ? (
                <div className="overflow-hidden rounded-2xl border border-white/15 bg-white/5 shadow-2xl">
                  <img
                    src={heroSrc}
                    alt={`${site.branding.displayName} facility`}
                    className="aspect-[4/3] w-full object-cover"
                  />
                </div>
              ) : (
                <div className="rounded-2xl border border-white/15 bg-white/[0.06] p-6 backdrop-blur-sm">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/70">
                    <Dumbbell className="h-4 w-4" />
                    At a Glance
                  </div>
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-white/10 bg-white/[0.06] p-4">
                      <p className="text-2xl font-bold text-white">
                        {site.branches.length || 1}
                      </p>
                      <p className="mt-1 text-xs text-white/70">
                        Active {site.branches.length === 1 ? 'Branch' : 'Branches'}
                      </p>
                    </div>
                    {gymData && gymData.plans.length > 0 ? (
                      <div className="rounded-xl border border-white/10 bg-white/[0.06] p-4">
                        <p className="text-2xl font-bold text-white">
                          {gymData.plans.length}
                        </p>
                        <p className="mt-1 text-xs text-white/70">
                          Membership Plans
                        </p>
                      </div>
                    ) : null}
                  </div>
                  {site.contact.phone || site.contact.address ? (
                    <div className="mt-4 space-y-2 border-t border-white/10 pt-4 text-xs text-white/80">
                      {site.contact.phone ? (
                        <p className="flex items-center gap-2">
                          <Phone className="h-3.5 w-3.5 shrink-0" />
                          {site.contact.phone}
                        </p>
                      ) : null}
                      {site.contact.address ? (
                        <p className="flex items-center gap-2">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          {site.contact.address}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </section>

        {site.highlights.length > 0 ? (
          <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {site.highlights.map((item, idx) => (
                <div
                  key={`${item.title}-${idx}`}
                  className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs"
                >
                  <div
                    style={{ backgroundColor: `${accentColor}15`, color: accentColor }}
                    className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-lg"
                  >
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <h2 className="text-base font-semibold text-slate-950">
                    {item.title}
                  </h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {gallerySrcs.length > 0 ? (
          <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 lg:px-8">
            <div className="grid gap-4 sm:grid-cols-3">
              {gallerySrcs.map((src, idx) => (
                <div
                  key={src}
                  className="overflow-hidden rounded-2xl border border-slate-200 bg-white"
                >
                  <img
                    src={src}
                    alt={`${site.branding.displayName} gallery ${idx + 1}`}
                    className="aspect-[16/10] w-full object-cover"
                  />
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {gymData &&
        (gymData.facilities.length > 0 || gymData.services.length > 0) ? (
          <section
            id="facilities"
            className="border-y border-slate-200/80 bg-white py-16"
          >
            <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
              <div className="max-w-2xl">
                <p
                  style={{ color: accentColor }}
                  className="text-xs font-semibold uppercase tracking-widest"
                >
                  Training Environment
                </p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                  {gymSection?.subtitle || 'Facilities & Training Services'}
                </h2>
              </div>

              <div className="mt-8 grid gap-6 lg:grid-cols-2">
                {gymData.facilities.length > 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                      Facilities & Zones
                    </h3>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {gymData.facilities.map((facility) => (
                        <span
                          key={facility}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-800"
                        >
                          <Check
                            style={{ color: accentColor }}
                            className="h-3.5 w-3.5"
                          />
                          {facility}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {gymData.services.length > 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                      Programs & Services
                    </h3>
                    <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
                      {gymData.services.map((service) => (
                        <li
                          key={service}
                          className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800"
                        >
                          <Dumbbell
                            style={{ color: accentColor }}
                            className="h-4 w-4 shrink-0"
                          />
                          <span>{service}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}

        {gymData && gymData.plans.length > 0 ? (
          <section
            id="memberships"
            className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8"
          >
            <div className="max-w-2xl">
              <p
                style={{ color: accentColor }}
                className="text-xs font-semibold uppercase tracking-widest"
              >
                Membership Plans
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                Choose the plan that fits your routine
              </h2>
            </div>

            <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {gymData.plans.map((plan) => (
                <article
                  key={plan.planId}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs transition-shadow hover:shadow-md"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                        {plan.durationMonths}{' '}
                        {plan.durationMonths === 1 ? 'Month' : 'Months'}
                      </span>
                      {plan.branchName ? (
                        <span className="truncate text-xs text-slate-500">
                          {plan.branchName}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">
                          All branches
                        </span>
                      )}
                    </div>

                    <h3 className="mt-4 text-lg font-semibold text-slate-950">
                      {plan.name}
                    </h3>
                    {plan.description ? (
                      <p className="mt-1.5 text-sm text-slate-600">
                        {plan.description}
                      </p>
                    ) : null}

                    <div className="mt-5 border-y border-slate-100 py-4">
                      {plan.priceVisible && plan.priceMinor !== null ? (
                        <p className="text-2xl font-bold tracking-tight text-slate-950">
                          {formatMinorMoney(plan.priceMinor, plan.currency)}
                        </p>
                      ) : (
                        <p className="text-sm font-semibold text-slate-700">
                          Contact us for membership pricing
                        </p>
                      )}
                    </div>

                    {plan.features.length > 0 ? (
                      <ul className="mt-4 space-y-2 text-sm text-slate-600">
                        {plan.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2">
                            <Check
                              style={{ color: accentColor }}
                              className="mt-0.5 h-4 w-4 shrink-0"
                            />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>

                  {site.features.showInquiryForm ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectPlanForInquiry(
                          `${plan.name} (${plan.durationMonths} mo)`
                        )
                      }
                      style={{ borderColor: accentColor, color: accentColor }}
                      className="mt-6 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border px-4 py-2.5 text-xs font-semibold transition-colors hover:bg-slate-50"
                    >
                      Inquire about {plan.name}
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        ) : null}

        {site.branches.length > 0 ? (
          <section
            id="locations"
            className="border-t border-slate-200/80 bg-white py-16"
          >
            <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
              <div className="max-w-2xl">
                <p
                  style={{ color: accentColor }}
                  className="text-xs font-semibold uppercase tracking-widest"
                >
                  Branches & Hours
                </p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                  Visit a location near you
                </h2>
              </div>

              <div className="mt-8 grid gap-5 md:grid-cols-2">
                {site.branches.map((branch) => (
                  <div
                    key={branch.branchId}
                    className="rounded-2xl border border-slate-200 bg-[#fafaf8] p-6"
                  >
                    <h3 className="text-lg font-semibold text-slate-950">
                      {branch.name}
                    </h3>
                    {branch.publicDescription ? (
                      <p className="mt-1.5 text-sm text-slate-600">
                        {branch.publicDescription}
                      </p>
                    ) : null}

                    <dl className="mt-4 space-y-2.5 text-sm text-slate-700">
                      {branch.location ? (
                        <div className="flex items-start gap-2.5">
                          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          <span>{branch.location}</span>
                        </div>
                      ) : null}
                      {branch.businessHours ? (
                        <div className="flex items-start gap-2.5">
                          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          <span>{branch.businessHours}</span>
                        </div>
                      ) : null}
                      {branch.phone ? (
                        <div className="flex items-start gap-2.5">
                          <Phone className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          <a
                            href={`tel:${branch.phone}`}
                            className="hover:underline"
                          >
                            {branch.phone}
                          </a>
                        </div>
                      ) : null}
                    </dl>

                    {branch.mapUrl ? (
                      <a
                        href={branch.mapUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: accentColor }}
                        className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
                      >
                        Open directions
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {site.features.showInquiryForm || hasContactDetails ? (
          <section
            id="inquire"
            className="border-t border-slate-200/80 bg-[#fafaf8] py-16"
          >
            <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
              <div className="space-y-5 lg:col-span-5">
                <p
                  style={{ color: accentColor }}
                  className="text-xs font-semibold uppercase tracking-widest"
                >
                  Get in Touch
                </p>
                <h2 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                  Start your membership or book a visit
                </h2>
                <p className="text-sm leading-relaxed text-slate-600">
                  Leave your contact details and preferred location. Our team
                  will get back to you with schedule availability and next
                  steps.
                </p>

                {hasContactDetails ? (
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
                    {site.contact.phone ? (
                      <div className="flex items-center gap-3">
                        <Phone className="h-4 w-4 text-slate-400" />
                        <a
                          href={`tel:${site.contact.phone}`}
                          className="font-medium hover:underline"
                        >
                          {site.contact.phone}
                        </a>
                      </div>
                    ) : null}
                    {site.contact.whatsappNumber ? (
                      <div className="flex items-center gap-3">
                        <MessageCircle className="h-4 w-4 text-emerald-600" />
                        <span>WhatsApp: {site.contact.whatsappNumber}</span>
                      </div>
                    ) : null}
                    {site.contact.email ? (
                      <div className="flex items-center gap-3">
                        <Mail className="h-4 w-4 text-slate-400" />
                        <a
                          href={`mailto:${site.contact.email}`}
                          className="font-medium hover:underline"
                        >
                          {site.contact.email}
                        </a>
                      </div>
                    ) : null}
                    {site.contact.address ? (
                      <div className="flex items-start gap-3">
                        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                        <span>{site.contact.address}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {site.features.showInquiryForm ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 lg:col-span-7">
                  <TenantInquiryForm
                    tenantSlug={site.slug}
                    businessName={site.branding.displayName}
                    branches={site.branches}
                    serviceOptions={serviceOptions}
                    selectedService={selectedService}
                    ctaLabel={site.contact.inquiryCtaLabel}
                    accentColor={accentColor}
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </main>

      <footer className="border-t border-slate-200 bg-white py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 text-xs text-slate-500 sm:flex-row sm:px-6 lg:px-8">
          <p className="font-medium text-slate-700">
            {site.branding.displayName}
          </p>
          <p>Official public website</p>
        </div>
      </footer>
    </div>
  );
}
