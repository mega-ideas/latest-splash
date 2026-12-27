'use client';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { useEffect, useRef, useState } from 'react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import LocalTime from '@/components/LocalTime';
import { formatUsdc } from '@/lib/fees/copy';
import { cents, conversionFeeLines } from '@/lib/wallet/fee-lines';
import FeeLines from './FeeLines';
import { Note, Pill, newKey } from './parts';

export type ConvertQuote = {
  asset: string; symbol: string; pool: string; poolId: string;
  amountInMinor: string; tradedMinor: string; feeMinor: string; feeRateE9: string; unsoldMinor: string;
  estimatedOutMinor: string; minOutMinor: string; valueLossBps: number; slippageBps: number; quoteRef: string; expiresAt: string;
};
export type ConversionRecord = { id: string; status: string; symbol: string; amountInMinor: string; minOutMinor: string; digest: string | null; createdAt: string; error: string | null };

/** The price's end in the viewer's own way, to the minute: no seconds. */
const SHORT_TIME: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };

const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
const minorOf = (amount: string) => {
  const [whole, frac = ''] = amount.trim().split('.');
  return (BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0').slice(0, 6) || '0')).toString();
};

const STATUS: Record<string, { tone: 'ok' | 'wait' | 'bad'; words: string }> = {
  collecting: { tone: 'wait', words: 'Waiting for signers' },
  submitting: { tone: 'wait', words: 'Sending' },
  unknown: { tone: 'wait', words: 'Checking the outcome' },
  executed: { tone: 'ok', words: 'Converted' },
  failed: { tone: 'bad', words: 'Not converted' },
  expired: { tone: 'bad', words: 'Expired, not converted' },
  cancelled: { tone: 'bad', words: 'Withdrawn' },
};

/** One conversion's line: what was asked, the least accepted, and where it stands. */
export function ConversionRow({ c }: { c: ConversionRecord }) {
  const s = STATUS[c.status] ?? { tone: 'wait' as const, words: c.status };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <span>
        <span className="font-mono tabular-nums font-semibold text-[var(--ink-outline)]">{cents(c.amountInMinor)} {c.symbol}</span>
        <span className="text-[var(--ink-body)]"> to at least {cents(c.minOutMinor, 'down')} USDC · <LocalTime value={c.createdAt} options={SHORT_TIME} /></span>
      </span>
      <Pill tone={s.tone}>{s.words}</Pill>
    </li>
  );
}

/**
 * Convert to USDC, on a kept coin's line (Sky, 20 Dec 2026). An owner asks
 * for a price, sees every cost and the least that arrives, and confirms; the
 * wallet's signers then sign the swap in their inbox, like any wallet payment.
 * Nothing moves until they do, and if the market falls below the minimum,
 * nothing is sold.
 */
