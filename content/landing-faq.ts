import { kindPrice, pricingLine } from '../lib/fees/copy.ts';
import { FEE_KIND, LAUNCH_SCHEDULE, type FeeSchedule } from '../lib/fees/schedule.ts';

/**
 * The questions, shared with the FAQ JSON-LD in app/page.tsx so both say the
 * same thing. The cost answer is Splash's pricing line, rendered from
 * `schedule` (A1 §2.7): the page passes the schedule in force, and whether
 * its fees are on; while they are off the answer says no Splash fee is
 * charged yet.
 */
export function landingFaq(schedule: FeeSchedule, { feesOn = true }: { feesOn?: boolean } = {}): Array<{ q: string; a: string }> {
  const business = kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS);
  const toSplash = business === 'Free' ? 'Paying another Splash business is free and arrives in seconds.' : `Paying another Splash business costs ${business} and arrives in seconds.`;
  return [
    {
      q: 'Is my money safe with Splash?',
      a: "Your money stays in your business's own wallet, not with Splash. Only your owners can approve a payment, and Splash holds no key to that wallet.",
    },
    {
      q: 'What is USDC?',
      a: 'USDC is a digital US dollar. Circle issues it and backs each one with cash and short-term US government bonds, so 1 USDC is meant to stay worth 1 US dollar.',
    },
    {
      q: 'Does my supplier need Splash?',
      a: `No. You can pay any wallet. ${toSplash} Bank payouts in pesos and rupiah open in Q1 2027.`,
    },
    {
      q: 'What does it cost?',
      a: `${pricingLine(schedule, { feesOn })} You see the fee before you approve.`,
    },
    {
      q: 'How do I add money?',
      a: "Send USDC or USDT from any wallet or exchange you already use. The deposit lands in your wallet as one dollar balance. Splash adds no fee to money coming in: a coin that needs converting pays only the route's own fee, which you see before you send. Card and bank top-up are coming.",
    },
    {
      q: 'Who can use Splash?',
      a: 'Businesses outside the US, after a short business check. Splash is not available to US persons.',
    },
  ];
}

/** The questions on the launch schedule, the FeeConfig default at publish. */
export const LANDING_FAQ = landingFaq(LAUNCH_SCHEDULE);
