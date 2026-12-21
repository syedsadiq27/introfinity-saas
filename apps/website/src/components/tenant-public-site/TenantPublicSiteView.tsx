'use client';

import * as React from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import {
  ArrowUpRight,
  Clock,
  Expand,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  Phone,
  X,
} from 'lucide-react';
import { GymPublicSections } from '@/components/gym-public-sections';
import { TenantInquiryForm } from '@/components/tenant-inquiry-form';
import { getTenantPortalEntryUrl } from '@/lib/config';
import {
  resolvePublicMediaUrl,
  type PublicGymSectionData,
  type PublicWebsiteSite,
} from '@/lib/public-api';

interface TenantPublicSiteViewProps {
  site: PublicWebsiteSite;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'GC';
  }
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function sanitizeWhatsappDigits(phone: string | null): string | null {
  if (!phone) {
    return null;
  }
  const digits = phone.replace(/[^\d]/g, '');
  return digits.length >= 7 ? digits : null;
}

function getContrastInk(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) {
    return '#ffffff';
  }
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const linear = [r, g, b].map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  );
  const luminance =
    0.2126 * (linear[0] ?? 0) +
    0.7152 * (linear[1] ?? 0) +
    0.0722 * (linear[2] ?? 0);
  return luminance > 0.45 ? '#111214' : '#ffffff';
}