export default function ConvertToUsdc({ asset, symbol, availableMinor, owner, onChanged, preview }: {
  asset: string; symbol: string; availableMinor: string; owner: boolean; onChanged?: () => void;
  /** Screenshots only (the TEMP dev preview): a fixed state, no calls. */
  preview?: { quote?: ConvertQuote; stage?: 'form' | 'quote' | 'asked' | 'done' | 'failed'; history?: ConversionRecord[] };
}) {
  const [open, setOpen] = useState(Boolean(preview));
  const [amount, setAmount] = useState(preview?.quote ? formatUsdc(BigInt(preview.quote.amountInMinor)).replace(/,/g, '') : '');
  const [quote, setQuote] = useState<ConvertQuote | null>(preview?.quote ?? null);
  const [stage, setStage] = useState<'form' | 'quote' | 'asked' | 'done' | 'failed'>(preview?.stage ?? 'form');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<ConversionRecord[]>(preview?.history ?? []);
  const [now, setNow] = useState(() => Date.now());
  const key = useRef<string | null>(null);
  // Converting a kept coin is not in the USDC-only launch; the route refuses it too.
  const usdcOnly = useLaunchScope() === 'stablecoin';
  const asked = useRef<string | null>(null);

  useEffect(() => {
    if (!open || preview) return;
    let live = true;
    const read = () => call<{ conversions?: ConversionRecord[] }>('/api/wallet/convert').then((a) => {
      if (!live || !a.ok) return;
      const list = a.body?.conversions ?? [];
      setHistory(list);
      // The request this panel asked for: when its signers finish, the outcome shows here too.
      const mine = asked.current ? list.find((c) => c.id === asked.current) : undefined;
      if (mine?.status === 'executed') setStage('done');
      else if (mine && ['failed', 'expired', 'cancelled'].includes(mine.status)) setStage('failed');
    });
    void read();
    const t = stage === 'asked' ? window.setInterval(() => void read(), 15_000) : undefined;
    return () => { live = false; if (t) window.clearInterval(t); };
  }, [open, stage, preview]);
  useEffect(() => {
    if (!quote || stage !== 'quote' || preview) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [quote, stage, preview]);

  if (!owner) return null;
  const expired = quote ? new Date(quote.expiresAt).getTime() <= now && !preview : false;
  const available = BigInt(availableMinor);
  const valid = AMOUNT.test(amount.trim()) && BigInt(minorOf(amount)) > 0n && BigInt(minorOf(amount)) <= available;

  async function price() {
    setBusy(true);
    setError(null);
    const a = await call<{ quote?: ConvertQuote }>('/api/wallet/convert', { body: { action: 'quote', asset, amountInMinor: minorOf(amount) } });
    setBusy(false);
    if (!a.ok || !a.body?.quote) return setError(errorText(a, 'No price right now. Nothing was converted.'));
    setQuote(a.body.quote);
    setNow(Date.now());
    setStage('quote');
  }

  async function confirm() {
    if (!quote) return;
    key.current ??= newKey('cv');
    setBusy(true);
    setError(null);
    const a = await call<{ request?: { id?: string } }>('/api/wallet/convert', {
      key: key.current,
      body: { action: 'ask', asset, amountInMinor: quote.amountInMinor, minOutMinor: quote.minOutMinor, quoteRef: quote.quoteRef, expiresAt: quote.expiresAt },
    });
    setBusy(false);
    if (!a.ok) {
      setError(errorText(a, 'The conversion could not be asked for. Nothing was converted.'));
      key.current = null;
      return;
    }
    asked.current = a.body?.request?.id ?? null;
    setStage('asked');
    onChanged?.();
  }

  function reset() {
    setQuote(null);
    setStage('form');
    setError(null);
    key.current = null;
  }

  if (usdcOnly) return null;

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="min-h-[44px] cursor-pointer text-[13px] font-bold text-[var(--mint-jade-text)] underline underline-offset-2">
        Convert to USDC
      </button>
    );
  }

  return (
    <div className="mt-3 w-full rounded-2xl border border-[var(--mint-well)] bg-[var(--surface-card,white)] p-4" data-convert={asset}>
      <div className="flex items-start justify-between gap-3">
        <p className="jw-h text-base">Convert {symbol} to USDC</p>
        <QuietButton type="button" onClick={() => { setOpen(false); reset(); }}>Close</QuietButton>
      </div>
      <p className="mt-1 jw-sub">Sold on DeepBook from your wallet. Your signers sign it like a payment. If the price falls below the least you accept, nothing is sold.</p>

      {stage === 'form' ? (
        <div className="mt-3 space-y-3">
          <Field label={`Amount of ${symbol}`} hint={`Up to ${cents(available, 'down')} ${symbol} can be converted. Coins on hold stay until they clear.`} htmlFor={`cv-${asset}`}>
            <TextInput id={`cv-${asset}`} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" mono placeholder="100.00" autoComplete="off" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="button" disabled={busy || !valid} onClick={() => void price()}>{busy ? 'Getting the price…' : 'Get a price'}</PrimaryButton>
            {available > 0n ? <QuietButton type="button" onClick={() => setAmount(formatUsdc(available).replace(/,/g, ''))}>All of it</QuietButton> : null}
          </div>
        </div>
      ) : null}

      {quote && stage === 'quote' ? (
        <div className="jw-quote mt-3 text-[15px]" aria-live="polite">
          <p className="jw-h text-lg">At least {cents(quote.minOutMinor, 'down')} USDC arrives</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            <li className="flex flex-wrap justify-between gap-x-3"><span>You sell</span><span className="ml-auto font-mono tabular-nums">{cents(quote.amountInMinor)} {quote.symbol}</span></li>
            <li className="flex flex-wrap justify-between gap-x-3"><span>Expected (an estimate until it lands)</span><span className="ml-auto font-mono tabular-nums">{cents(quote.estimatedOutMinor)} USDC</span></li>
            <li className="flex flex-wrap justify-between gap-x-3 font-semibold text-[var(--ink-outline)]"><span>Least you accept</span><span className="ml-auto font-mono tabular-nums">{cents(quote.minOutMinor, 'down')} USDC</span></li>
          </ul>
          <FeeLines lines={conversionFeeLines(quote)} />
          <p className="mt-2 jw-sub">
            {expired ? 'This price has expired. Get a new one.' : <>This price holds until <LocalTime value={quote.expiresAt} options={SHORT_TIME} />. Your signers then have 30 minutes to sign.</>}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {expired ? (
              <PrimaryButton type="button" disabled={busy} onClick={() => void price()}>{busy ? 'Getting the price…' : 'Get a new price'}</PrimaryButton>
            ) : (
              <PrimaryButton type="button" disabled={busy} onClick={() => void confirm()}>{busy ? 'Asking your signers…' : 'Confirm and ask the signers'}</PrimaryButton>
            )}
            <QuietButton type="button" onClick={reset}>Change</QuietButton>
          </div>
        </div>
      ) : null}

      {stage === 'asked' ? (
        <div className="mt-3" aria-live="polite">
          <Note>Asked. Your signers sign it under <a href="#needs-signature" className="font-semibold underline underline-offset-2">Needs your signature</a>. Nothing moves until they do, and if the price falls below {quote ? `${cents(quote.minOutMinor, 'down')} USDC` : 'the least you accepted'}, nothing is sold.</Note>
        </div>
      ) : null}
      {stage === 'done' ? <div className="mt-3" aria-live="polite"><Note>Converted. The USDC is in your wallet; the receipt is below.</Note></div> : null}
      {stage === 'failed' ? <div className="mt-3 space-y-2"><Note tone="error">Not converted. Nothing was sold and your {symbol} is still in your wallet. If the price fell below the least you accepted, DeepBook refuses the sale; a request not signed in time also ends here.</Note><QuietButton type="button" onClick={reset}>Get a new price</QuietButton></div> : null}
      {error ? <div className="mt-3"><Note tone="error">{error}</Note></div> : null}

      {history.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-[13px] font-bold uppercase tracking-[0.06em] text-[var(--ink-body)]">Your conversions</h3>
          <ul className="divide-y divide-[var(--mint-well)]">{history.slice(0, 5).map((c) => <ConversionRow key={c.id} c={c} />)}</ul>
        </div>
      ) : null}
    </div>
  );
}
