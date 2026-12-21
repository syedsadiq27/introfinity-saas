'use client';

import * as React from 'react';
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';

const STORY_CHAPTERS = [
  {
    number: '01',
    problem: 'Walk-ins and DMs disappear in notebooks.',
    outcome: 'Every prospect gets a follow-up date and converts in one click.',
    detail:
      'Whether someone fills out your website form, calls the front desk, or walks in for a tour, their name, preferred branch, and notes stay in one shared queue—ready to turn into an active membership without re-typing.',
  },
  {
    number: '02',
    problem: 'Renewals slip past a busy front desk.',
    outcome: 'Know who expires this week and remind them in seconds.',
    detail:
      'Your team sees upcoming renewals grouped by branch, sends friendly WhatsApp reminders with clear dates, and extends memberships seamlessly so loyal members stay consistent.',
  },
  {
    number: '03',
    problem: 'Opening a second location doubles the guesswork.',
    outcome:
      'Branch managers focus on their floor while owners see the full picture.',
    detail:
      'Give each branch its own staff permissions, local hours, plans, and daily collections—while you track every club’s growth, cash flow, and member retention from one calm dashboard.',
  },
] as const;

export function SaasStoryChapter() {
  const prefersReducedMotion = useReducedMotion();
  const sectionRef = React.useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start 75%', 'end 60%'],
  });
  const beamScaleY = useTransform(scrollYProgress, [0, 1], [0, 1]);

  return (
    <section
      ref={sectionRef}
      id="why-kinetiq"
      className="border-b border-[#111214]/10 bg-[#16332b] py-20 text-white sm:py-28 lg:py-32"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-12">
          <div className="lg:col-span-4 lg:sticky lg:top-28 lg:self-start">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300">
              Built for Real Floor Operations
            </p>
            <h2 className="mt-4 font-[family-name:var(--font-display-saas)] text-3xl font-bold leading-tight tracking-[-0.03em] text-white sm:text-4xl">
              Less chasing. More coaching, retention, and predictable revenue.
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-emerald-100/75">
              Most clubs lose money in the quiet gaps between a first visit, a
              renewal date, and a partial payment. Kinetiq closes those gaps
              without turning your front desk into data-entry clerks.
            </p>
          </div>

          <div className="relative lg:col-span-8 lg:pl-10">
            <div className="absolute top-2 bottom-2 left-0 hidden w-px bg-white/15 lg:block">
              <motion.div
                style={
                  prefersReducedMotion
                    ? { scaleY: 1, transformOrigin: 'top' }
                    : { scaleY: beamScaleY, transformOrigin: 'top' }
                }
                className="h-full w-full bg-[#e84d1c]"
              />
            </div>

            <div className="divide-y divide-white/12">
              {STORY_CHAPTERS.map((chapter) => (
                <motion.article
                  key={chapter.number}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.35 }}
                  transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                  className="py-9 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-baseline sm:gap-8">
                    <span className="font-[family-name:var(--font-mono)] text-xs font-semibold tracking-widest text-[#e84d1c]">
                      {chapter.number}
                    </span>
                    <div className="space-y-3">
                      <p className="text-sm font-medium text-emerald-200/70 line-through decoration-white/30">
                        {chapter.problem}
                      </p>
                      <h3 className="font-[family-name:var(--font-display-saas)] text-2xl font-bold tracking-[-0.02em] text-white sm:text-3xl">
                        {chapter.outcome}
                      </h3>
                      <p className="max-w-2xl text-sm leading-relaxed text-emerald-100/80 sm:text-base">
                        {chapter.detail}
                      </p>
                    </div>
                  </div>
                </motion.article>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