export function TenantPublicSiteView({ site }: TenantPublicSiteViewProps) {
  const prefersReducedMotion = useReducedMotion();
  const heroRef = React.useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const heroImageY = useTransform(scrollYProgress, [0, 1], ['0%', '18%']);
  const heroImageScale = useTransform(scrollYProgress, [0, 1], [1.02, 1.12]);

  const [selectedInterest, setSelectedInterest] = React.useState<string>('');
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [activeBranchId, setActiveBranchId] = React.useState<string>(
    site.branches[0]?.branchId ?? ''
  );
  const [lightboxUrl, setLightboxUrl] = React.useState<string | null>(null);
  const [logoFailed, setLogoFailed] = React.useState(false);
  const [heroFailed, setHeroFailed] = React.useState(false);
  const [failedGalleryUrls, setFailedGalleryUrls] = React.useState<
    Record<string, boolean>
  >({});

  const logoUrl = logoFailed
    ? null
    : resolvePublicMediaUrl(site.branding.logoUrl);
  const heroUrl = heroFailed
    ? null
    : resolvePublicMediaUrl(site.branding.heroImageUrl);
  const galleryUrls = site.branding.galleryImageUrls
    .map((u) => resolvePublicMediaUrl(u))
    .filter((u): u is string => Boolean(u) && !failedGalleryUrls[u ?? '']);

  const gymSection = site.productSections.find(
    (section) => section.productKey === 'gym'
  );
  const gymData = (gymSection?.data ?? null) as PublicGymSectionData | null;

  const serviceOptions = React.useMemo(() => {
    const list: string[] = [];
    if (gymData?.plans) {
      for (const plan of gymData.plans) {
        list.push(`${plan.name} (${plan.durationMonths} mo)`);
      }
    }
    if (gymData?.services) {
      for (const svc of gymData.services) {
        if (!list.includes(svc)) {
          list.push(svc);
        }
      }
    }
    return list;
  }, [gymData]);

  const whatsappDigits = sanitizeWhatsappDigits(site.contact.whatsappNumber);
  const whatsappUrl = whatsappDigits
    ? `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
        `Hi ${site.branding.displayName}, I'd like to learn more and schedule a visit.`
      )}`
    : null;
  const portalEntryUrl = getTenantPortalEntryUrl(site.slug);

  const primaryColor = site.branding.primaryColor || '#0f172a';
  const accentColor = site.branding.accentColor || '#059669';
  const accentInk = getContrastInk(accentColor);
  const primaryInk = getContrastInk(primaryColor);

  const activeBranch =
    site.branches.find((b) => b.branchId === activeBranchId) ??
    site.branches[0] ??
    null;

  function jumpToInquiry(serviceLabel: string) {
    setSelectedInterest(serviceLabel);
    const el = document.getElementById('contact');
    if (el) {
      el.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    }
  }

  const navLinks = [
    ...(galleryUrls.length > 0 ? [{ href: '#spaces', label: 'Spaces' }] : []),
    ...(gymData?.facilities.length || gymData?.services.length
      ? [{ href: '#training', label: 'Training' }]
      : []),
    ...(gymData?.showPlans && (gymData.plans?.length ?? 0) > 0
      ? [{ href: '#memberships', label: 'Memberships' }]
      : []),
    ...(site.branches.length > 0
      ? [{ href: '#locations', label: 'Locations' }]
      : []),
    ...(site.features.showInquiryForm
      ? [{ href: '#contact', label: 'Contact' }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-[#f6f4ef] pb-20 text-[#111214] md:pb-0">
      <header className="fixed inset-x-0 top-0 z-40 border-b border-white/10 bg-[#0d0f12]/80 text-white backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a href="#top" className="flex min-w-0 items-center gap-3">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={`${site.branding.displayName} logo`}
                onError={() => setLogoFailed(true)}
                className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-white/20"
              />
            ) : (
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg font-[family-name:var(--font-display-gym)] text-base font-extrabold tracking-wider"
                style={{ backgroundColor: accentColor, color: accentInk }}
              >
                {getInitials(site.branding.displayName)}
              </span>
            )}
            <span className="truncate font-[family-name:var(--font-display-gym)] text-xl font-extrabold uppercase tracking-wider text-white">
              {site.branding.displayName}
            </span>
          </a>

          <nav
            aria-label="Site navigation"
            className="hidden items-center gap-6 whitespace-nowrap text-xs font-semibold uppercase tracking-[0.14em] text-white/75 lg:flex"
          >
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="transition-colors hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <a
              href={portalEntryUrl}
              className="hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/20 px-4 text-xs font-semibold text-white/90 transition-colors hover:border-white/50 hover:text-white sm:inline-flex"
            >
              Portal
            </a>

            {whatsappUrl ? (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden h-9 items-center gap-1.5 rounded-full border border-white/20 px-4 text-xs font-semibold text-white transition-colors hover:border-white/50 sm:inline-flex"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp
              </a>
            ) : null}

            {site.features.showInquiryForm ? (
              <a
                href="#contact"
                className="hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs font-bold uppercase tracking-wider transition-opacity hover:opacity-90 sm:inline-flex"
                style={{ backgroundColor: accentColor, color: accentInk }}
              >
                {site.contact.inquiryCtaLabel}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            ) : null}

            <button
              type="button"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-white lg:hidden"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {mobileMenuOpen ? (
            <motion.nav
              initial={prefersReducedMotion ? false : { opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              aria-label="Mobile navigation"
              className="border-t border-white/10 bg-[#0d0f12] px-4 py-4 lg:hidden"
            >
              <div className="flex flex-col gap-3">
                {navLinks.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className="py-1.5 font-[family-name:var(--font-display-gym)] text-xl font-bold uppercase tracking-wider text-white/90"
                  >
                    {item.label}
                  </a>
                ))}
                <a
                  href={portalEntryUrl}
                  onClick={() => setMobileMenuOpen(false)}
                  className="py-1.5 font-[family-name:var(--font-display-gym)] text-xl font-bold uppercase tracking-wider text-white/75"
                >
                  Member &amp; Staff Portal
                </a>
              </div>
            </motion.nav>
          ) : null}
        </AnimatePresence>
      </header>

      <main id="top">
        <section
          ref={heroRef}
          className="relative flex min-h-[86svh] items-end overflow-hidden pt-24 pb-14 text-white sm:pb-20"
          style={{ backgroundColor: primaryColor }}
        >
          {heroUrl ? (
            <motion.div
              style={
                prefersReducedMotion
                  ? undefined
                  : { y: heroImageY, scale: heroImageScale }
              }
              className="pointer-events-none absolute inset-0"
            >
              <img
                src={heroUrl}
                alt={`${site.branding.displayName} featured banner`}
                onError={() => setHeroFailed(true)}
                className="h-full w-full object-cover"
              />
            </motion.div>
          ) : (
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background: `radial-gradient(circle at 78% 22%, ${accentColor}44, transparent 52%), linear-gradient(135deg, ${primaryColor} 0%, #090b0f 100%)`,
              }}
            />
          )}

          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090b0f] via-[#090b0f]/55 to-[#090b0f]/35" />

          <div className="relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-4xl">
              {site.branches.length > 0 ? (
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45 }}
                  className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-white/85"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: accentColor }}
                  />
                  {site.branches.map((b) => b.name).join(' · ')}
                </motion.div>
              ) : null}

              <h1 className="mt-4 overflow-hidden font-[family-name:var(--font-display-gym)] text-[clamp(3.3rem,9vw,7.4rem)] font-extrabold uppercase leading-[0.88] tracking-[-0.02em] text-white">
                <motion.span
                  className="block"
                  initial={
                    prefersReducedMotion ? false : { y: '105%', opacity: 0 }
                  }
                  animate={{ y: '0%', opacity: 1 }}
                  transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
                >
                  {site.branding.displayName}
                </motion.span>
              </h1>

              {site.branding.tagline ? (
                <motion.p
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.55,
                    delay: 0.16,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="mt-5 max-w-2xl text-lg font-medium leading-snug text-white/90 sm:text-2xl"
                >
                  {site.branding.tagline}
                </motion.p>
              ) : null}

              {site.branding.description ? (
                <motion.p
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.55,
                    delay: 0.24,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="mt-4 max-w-xl text-sm leading-relaxed text-white/75 sm:text-base"
                >
                  {site.branding.description}
                </motion.p>
              ) : null}

              <motion.div
                initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.55,
                  delay: 0.32,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="mt-9 flex flex-wrap items-center gap-3.5"
              >
                {site.features.showInquiryForm ? (
                  <a
                    href="#contact"
                    className="inline-flex h-13 items-center gap-2 rounded-full px-7 text-sm font-bold uppercase tracking-wider transition-transform duration-200 hover:-translate-y-0.5"
                    style={{ backgroundColor: accentColor, color: accentInk }}
                  >
                    {site.contact.inquiryCtaLabel}
                    <ArrowUpRight className="h-4 w-4" />
                  </a>
                ) : null}

                {whatsappUrl ? (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-13 items-center gap-2 rounded-full border border-white/25 bg-white/10 px-6 text-sm font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/20"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Chat on WhatsApp
                  </a>
                ) : null}

                {gymData?.showPlans && (gymData.plans?.length ?? 0) > 0 ? (
                  <a
                    href="#memberships"
                    className="inline-flex h-13 items-center gap-2 rounded-full px-5 text-sm font-semibold text-white/85 underline underline-offset-4 transition-colors hover:text-white"
                  >
                    View Memberships
                  </a>
                ) : null}
              </motion.div>
            </div>
          </div>
        </section>

        {site.highlights.length > 0 ? (
          <section className="border-b border-[#111214]/10 bg-[#f6f4ef] py-16 sm:py-24">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="grid gap-10 md:grid-cols-3">
                {site.highlights.map((item, idx) => (
                  <motion.div
                    key={`${item.title}-${idx}`}
                    initial={
                      prefersReducedMotion ? false : { opacity: 0, y: 20 }
                    }
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.3 }}
                    transition={{
                      duration: 0.45,
                      delay: idx * 0.08,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className="border-t-2 border-[#111214]/15 pt-6"
                  >
                    <span
                      className="font-[family-name:var(--font-mono)] text-xs font-bold tracking-widest"
                      style={{ color: accentColor }}
                    >
                      0{idx + 1}
                    </span>
                    <h2 className="mt-3 font-[family-name:var(--font-display-gym)] text-2xl font-extrabold uppercase tracking-tight text-[#111214] sm:text-3xl">
                      {item.title}
                    </h2>
                    <p className="mt-2.5 text-sm leading-relaxed text-[#45474c]">
                      {item.description}
                    </p>
                  </motion.div>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {galleryUrls.length > 0 ? (
          <section
            id="spaces"
            className="bg-[#0d0f12] py-20 text-white sm:py-28"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="flex flex-wrap items-end justify-between gap-6">
                <div>
                  <p
                    className="text-xs font-bold uppercase tracking-[0.2em]"
                    style={{ color: accentColor }}
                  >
                    Inside Our Space
                  </p>
                  <h2 className="mt-3 font-[family-name:var(--font-display-gym)] text-4xl font-extrabold uppercase leading-[0.94] text-white sm:text-6xl">
                    Designed to make you want to show up.
                  </h2>
                </div>
                <p className="max-w-sm text-sm text-white/60">
                  Select any photo to inspect our spaces and environment up
                  close.
                </p>
              </div>

              <div className="mt-12 grid gap-5 md:grid-cols-12">
                {galleryUrls.map((url, idx) => {
                  const spanClass =
                    galleryUrls.length === 1
                      ? 'md:col-span-12 aspect-[16/9]'
                      : galleryUrls.length === 2
                        ? 'md:col-span-6 aspect-[16/11]'
                        : idx === 0
                          ? 'md:col-span-7 aspect-[16/11]'
                          : idx === 1
                            ? 'md:col-span-5 aspect-[16/11]'
                            : 'md:col-span-12 aspect-[21/9]';

                  return (
                    <motion.button
                      key={`${url}-${idx}`}
                      type="button"
                      onClick={() => setLightboxUrl(url)}
                      initial={
                        prefersReducedMotion ? false : { opacity: 0, y: 20 }
                      }
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, amount: 0.25 }}
                      transition={{ duration: 0.5, delay: idx * 0.08 }}
                      className={`group relative overflow-hidden rounded-[22px] bg-white/5 text-left ${spanClass}`}
                    >
                      <img
                        src={url}
                        alt={`${site.branding.displayName} space ${idx + 1}`}
                        loading="lazy"
                        onError={() =>
                          setFailedGalleryUrls((prev) => ({
                            ...prev,
                            [url]: true,
                          }))
                        }
                        className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-70 transition-opacity group-hover:opacity-90" />
                      <span className="absolute right-4 bottom-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-transform group-hover:scale-105">
                        <Expand className="h-4 w-4" />
                      </span>
                    </motion.button>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {gymData ? (
          <GymPublicSections
            gymData={gymData}
            subtitle={gymSection?.subtitle ?? null}
            accentColor={accentColor}
            accentInk={accentInk}
            primaryColor={primaryColor}
            showPricing={site.features.showPricing}
            onSelectInterest={jumpToInquiry}
          />
        ) : null}

        {site.branches.length > 0 ? (
          <section
            id="locations"
            className="border-b border-[#111214]/10 bg-[#f6f4ef] py-20 sm:py-28"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="grid gap-12 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <p
                    className="text-xs font-bold uppercase tracking-[0.2em]"
                    style={{ color: accentColor }}
                  >
                    Locations &amp; Hours
                  </p>
                  <h2 className="mt-3 font-[family-name:var(--font-display-gym)] text-4xl font-extrabold uppercase leading-[0.94] text-[#111214] sm:text-6xl">
                    Visit a location near you.
                  </h2>

                  {site.branches.length > 1 ? (
                    <div className="mt-8 flex flex-wrap gap-2">
                      {site.branches.map((branch) => {
                        const selected =
                          activeBranch?.branchId === branch.branchId;
                        return (
                          <button
                            key={branch.branchId}
                            type="button"
                            onClick={() => setActiveBranchId(branch.branchId)}
                            className={`rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-wider transition-colors ${
                              selected
                                ? ''
                                : 'border border-[#111214]/15 bg-white text-[#111214] hover:border-[#111214]'
                            }`}
                            style={
                              selected
                                ? {
                                    backgroundColor: primaryColor,
                                    color: primaryInk,
                                  }
                                : undefined
                            }
                          >
                            {branch.name}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>

                <div className="lg:col-span-7">
                  {activeBranch ? (
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={activeBranch.branchId}
                        initial={
                          prefersReducedMotion ? false : { opacity: 0, y: 12 }
                        }
                        animate={{ opacity: 1, y: 0 }}
                        exit={
                          prefersReducedMotion
                            ? undefined
                            : { opacity: 0, y: -12 }
                        }
                        transition={{ duration: 0.25 }}
                        className="rounded-[26px] bg-white p-7 shadow-[0_24px_70px_-36px_rgba(17,18,20,0.2)] sm:p-9"
                      >
                        <h3 className="font-[family-name:var(--font-display-gym)] text-3xl font-extrabold uppercase tracking-tight text-[#111214] sm:text-4xl">
                          {activeBranch.name}
                        </h3>
                        {activeBranch.publicDescription ? (
                          <p className="mt-3 text-sm leading-relaxed text-[#45474c] sm:text-base">
                            {activeBranch.publicDescription}
                          </p>
                        ) : null}

                        <dl className="mt-7 divide-y divide-[#111214]/10 text-sm">
                          {activeBranch.location ? (
                            <div className="flex items-start gap-3 py-4">
                              <MapPin
                                className="mt-0.5 h-4 w-4 shrink-0"
                                style={{ color: accentColor }}
                              />
                              <div>
                                <dt className="text-[11px] font-semibold uppercase tracking-wider text-[#5c5f66]">
                                  Address
                                </dt>
                                <dd className="mt-0.5 font-medium text-[#111214]">
                                  {activeBranch.location}
                                </dd>
                              </div>
                            </div>
                          ) : null}

                          {activeBranch.businessHours ? (
                            <div className="flex items-start gap-3 py-4">
                              <Clock
                                className="mt-0.5 h-4 w-4 shrink-0"
                                style={{ color: accentColor }}
                              />
                              <div>
                                <dt className="text-[11px] font-semibold uppercase tracking-wider text-[#5c5f66]">
                                  Opening Hours
                                </dt>
                                <dd className="mt-0.5 font-medium text-[#111214]">
                                  {activeBranch.businessHours}
                                </dd>
                              </div>
                            </div>
                          ) : null}

                          {activeBranch.phone ? (
                            <div className="flex items-start gap-3 py-4">
                              <Phone
                                className="mt-0.5 h-4 w-4 shrink-0"
                                style={{ color: accentColor }}
                              />
                              <div>
                                <dt className="text-[11px] font-semibold uppercase tracking-wider text-[#5c5f66]">
                                  Front Desk
                                </dt>
                                <dd className="mt-0.5 font-medium text-[#111214]">
                                  <a
                                    href={`tel:${activeBranch.phone}`}
                                    className="hover:underline"
                                  >
                                    {activeBranch.phone}
                                  </a>
                                </dd>
                              </div>
                            </div>
                          ) : null}
                        </dl>

                        <div className="mt-6 flex flex-wrap items-center gap-3">
                          {activeBranch.mapUrl ? (
                            <a
                              href={activeBranch.mapUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-11 items-center gap-2 rounded-full border border-[#111214]/20 px-5 text-xs font-bold uppercase tracking-wider text-[#111214] transition-colors hover:border-[#111214]"
                            >
                              Get Directions
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </a>
                          ) : null}
                          {site.features.showInquiryForm ? (
                            <a
                              href="#contact"
                              className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-xs font-bold uppercase tracking-wider"
                              style={{
                                backgroundColor: accentColor,
                                color: accentInk,
                              }}
                            >
                              Book Visit at {activeBranch.name}
                            </a>
                          ) : null}
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  ) : null}
                </div>
              </div>
            </div>
          </section>
        ) : null}

        {site.features.showInquiryForm ? (
          <section id="contact" className="bg-[#f6f4ef] py-20 sm:py-28">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="grid items-start gap-12 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <p
                    className="text-xs font-bold uppercase tracking-[0.2em]"
                    style={{ color: accentColor }}
                  >
                    Start Today
                  </p>
                  <h2 className="mt-3 font-[family-name:var(--font-display-gym)] text-4xl font-extrabold uppercase leading-[0.94] text-[#111214] sm:text-6xl">
                    Book a visit or get in touch.
                  </h2>
                  <p className="mt-4 text-sm leading-relaxed text-[#45474c] sm:text-base">
                    Leave your details and preferred location. Our team will
                    confirm your visit window and answer any questions.
                  </p>

                  <div className="mt-8 space-y-3 text-sm text-[#2d3035]">
                    {site.contact.phone ? (
                      <a
                        href={`tel:${site.contact.phone}`}
                        className="flex items-center gap-3 font-medium hover:underline"
                      >
                        <Phone
                          className="h-4 w-4 shrink-0"
                          style={{ color: accentColor }}
                        />
                        {site.contact.phone}
                      </a>
                    ) : null}
                    {site.contact.email ? (
                      <a
                        href={`mailto:${site.contact.email}`}
                        className="flex items-center gap-3 font-medium hover:underline"
                      >
                        <Mail
                          className="h-4 w-4 shrink-0"
                          style={{ color: accentColor }}
                        />
                        {site.contact.email}
                      </a>
                    ) : null}
                    {site.contact.address ? (
                      <div className="flex items-start gap-3">
                        <MapPin
                          className="mt-0.5 h-4 w-4 shrink-0"
                          style={{ color: accentColor }}
                        />
                        <span>{site.contact.address}</span>
                      </div>
                    ) : null}
                  </div>

                  {whatsappUrl ? (
                    <div className="mt-7">
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-12 items-center gap-2 rounded-full bg-[#111214] px-6 text-xs font-bold uppercase tracking-wider text-white transition-opacity hover:opacity-90"
                      >
                        <MessageCircle className="h-4 w-4" />
                        Message Us on WhatsApp
                      </a>
                    </div>
                  ) : null}
                </div>

                <div className="lg:col-span-7">
                  <div className="rounded-[28px] border border-[#111214]/10 bg-white p-6 shadow-[0_24px_70px_-36px_rgba(17,18,20,0.2)] sm:p-9">
                    <TenantInquiryForm
                      tenantSlug={site.slug}
                      businessName={site.branding.displayName}
                      ctaLabel={site.contact.inquiryCtaLabel}
                      accentColor={accentColor}
                      branches={site.branches}
                      serviceOptions={serviceOptions}
                      selectedService={selectedInterest}
                    />
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </main>

      <footer
        className="border-t border-white/10 py-10 text-white/75"
        style={{ backgroundColor: primaryColor }}
      >
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 text-xs sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <span className="font-[family-name:var(--font-display-gym)] text-lg font-extrabold uppercase tracking-wider text-white">
              {site.branding.displayName}
            </span>
            <span className="text-white/50">· Official Website</span>
          </div>
          {site.contact.address ? (
            <span className="text-white/60">{site.contact.address}</span>
          ) : null}
        </div>
      </footer>

      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-white/10 bg-[#0d0f12]/95 px-4 py-3 backdrop-blur-md md:hidden">
        {site.features.showInquiryForm ? (
          <a
            href="#contact"
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full text-xs font-bold uppercase tracking-wider"
            style={{ backgroundColor: accentColor, color: accentInk }}
          >
            {site.contact.inquiryCtaLabel}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        ) : null}
        {whatsappUrl ? (
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Chat on WhatsApp"
            className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-white/20 px-4 text-xs font-semibold text-white"
          >
            <MessageCircle className="h-4 w-4" />
            WhatsApp
          </a>
        ) : site.contact.phone ? (
          <a
            href={`tel:${site.contact.phone}`}
            aria-label="Call front desk"
            className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-white/20 px-4 text-xs font-semibold text-white"
          >
            <Phone className="h-4 w-4" />
            Call
          </a>
        ) : null}
      </div>

      <AnimatePresence>
        {lightboxUrl ? (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label="Enlarged space photograph"
            onClick={() => setLightboxUrl(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          >
            <button
              type="button"
              aria-label="Close photograph"
              onClick={() => setLightboxUrl(null)}
              className="absolute top-5 right-5 flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <X className="h-5 w-5" />
            </button>
            <motion.img
              initial={prefersReducedMotion ? false : { scale: 0.96 }}
              animate={{ scale: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.96 }}
              src={lightboxUrl}
              alt={`${site.branding.displayName} enlarged view`}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[86vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
