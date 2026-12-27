/**
 * Every cost a payer bears, before they send (Sky, 20 Dec 2026), worded for
 * the Wallet page. Amounts come only from the quote the server returned; a
 * cost that no quote or config states is said in words ("set by the
 * network"), never as an invented number.
 *
 * A top-up by NEAR Intents: the route's cost (for a dollar coin, what is sent
 * less what is expected to arrive; for a coin whose price moves, the route's
 * own dollar values of each side), the fee the route keeps if it has to send
 * the money back, the network fee on the payer's own chain (paid from their
 * wallet; no per-chain estimate source is wired, so no number), and Splash's
 * fee, which is none on a top-up.
 *
 * Converting a kept coin: DeepBook's trading fee (the pool's taker fee times
 * DeepBook's 1.25 for paying in the coin sold, in that coin), the price
 * impact against face value, the Sui network fee (the gas sponsor's, so
 * Splash pays it), and Splash's fee, none.
 */
import { formatUsdc } from '../fees/copy.ts';

export type FeeLine = { key: string; label: string; value: string; note?: string };

/**
 * An amount to the cent for the screen (Sky, 20 Dec 2026). A minimum rounds
 * DOWN, so the page never shows more than is guaranteed; an estimate rounds to
 * the nearest cent. The exact units stay in the transaction and its checker.
 */
export function cents(minor: string | bigint, mode: 'down' | 'nearest' = 'nearest', decimals = 6): string {
  const m = BigInt(minor);
  if (decimals <= 2) return formatUsdc(m * 10n ** BigInt(6 - decimals));
  const step = 10n ** BigInt(decimals - 2);
  return formatUsdc((mode === 'down' ? m / step : (m + step / 2n) / step) * 10_000n);
}

/** A fee or a leftover: to the nearest cent, or "<0.01" when it is above zero and below a cent. */
export function feeCents(minor: string | bigint, decimals = 6): string {
  const m = BigInt(minor);
  return m > 0n && decimals > 2 && m < 10n ** BigInt(decimals - 2) ? '<0.01' : cents(m, 'nearest', decimals);
}


export type TopUpQuoteLike = {
  lines: Array<{ label: string; amountMinor: string }>;
  detail?: { refundFeeIn?: string | null; amountInUsd?: number | null; amountOutUsd?: number | null } | null;
};

export function topUpFeeLines(quote: TopUpQuoteLike, origin: { token: string; decimals?: number; chainLabel: string; kind?: 'stable' | 'volatile' | 'meme' }, opts: { originGas?: boolean } = {}): FeeLine[] {
  const exposed = origin.kind === 'volatile' || origin.kind === 'meme';
  const lines: FeeLine[] = [];
  if (!exposed) {
    const cost = quote.lines[0];
    lines.push({ key: 'route', label: 'NEAR Intents route cost (estimate)', value: `${feeCents(cost?.amountMinor ?? '0')} USDC`, note: 'What you send less what is expected to arrive.' });
  } else {
    const inUsd = quote.detail?.amountInUsd;
    const outUsd = quote.detail?.amountOutUsd;
    if (typeof inUsd === 'number' && typeof outUsd === 'number' && Number.isFinite(inUsd) && Number.isFinite(outUsd)) {
      const cost = Math.max(0, inUsd - outUsd);
      lines.push({ key: 'route', label: 'NEAR Intents route cost (estimate)', value: `about $${cost.toFixed(2)}`, note: `The route's own dollar values: you send about $${inUsd.toFixed(2)}, about $${outUsd.toFixed(2)} arrives.` });
    } else {
      lines.push({ key: 'route', label: 'NEAR Intents route cost', value: 'Inside the rate', note: 'The route gave no dollar values for this quote.' });
    }
  }
  const refund = quote.detail?.refundFeeIn;
  lines.push(
    refund && /^\d+$/.test(refund) && BigInt(refund) > 0n
      ? { key: 'refund', label: 'Refund fee', value: `${feeCents(refund, origin.decimals ?? 6)} ${origin.token}`, note: 'Kept by the route only if it cannot convert and sends your money back.' }
      : { key: 'refund', label: 'Refund fee', value: 'None stated by the route' },
  );
  // A move out of the receiving account sends nothing on the payer's chain, so it has no such line.
  if (opts.originGas !== false) lines.push({ key: 'gas', label: `Network fee on ${origin.chainLabel}`, value: 'Paid from your wallet, set by the network' });
  lines.push({ key: 'splash', label: 'Splashz fee', value: 'None on top-ups' });
  return lines;
}

export type ConversionQuoteLike = { symbol: string; feeMinor: string; feeRateE9: string; valueLossBps: number; unsoldMinor?: string };

/** The fee rate DeepBook charges, from the quote (1e9 scale), as a percentage. */
export function feeRatePercent(feeRateE9: string): string {
  const pct = Number(BigInt(feeRateE9)) / 1e7;
  return `${pct.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}%`;
}

export function conversionFeeLines(q: ConversionQuoteLike): FeeLine[] {
  const lines: FeeLine[] = [
    { key: 'deepbook', label: 'DeepBook trading fee (estimate)', value: `${feeCents(q.feeMinor)} ${q.symbol}`, note: `${feeRatePercent(q.feeRateE9)} of what is sold, taken in ${q.symbol}.` },
    { key: 'impact', label: 'Price impact', value: `${(q.valueLossBps / 100).toFixed(2)}%`, note: 'Below face value at the current book, the fee included.' },
  ];
  if (q.unsoldMinor && BigInt(q.unsoldMinor) > 0n) lines.push({ key: 'unsold', label: 'Too small to sell', value: `${feeCents(q.unsoldMinor)} ${q.symbol}`, note: 'Stays in your wallet.' });
  lines.push({ key: 'gas', label: 'Sui network fee', value: 'Paid by Splashz' });
  lines.push({ key: 'splash', label: 'Splashz fee', value: 'None' });
  return lines;
}
