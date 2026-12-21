'use client';

import * as React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Check, Dumbbell, Sparkles } from 'lucide-react';
import {
  formatMinorMoney,
  type PublicGymPlan,
  type PublicGymSectionData,
} from '@/lib/public-api';

interface GymPublicSectionsProps {
  gymData: PublicGymSectionData;
  subtitle: string | null;
  accentColor: string;
  accentInk?: string;
  primaryColor: string;
  showPricing: boolean;
  onSelectInterest: (serviceLabel: string) => void;
}

export function GymPublicSections({
  gymData,
  subtitle,
  accentColor,
  accentInk = '#ffffff',
  primaryColor,
  showPricing,
  onSelectInterest,
}: GymPublicSectionsProps) {
  const prefersReducedMotion = useReducedMotion();

  const ribbonItems = React.useMemo(() => {
    const items = [...gymData.facilities, ...gymData.services];
    return items.length > 0 ? items : [];
  }, [gymData.facilities, gymData.services]);

  const plans = gymData.plans ?? [];
  const planBranchNames = React.useMemo(() => {
    const names = new Set<string>();
    for (const plan of plans) {
      if (plan.branchName) {
        names.add(plan.branchName);
      }
    }
    return Array.from(names);
  }, [plans]);
  const [selectedBranchFilter, setSelectedBranchFilter] =
    React.useState<string>('all');
  const visiblePlans = React.useMemo(() => {
    if (selectedBranchFilter === 'all') {
      return plans;
    }
    return plans.filter(
      (p) => !p.branchName || p.branchName === selectedBranchFilter
    );
  }, [plans, selectedBranchFilter]);

  const featuredPlanId = React.useMemo(() => {
    if (visiblePlans.length < 2) {
      return visiblePlans[0]?.planId ?? null;
    }
    const sorted = [...visiblePlans].sort(
      (a, b) => b.durationMonths - a.durationMonths
    );
    return sorted[0]?.planId ?? null;
  }, [visiblePlans]);

  return (
    <>
      {ribbonItems.length > 0 ? (
        <div
          aria-label="Club facilities and programs"
          className="overflow-hidden border-y border-white/10 py-4 text-white"
          style={{ backgroundColor: primaryColor }}
        >
          <div className="animate-kinetic-marquee flex items-center gap-10">
            {[...ribbonItems, ...ribbonItems].map((item, idx) => (
              <span
                key={`${item}-${idx}`}
                className="inline-flex items-center gap-4 whitespace-nowrap font-[family-name:var(--font-display-gym)] text-lg font-bold uppercase tracking-[0.14em] text-white/90 sm:text-xl"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: accentColor }}
                />
                {item}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {gymData.facilities.length > 0 || gymData.services.length > 0 ? (
        <section
          id="training"
          className="border-b border-[#111214]/10 bg-[#f6f4ef] py-20 sm:py-28"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-12 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p
                  className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em]"
                  style={{ color: accentColor }}
                >
                  <Dumbbell className="h-3.5 w-3.5" />
                  Training &amp; Amenities
                </p>
                <h2 className="mt-4 font-[family-name:var(--font-display-gym)] text-4xl font-extrabold uppercase leading-[0.95] tracking-tight text-[#111214] sm:text-6xl">
                  {subtitle || 'Built for serious training and recovery'}
                </h2>
                <p className="mt-5 text-sm leading-relaxed text-[#45474c] sm:text-base">
                  Every zone is designed for flow—from heavy strength sessions
                  and conditioning lanes to structured coaching and post-workout
                  recovery.
                </p>
              </div>

              <div className="grid gap-10 sm:grid-cols-2 lg:col-span-7">
                {gymData.facilities.length > 0 ? (
                  <div>
                    <h3 className="border-b border-[#111214]/15 pb-3 font-[family-name:var(--font-mono)] text-xs font-semibold uppercase tracking-[0.18em] text-[#5c5f66]">
                      Club Zones &amp; Amenities
                    </h3>
                    <ul className="mt-4 divide-y divide-[#111214]/10">
                      {gymData.facilities.map((facility, idx) => (
                        <motion.li
                          key={facility}
                          initial={
                            prefersReducedMotion
                              ? false
                              : { opacity: 0, x: -12 }
                          }
                          whileInView={{ opacity: 1, x: 0 }}
                          viewport={{ once: true, amount: 0.4 }}
                          transition={{
                            duration: 0.35,
                            delay: idx * 0.05,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="flex items-center justify-between py-3.5 text-sm font-semibold text-[#111214]"
                        >
                          <span>{facility}</span>
                          <span
                            className="font-[family-name:var(--font-mono)] text-[11px]"
                            style={{ color: accentColor }}
                          >
                            0{idx + 1}
                          </span>
                        </motion.li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {gymData.services.length > 0 ? (
                  <div>
                    <h3 className="border-b border-[#111214]/15 pb-3 font-[family-name:var(--font-mono)] text-xs font-semibold uppercase tracking-[0.18em] text-[#5c5f66]">
                      Coaching &amp; Programs
                    </h3>
                    <ul className="mt-4 divide-y divide-[#111214]/10">
                      {gymData.services.map((service, idx) => (
                        <motion.li
                          key={service}
                          initial={
                            prefersReducedMotion ? false : { opacity: 0, x: 12 }
                          }
                          whileInView={{ opacity: 1, x: 0 }}
                          viewport={{ once: true, amount: 0.4 }}
                          transition={{
                            duration: 0.35,
                            delay: idx * 0.05,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="py-3"
                        >
                          <button
                            type="button"
                            onClick={() => onSelectInterest(service)}
                            className="group flex w-full items-center justify-between text-left text-sm font-semibold text-[#111214] transition-colors hover:opacity-80"
                          >
                            <span>{service}</span>
                            <span
                              className="inline-flex items-center gap-1 text-xs font-semibold transition-transform group-hover:translate-x-0.5"
                              style={{ color: accentColor }}
                            >
                              Inquire
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </span>
                          </button>
                        </motion.li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {gymData.showPlans && plans.length > 0 ? (
        <section
          id="memberships"
          className="bg-[#0d0f12] py-20 text-white sm:py-28 lg:py-32"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-end justify-between gap-6">
              <div>
                <p
                  className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em]"
                  style={{ color: accentColor }}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Memberships
                </p>
                <h2 className="mt-3 font-[family-name:var(--font-display-gym)] text-4xl font-extrabold uppercase leading-[0.94] tracking-tight text-white sm:text-6xl">
                  Train on your terms.
                </h2>
              </div>
              <p className="max-w-md text-sm leading-relaxed text-white/65">
                Pick a plan to reserve your trial visit or ask our front desk
                for a tailored multi-month package.
              </p>
            </div>

            {planBranchNames.length > 1 ? (
              <div
                role="tablist"
                aria-label="Filter membership plans by branch"
                className="mt-8 flex flex-wrap gap-2"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedBranchFilter === 'all'}
                  onClick={() => setSelectedBranchFilter('all')}
                  className={`cursor-pointer rounded-full px-4 py-2 text-xs font-bold uppercase tracking-wider transition-colors ${
                    selectedBranchFilter === 'all'
                      ? ''
                      : 'border border-white/15 bg-white/5 text-white/80 hover:border-white/40 hover:text-white'
                  }`}
                  style={
                    selectedBranchFilter === 'all'
                      ? { backgroundColor: accentColor, color: accentInk }
                      : undefined
                  }
                >
                  All Locations
                </button>
                {planBranchNames.map((branchName) => (
                  <button
                    key={branchName}
                    type="button"
                    role="tab"
                    aria-selected={selectedBranchFilter === branchName}
                    onClick={() => setSelectedBranchFilter(branchName)}
                    className={`cursor-pointer rounded-full px-4 py-2 text-xs font-bold uppercase tracking-wider transition-colors ${
                      selectedBranchFilter === branchName
                        ? ''
                        : 'border border-white/15 bg-white/5 text-white/80 hover:border-white/40 hover:text-white'
                    }`}
                    style={
                      selectedBranchFilter === branchName
                        ? { backgroundColor: accentColor, color: accentInk }
                        : undefined
                    }
                  >
                    {branchName}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="mt-12 grid gap-6 lg:grid-cols-3">
              {visiblePlans.map((plan: PublicGymPlan, idx: number) => {
                const isFeatured = plan.planId === featuredPlanId;
                const priceAllowed =
                  showPricing &&
                  gymData.priceVisible &&
                  plan.priceVisible &&
                  plan.priceMinor !== null;

                return (
                  <motion.div
                    key={plan.planId}
                    initial={
                      prefersReducedMotion ? false : { opacity: 0, y: 24 }
                    }
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.25 }}
                    transition={{
                      duration: 0.45,
                      delay: idx * 0.08,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className={`relative flex flex-col justify-between rounded-[24px] p-7 transition-transform duration-300 hover:-translate-y-1 sm:p-8 ${
                      isFeatured
                        ? 'bg-white text-[#111214] shadow-[0_30px_90px_-30px_rgba(0,0,0,0.65)]'
                        : 'border border-white/12 bg-white/[0.04] text-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded-full px-3 py-1 font-[family-name:var(--font-mono)] text-[11px] font-semibold uppercase tracking-wider ${
                            isFeatured ? '' : 'bg-white/10 text-white/80'
                          }`}
                          style={
                            isFeatured
                              ? {
                                  backgroundColor: accentColor,
                                  color: accentInk,
                                }
                              : undefined
                          }
                        >
                          {plan.durationMonths}{' '}
                          {plan.durationMonths === 1 ? 'Month' : 'Months'}
                        </span>
                        {plan.branchName ? (
                          <span
                            className={`text-xs font-medium ${
                              isFeatured ? 'text-[#5c5f66]' : 'text-white/55'
                            }`}
                          >
                            {plan.branchName}
                          </span>
                        ) : null}
                      </div>

                      <h3 className="mt-6 font-[family-name:var(--font-display-gym)] text-3xl font-extrabold uppercase tracking-tight sm:text-4xl">
                        {plan.name}
                      </h3>
                      {plan.description ? (
                        <p
                          className={`mt-2 text-sm leading-relaxed ${
                            isFeatured ? 'text-[#45474c]' : 'text-white/65'
                          }`}
                        >
                          {plan.description}
                        </p>
                      ) : null}

                      <div
                        className={`mt-6 border-y py-5 ${
                          isFeatured ? 'border-[#111214]/12' : 'border-white/12'
                        }`}
                      >
                        {priceAllowed ? (
                          <div className="flex items-baseline gap-2">
                            <span className="font-[family-name:var(--font-display-gym)] text-4xl font-extrabold tracking-tight sm:text-5xl">
                              {formatMinorMoney(
                                plan.priceMinor as number,
                                plan.currency
                              )}
                            </span>
                            <span
                              className={`text-xs font-medium ${
                                isFeatured ? 'text-[#5c5f66]' : 'text-white/55'
                              }`}
                            >
                              / {plan.durationMonths}{' '}
                              {plan.durationMonths === 1 ? 'month' : 'months'}
                            </span>
                          </div>
                        ) : (
                          <p
                            className={`text-sm font-semibold ${
                              isFeatured ? 'text-[#45474c]' : 'text-white/80'
                            }`}
                          >
                            Custom Membership Rate — Inquire Below
                          </p>
                        )}
                      </div>

                      {plan.features.length > 0 ? (
                        <ul className="mt-6 space-y-3 text-sm">
                          {plan.features.map((feature) => (
                            <li
                              key={feature}
                              className="flex items-start gap-2.5"
                            >
                              <Check
                                className="mt-0.5 h-4 w-4 shrink-0"
                                style={{ color: accentColor }}
                              />
                              <span
                                className={
                                  isFeatured
                                    ? 'text-[#2d3035]'
                                    : 'text-white/85'
                                }
                              >
                                {feature}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onSelectInterest(
                          `${plan.name} (${plan.durationMonths} mo)`
                        )
                      }
                      className="mt-8 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold transition-transform duration-200 hover:-translate-y-0.5"
                      style={{
                        backgroundColor: isFeatured
                          ? accentColor
                          : 'rgba(255,255,255,0.12)',
                        color: isFeatured ? accentInk : '#ffffff',
                      }}
                    >
                      Start with {plan.name}
                      <ArrowUpRight className="h-4 w-4" />
                    </button>
                  </motion.div>
                );
              })}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
