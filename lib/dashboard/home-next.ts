/**
 * The one thing to do next, on top of Home (Sky, 28 Dec 2026: "easily understand where to go, and what to do").
 *
 * One at a time, in the order a business starts: sign what waits for you, open the wallet, put money in, pay someone.
 * After the first payment it is gone. Nothing is guessed: a figure that was not read gives no advice. While the business
 * check is open, Home already says so, and this says nothing.
 *
 * Pure and client-safe.
 */
export type HomeNext = { title: string; detail: string; action: string; href: string };

export function homeNext(input: {
  kybBlocked: boolean | null;
  /** Requests waiting for this person's passkey. Null when not read. */
  waiting: number | null;
  wallet: { kind: string; usdcMinor?: string };
  /** Payments on record. Null when not read. */
  payments: number | null;
}): HomeNext | null {
  if (input.kybBlocked !== false) return null;
  if (input.waiting !== null && input.waiting > 0) {
    const one = input.waiting === 1;
    return {
      title: one ? 'One request needs your passkey' : `${input.waiting} requests need your passkey`,
      detail: one ? 'Read what it does, then sign.' : 'Read what each one does, then sign.',
      action: 'Read and sign',
      href: '/dashboard/wallet#needs-signature',
    };
  }
  if (input.wallet.kind === 'none') {
    return { title: 'Open your business wallet', detail: 'This is where your USDC lives. Your owners sign for it, and Splashz holds no key.', action: 'Open the wallet', href: '/dashboard/wallet' };
  }
  if (input.wallet.kind === 'business' && input.wallet.usdcMinor === '0') {
    return { title: 'Add your first USDC', detail: 'Save a wallet your business owns, then send from it.', action: 'Add funds', href: '/dashboard/wallet#top-up' };
  }
  if (input.wallet.kind === 'business' && input.payments === 0) {
    return { title: 'Send your first payment', detail: 'Try a small one first. You see the fee and what arrives before you approve.', action: 'Pay someone', href: '/dashboard/transfer' };
  }
  return null;
}
