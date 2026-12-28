/**
 * How a payout to a supplier on BNB Chain is put to a person, everywhere it
 * is shown (BSC build spec 5.3 and 5.4). Pure and client-safe. The chain is
 * named in plain words on every line; nothing here says the payment is fast,
 * only what the route's quote says.
 */

export type BscPayoutStatus = 'preparing' | 'awaiting_signatures' | 'sent' | 'confirming' | 'paid' | 'under_review' | 'delayed' | 'refunded' | 'held' | 'cancelled';
export type BscPayoutTone = 'neutral' | 'progress' | 'good' | 'warn' | 'bad';

export const BNB_CHAIN_WORDS = 'BNB Chain';

/** The state of one payout in a few words, and a sentence on what it means. */
export function bscPayoutLine(p: { status: BscPayoutStatus; quoteCount: number; quoteDeadline: string | Date; reviewReason?: string | null }, now: Date = new Date()): { state: string; tone: BscPayoutTone; note: string } {
  const deadline = new Date(p.quoteDeadline).getTime();
  switch (p.status) {
    case 'preparing':
      return { state: 'Preparing', tone: 'neutral', note: 'Splashz is getting the price from NEAR Intents. Nothing has left your wallet.' };
    case 'awaiting_signatures':
      if (now.getTime() >= deadline) return { state: 'Price passed', tone: 'warn', note: 'This price has passed and cannot be sent. Get a new price; your owners approve it again. Nothing has left your wallet.' };
      if (p.quoteCount > 1) return { state: 'Price refreshed', tone: 'progress', note: 'A new price, with a new deposit address. Your owners approve it again before anything leaves your wallet.' };
      return { state: 'Waiting for approval', tone: 'progress', note: 'Your owners sign before anything leaves your wallet.' };
    case 'sent':
      return { state: 'Sent', tone: 'progress', note: `Your USDC left your wallet for NEAR Intents. Waiting for delivery on ${BNB_CHAIN_WORDS}.` };
    case 'confirming':
      return { state: 'Confirming', tone: 'progress', note: `NEAR Intents reports a delivery. Splashz is reading ${BNB_CHAIN_WORDS} to confirm it before it counts as paid.` };
    case 'paid':
      return { state: 'Paid', tone: 'good', note: `Delivered to the supplier on ${BNB_CHAIN_WORDS}, and confirmed there by Splashz.` };
    case 'under_review':
      return { state: 'Under review', tone: 'warn', note: `What arrived on ${BNB_CHAIN_WORDS} is not what was quoted. Splashz is looking into it; it is not counted as paid.` };
    case 'delayed':
      return { state: 'Delayed, we are checking', tone: 'warn', note: `NEAR Intents has not delivered on ${BNB_CHAIN_WORDS} yet. If it cannot, the USDC comes back to your own Sui wallet.` };
    case 'refunded':
      return { state: 'Refunded', tone: 'neutral', note: 'NEAR Intents could not deliver, and the USDC came back to your Sui wallet. Splashz read the refund there.' };
    case 'held':
      return { state: 'Held', tone: 'warn', note: 'A screening of the supplier address was not a clear answer, so nothing was sent.' };
    default:
      return p.reviewReason === 'sanctioned'
        ? { state: 'Cannot pay this address', tone: 'bad', note: 'The supplier address failed screening. Nothing was sent.' }
        : { state: 'Cancelled', tone: 'neutral', note: 'Nothing left your wallet.' };
  }
}

/**
 * How often an open page looks its payouts up, in milliseconds; null when none
 * is on its way. A delivery takes about half a minute, so one just sent is
 * looked up often. A delayed one is not going to change in seconds.
 */
export function bscFollowEveryMs(payouts: ReadonlyArray<{ status: BscPayoutStatus }>): number | null {
  if (payouts.some((p) => p.status === 'sent' || p.status === 'confirming')) return 8_000;
  return payouts.some((p) => p.status === 'delayed') ? 30_000 : null;
}

/** A BNB Chain amount (the token's smallest unit, 18 decimals) as a plain decimal, at most `places` places, rounded down. */
export function bscUnitsText(units: string | bigint, places = 6): string {
  const n = typeof units === 'bigint' ? units : BigInt(units);
  const one = 10n ** 18n;
  const whole = n / one;
  const frac = (n % one).toString().padStart(18, '0').slice(0, places).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}
