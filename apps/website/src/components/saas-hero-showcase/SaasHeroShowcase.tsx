'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Globe,
  MessageCircle,
  Receipt,
  Sparkles,
  UserPlus,
} from 'lucide-react';

const LIVE_FEED_EVENTS = [
  {
    id: 'inq-1',
    tag: 'Website Inquiry',
    title: 'Rami H. requested a Downtown tour',
    meta: 'Quarterly Gold · Follow-up set for Today 5:00 PM',
    accent: '#E84D1C',
    icon: UserPlus,
  },
  {
    id: 'pay-1',
    tag: 'Payment Collected',
    title: 'AED 540.00 collected via Card',
    meta: 'Receipt PDF ready to share on WhatsApp',
    accent: '#15803D',
    icon: Receipt,
  },
  {
    id: 'ren-1',
    tag: 'Renewal Reminder',
    title: '4 memberships expiring in 3 days',
    meta: 'Marina Studio · One-tap reminder queue ready',
    accent: '#0F766E',
    icon: CalendarClock,
  },
] as const;

export function SaasHeroShowcase() {
  const prefersReducedMotion = useReducedMotion();
  const containerRef = React.useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start start', 'end start'],
  });

  const stageY = useTransform(scrollYProgress, [0, 1], [0, -36]);
  const floatY = useTransform(scrollYProgress, [0, 1], [0, -64]);

  const [activeFeedIndex, setActiveFeedIndex] = React.useState(0);
  const [paused, setPaused] = React.useState(false);

  React.useEffect(() => {
    if (prefersReducedMotion || paused) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveFeedIndex((prev) => (prev + 1) % LIVE_FEED_EVENTS.length);
    }, 3600);
    return () => window.clearInterval(timer);
  }, [prefersReducedMotion, paused]);

  const activeEvent = LIVE_FEED_EVENTS[activeFeedIndex];
  const ActiveIcon = activeEvent.icon;

  return (
    <section
      ref={containerRef}
      className="relative overflow-hidden border-b border-[#111214]/10 bg-[#f7f5f0] pt-12 pb-20 sm:pt-20 sm:pb-28 lg:pt-24 lg:pb-32"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid items-center gap-14 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-6">
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#e84d1c]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#e84d1c]" />
              Software for modern gyms & athletic clubs
            </motion.div>

            <h1 className="mt-6 font-[family-name:var(--font-display-saas)] text-[clamp(2.65rem,5.4vw,4.75rem)] leading-[0.98] font-bold tracking-[-0.04em] text-[#111214]">
              {['Run every branch', 'like a flagship', 'without the chaos.'].map(
                (line, index) => (
                  <span key={line} className="block overflow-hidden pb-1">
                    <motion.span
                      className="block"
                      initial={
                        prefersReducedMotion ? false : { y: '105%', opacity: 0 }
                      }
                      animate={{ y: '0%', opacity: 1 }}
                      transition={{
                        duration: 0.65,
                        delay: index * 0.09,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                    >
                      {index === 2 ? (
                        <span className="text-[#16332b]">{line}</span>
                      ) : (
                        line
                      )}
                    </motion.span>
                  </span>
                )
              )}
            </h1>

            <motion.p
              initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.55,
                delay: 0.28,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="mt-7 max-w-xl text-base leading-relaxed text-[#45474c] sm:text-lg"
            >
              Kinetiq brings your club website, walk-in inquiries, memberships,
              renewals, and billing into one calm workspace—so your front desk
              spends time with members instead of chasing spreadsheets.
            </motion.p>

            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.55,
                delay: 0.36,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="mt-9 flex flex-wrap items-center gap-4"
            >
              <a
                href="#book-demo"
                className="inline-flex h-13 items-center gap-2.5 rounded-full bg-[#e84d1c] px-7 text-sm font-semibold text-white transition-transform duration-200 hover:-translate-y-0.5 hover:bg-[#d14114] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e84d1c]"
              >
                Book a Private Walkthrough
                <ArrowRight className="h-4 w-4" />
              </a>
              <Link
                href="/sites/alpha-athletics"
                className="inline-flex h-13 items-center gap-2 rounded-full border border-[#111214]/20 bg-transparent px-6 text-sm font-semibold text-[#111214] transition-colors hover:border-[#111214] hover:bg-[#111214] hover:text-white"
              >
                <Globe className="h-4 w-4" />
                See Live Gym Website
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </motion.div>

            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.48 }}
              className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-[#111214]/10 pt-6 text-xs font-medium text-[#5c5f66]"
            >
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#16332b]" />
                Personal onboarding &amp; data migration
              </span>
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#16332b]" />
                Built for 1 to 25+ branches
              </span>
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#16332b]" />
                Your own club website included
              </span>
            </motion.div>
          </div>

          <motion.div
            style={prefersReducedMotion ? undefined : { y: stageY }}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            className="relative lg:col-span-6"
          >
            <div className="relative rounded-[28px] bg-[#14171a] p-5 text-white shadow-[0_32px_90px_-32px_rgba(17,18,20,0.45)] sm:p-7">
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#e84d1c] font-[family-name:var(--font-display-saas)] text-xs font-bold text-white">
                    K
                  </span>
                  <div>
                    <p className="text-xs font-semibold tracking-tight text-white">
                      Club Desk · Live Preview
                    </p>
                    <p className="text-[11px] text-white/50">
                      Downtown Flagship &amp; Marina Studio (Sample Data)
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Synced
                </span>
              </div>

              <div className="mt-5 grid grid-cols-3 gap-3">
                <div className="rounded-2xl bg-white/[0.05] p-3.5">
                  <p className="text-[11px] text-white/55">New Inquiries</p>
                  <p className="mt-1 font-[family-name:var(--font-mono)] text-xl font-semibold text-white">
                    12
                  </p>
                  <p className="mt-0.5 text-[10px] text-emerald-300">
                    4 tours booked today
                  </p>
                </div>
                <div className="rounded-2xl bg-white/[0.05] p-3.5">
                  <p className="text-[11px] text-white/55">Expiring (7d)</p>
                  <p className="mt-1 font-[family-name:var(--font-mono)] text-xl font-semibold text-amber-300">
                    9
                  </p>
                  <p className="mt-0.5 text-[10px] text-white/55">
                    Reminders queued
                  </p>
                </div>
                <div className="rounded-2xl bg-white/[0.05] p-3.5">
                  <p className="text-[11px] text-white/55">Collected Today</p>
                  <p className="mt-1 font-[family-name:var(--font-mono)] text-xl font-semibold text-white">
                    AED 4,820
                  </p>
                  <p className="mt-0.5 text-[10px] text-white/55">
                    Card, Cash &amp; Bank
                  </p>
                </div>
              </div>

              <div className="mt-5 rounded-2xl bg-white/[0.04] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45">
                    Live Front-Desk Activity
                  </p>
                  <div className="flex items-center gap-1.5">
                    {LIVE_FEED_EVENTS.map((item, idx) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-label={`Preview ${item.tag}`}
                        onClick={() => setActiveFeedIndex(idx)}
                        className={`h-1.5 rounded-full transition-all ${
                          idx === activeFeedIndex
                            ? 'w-5 bg-[#e84d1c]'
                            : 'w-1.5 bg-white/25 hover:bg-white/45'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-3 min-h-[76px]">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeEvent.id}
                      initial={
                        prefersReducedMotion ? false : { opacity: 0, y: 10 }
                      }
                      animate={{ opacity: 1, y: 0 }}
                      exit={
                        prefersReducedMotion ? undefined : { opacity: 0, y: -10 }
                      }
                      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                      className="flex items-start gap-3.5 rounded-xl bg-white/[0.06] p-3.5"
                    >
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
                        style={{ backgroundColor: activeEvent.accent }}
                      >
                        <ActiveIcon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-white/60">
                          {activeEvent.tag}
                        </p>
                        <p className="mt-0.5 text-sm font-semibold text-white">
                          {activeEvent.title}
                        </p>
                        <p className="mt-0.5 text-xs text-white/65">
                          {activeEvent.meta}
                        </p>
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              <div className="mt-4 space-y-2">
                {[
                  {
                    name: 'Nadia Al-Mansoor',
                    plan: 'Quarterly Gold · Downtown',
                    status: 'Active',
                    pill: 'bg-emerald-500/15 text-emerald-300',
                  },
                  {
                    name: 'Tariq Haddad',
                    plan: 'Monthly Standard · Marina',
                    status: 'Due in 2 days',
                    pill: 'bg-amber-500/15 text-amber-300',
                  },
                ].map((member) => (
                  <div
                    key={member.name}
                    className="flex items-center justify-between rounded-xl border border-white/8 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">{member.name}</p>
                      <p className="text-[11px] text-white/50">{member.plan}</p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${member.pill}`}
                    >
                      {member.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <motion.div
              style={prefersReducedMotion ? undefined : { y: floatY }}
              className="mt-4 flex items-center gap-3 rounded-2xl bg-[#16332b] px-4 py-3 text-white shadow-xl sm:absolute sm:-bottom-6 sm:-left-6 sm:mt-0 sm:max-w-xs"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-400/20 text-emerald-300">
                <MessageCircle className="h-4 w-4" />
              </span>
              <div className="text-xs leading-snug">
                <p className="font-semibold text-white">
                  WhatsApp Receipt Sent
                </p>
                <p className="text-emerald-100/75">
                  Member opens verified PDF link in one tap.
                </p>
              </div>
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
            </motion.div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
