import { kindPrice, pricingLine } from '../lib/fees/copy.ts';
import { FEE_KIND, LAUNCH_SCHEDULE, type FeeSchedule } from '../lib/fees/schedule.ts';
import { named } from './brand.ts';
import { PUBLIC_ENTRIES, type PriceFacts, type PublicEntry } from './help.ts';

/** `short` is the one sentence of `a` that answers the question; the landing sets it large. */
export type LandingQuestion = { q: string; short: string; a: string };

/** The six questions, in the order the landing prints them. */
const ORDER = ['money-safe', 'what-is-usdc', 'supplier-needs-account', 'cost', 'add-money', 'who-can-use'] as const;

/**
 * The questions, shared with the FAQ JSON-LD in app/page.tsx so both say the
 * same thing, and with Zeke and the Support page: the words are content/help.ts's.
 * The cost answer is our pricing line, rendered from `schedule` (A1 §2.7): the
 * page passes the schedule in force, and whether its fees are on; while they
 * are off the answer says no Splash fee is charged yet.
 */
export function landingFaq(schedule: FeeSchedule, { feesOn = true }: { feesOn?: boolean } = {}): LandingQuestion[] {
  const facts: PriceFacts = {
    priceLine: named(pricingLine(schedule, { feesOn })),
    businessPrice: kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS),
  };
  return ORDER.map((id) => {
    const entry = PUBLIC_ENTRIES.find((e) => e.id === id) as PublicEntry;
    return { q: entry.q.en[0], short: entry.short, a: entry.answer(facts) };
  });
}

/** The questions on the launch schedule, the FeeConfig default at publish. */
export const LANDING_FAQ = landingFaq(LAUNCH_SCHEDULE);
