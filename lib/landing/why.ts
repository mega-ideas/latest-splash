import { formatUsdcBound, scheduleFromWire, type FeeScheduleWire } from '../fees/copy.ts';
import { FEE_KIND } from '../fees/schedule.ts';
import { COMPARED_MINOR, FEE_COMPARISON, comparisonCost } from './fee-comparison.ts';
import { proofFeeOf } from './try-it.ts';

/**
 * What "why Splash" compares (Sky, 26 Dec 2026): the same payment sent by a
 * bank, by a transfer app and by Splash. The outside figures and their source
 * are in ./fee-comparison.ts, ours come from the schedule in force.
 */
export function whyPrices(fees: { schedule: FeeScheduleWire }) {
  const s = scheduleFromWire(fees.schedule);
  const [bank, app] = FEE_COMPARISON.map((c) => ({ cost: `$${comparisonCost(c.costBps[0])}`, toUs: `$${comparisonCost(c.costBps[1])}` }));
  const wallets = [FEE_KIND.WALLET, FEE_KIND.CROSS_CHAIN].map((kind) => proofFeeOf(s, COMPARED_MINOR, kind).split(' ')[0]);
  return {
    bank,
    app,
    sent: formatUsdcBound(COMPARED_MINOR),
    /** The most any wallet costs. */
    us: `$${Number(wallets.sort((a, b) => Number(b) - Number(a))[0])}`,
  };
}
export type WhyProps = { fees: { schedule: FeeScheduleWire; feesOn: boolean } };
