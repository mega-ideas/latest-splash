import { kindPrice, pricingLine } from '../lib/fees/copy.ts';
import { FEE_KIND, LAUNCH_SCHEDULE, type FeeSchedule } from '../lib/fees/schedule.ts';
import { BRAND, named } from './brand.ts';

/** `short` is the one sentence of `a` that answers the question; the landing sets it large. */
export type LandingQuestion = { q: string; short: string; a: string };

/**
 * The questions, shared with the FAQ JSON-LD in app/page.tsx so both say the
 * same thing. The cost answer is our pricing line, rendered from
 * `schedule` (A1 §2.7): the page passes the schedule in force, and whether
 * its fees are on; while they are off the answer says no Splash fee is
 * charged yet.
 */
export function landingFaq(schedule: FeeSchedule, { feesOn = true }: { feesOn?: boolean } = {}): LandingQuestion[] {
  const business = kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS);
  const toSplash = business === 'Free' ? `Paying another ${BRAND.name} business is free and arrives in seconds.` : `Paying another ${BRAND.name} business costs ${business} and arrives in seconds.`;
  return [
    {
      q: `Is my money safe with ${BRAND.name}?`,
      short: 'Your money stays in your own wallet.',
      a: `Your money stays in your own wallet. Only the owners of your business can approve a payment, and ${BRAND.name} holds no key to that wallet.`,
    },
    {
      q: 'What is USDC?',
      short: 'USDC is a digital US dollar.',
      a: 'USDC is a digital US dollar. Circle issues it, and backs each one with cash and short-term US government bonds.',
    },
    {
      q: `Does my supplier need ${BRAND.name}?`,
      short: 'No. You can pay any wallet.',
      a: `No. You can pay any wallet. ${toSplash} Bank payouts in ringgit and rupiah open in Q1 2027.`,
    },
    {
      q: 'What does it cost?',
      short: 'You see the fee before you approve.',
      a: `${named(pricingLine(schedule, { feesOn }))} You see the fee before you approve.`,
    },
    {
      q: 'How do I add money?',
      short: 'Send USDC or USDT from any wallet.',
      a: `Send USDC or USDT from any wallet. An exchange works too. It lands in your wallet as one dollar balance. ${BRAND.name} adds no fee: a coin that needs converting pays only the route's own fee, shown before you send.`,
    },
    {
      q: `Who can use ${BRAND.name}?`,
      short: 'Businesses outside the US.',
      a: `Businesses outside the US. It takes a short business check. ${BRAND.name} is not available to US persons.`,
    },
  ];
}

/** The questions on the launch schedule, the FeeConfig default at publish. */
export const LANDING_FAQ = landingFaq(LAUNCH_SCHEDULE);
