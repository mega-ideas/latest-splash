import { formatRate } from '../fees/copy.ts';
import { FEE_KIND, type FeeSchedule } from '../fees/schedule.ts';

/**
 * What the off-ramp quotes us for turning USDC into ringgit or rupiah and
 * paying it into a bank account (Sky, 26 Dec 2026): the least for the largest
 * payments, the most for the smallest. It is theirs, not ours, and it can
 * change; the quote a customer approves is always the live one.
 */
export const OFF_RAMP_BPS: readonly [bigint, bigint] = [15n, 35n];

/** What a bank payment costs: our part of it, and both together from the largest payment to the smallest. */
export function bankPrice(schedule: FeeSchedule) {
  const ours = schedule[FEE_KIND.BANK_PAYOUT].tiers.map((t) => t.bps).sort((a, b) => Number(a - b));
  const [least, most] = [ours[0], ours[ours.length - 1]];
  return { from: formatRate(least), allIn: `${formatRate(least + OFF_RAMP_BPS[0])} to ${formatRate(most + OFF_RAMP_BPS[1])}` };
}
