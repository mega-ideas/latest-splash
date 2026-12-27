'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Clock3 } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, SelectInput, TextInput } from '@/components/transfer/ui';
import LocalTime from '@/components/LocalTime';
import { formatUsdc } from '@/lib/fees/copy';
import type { SwapCoin } from '@/lib/funding/coin-swap';
import { IDRX } from '@/lib/funding/idrx-swap';
import { MYRC } from '@/lib/funding/myrc-swap';
import { CHAIN_LABEL, isEvmOriginChain } from '@/lib/funding/near-origins';
import { topUpRefundWords, type RefundCause } from '@/lib/funding/refund-words';
import { topUpFeeLines } from '@/lib/wallet/fee-lines';
import FeeLines from './FeeLines';
import FromSavedWallet, { provenOf, type WalletFamily } from './FromSavedWallet';
import IdrxSwap, { type ProvenWallet } from './IdrxSwap';
import { DeclarationFields, EMPTY_DECLARATION, declarationBody, declarationReady } from './FundingDeclaration';
import { Address, CopyButton, Note, newKey } from './parts';
import { FailDetail, FailToast, SuccessMark, SuccessToast } from './SuccessToast';
import type { FlowStage } from './parts';
import type { FundingSource } from './types';

export type NearOrigin = { id: string; chain: string; token: string; label: string; chainLabel: string; decimals?: number; note?: string; kind?: 'stable' | 'volatile' | 'meme' };
type Quote = { amountMinor: string; arrivesMinMinor: string; lines: Array<{ label: string; amountMinor: string }>; detail?: { estimatedOutMinor?: string; timeEstimateSeconds?: number | null; refundFeeIn?: string | null; amountInUsd?: number | null; amountOutUsd?: number | null } };
type Deposit = { address: string; deadline: string; chainLabel: string; token: string; decimals?: number; amountIn: string; minOutMinor: string };
type Stage = 'not_opened' | 'waiting' | 'seen' | 'short' | 'converting' | 'delivered' | 'refunded' | 'failed' | 'closed' | 'checking' | 'arrived';
type Status = { stage?: Stage; deposit?: Deposit | null; deliveredOutMinor?: string | null; refundedIn?: string | null; refundCause?: RefundCause | null };

const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
/** IDRX and MYRC are no coins of the route: each is changed to USDC in the business's own wallet (IDRX on Base, MYRC on Arbitrum), and that is sent in. This is such a coin's place in the list. */
const swapId = (coin: SwapCoin) => `${coin.symbol}_${coin.chain}`;
const ENDED: Stage[] = ['arrived', 'refunded', 'failed', 'closed'];
/** A closed address is still followed: money sent just before it closed takes a minute or two to be seen. */
const SETTLED: Stage[] = ['arrived', 'refunded', 'failed'];

/** A decimal amount of a coin with `decimals` (six for most dollar coins, 18 for USDe), in its smallest unit. */
function minorOf(amount: string, decimals = 6): string {
  const [whole, frac = ''] = amount.trim().split('.');
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0').slice(0, decimals) || '0')).toString();
}

/** An amount of a coin, shown to the cent like USDC. Rounded down. */
const coin = (minor: string | bigint, token: string, decimals = 6) => {
  const m = BigInt(minor);
  const six = decimals >= 6 ? m / 10n ** BigInt(decimals - 6) : m * 10n ** BigInt(6 - decimals);
  return `${formatUsdc(six)} ${token}`;
};

/**
 * Another coin in (USDT on Tron; USDC or USDT on Solana or Arbitrum; USDG or
 * USDe on Robinhood Chain), USDC on Sui out,
 * by NEAR Intents. The business sees the least that arrives before anything
 * is made, says where the money is from, and only then gets an address to
 * send to from its own wallet. If the route cannot convert at that price it
 * returns the money to the sending wallet.
 *
 * With `idrx` on, IDRX on Base is in the list too: choosing it opens the change
 * to USDC in the business's own wallet (IdrxSwap.tsx), and what arrives there
 * comes back here as an ordinary top-up of USDC on Base, filled in. `myrc` does
 * the same for MYRC, with USDC on Arbitrum.
 *
 * The wallet it is sent from is one of the business's saved wallets, and never
 * a typed address: the same wallet gets the money back if the route cannot
 * convert it (lib/server/wallet-funding.ts asks the same).
 */
export default function NearTopUp({ origins, idrx = false, myrc = false, wallets = [], sources = [], owner = false, onChanged, onStage }: { origins: NearOrigin[]; /** The server says IDRX on Base is taken. */ idrx?: boolean; /** The server says MYRC on Arbitrum is taken. */ myrc?: boolean; /** The business's own proven EVM wallets. */ wallets?: ProvenWallet[]; /** Every funding source: the wallet it is sent from is chosen from the saved ones. */ sources?: FundingSource[]; /** Only an owner saves a wallet. */ owner?: boolean; onChanged: () => void; /** Where this payment is, for the Add funds step tracker. */ onStage?: (stage: FlowStage) => void }) {
  const [originId, setOriginId] = useState(origins[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState('');
  const [changed, setChanged] = useState<SwapCoin | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [declaration, setDeclaration] = useState(EMPTY_DECLARATION);
  const [intentId, setIntentId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [landed, setLanded] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [why, setWhy] = useState(false);
  const key = useRef<string | null>(null);
  const told = useRef(false);
  const closeLanded = useCallback(() => setLanded(null), []);
  const seeFailure = useCallback(() => { setFailed(false); setWhy(true); }, []);
  const closeWhy = useCallback(() => setWhy(false), []);

  const swaps = [...(idrx ? [IDRX] : []), ...(myrc ? [MYRC] : [])].filter((c) => origins.some((o) => o.id === c.arrivesAs));
  const via = swaps.find((c) => swapId(c) === originId) ?? null;
  const origin = origins.find((o) => o.id === originId) ?? origins[0];
  // One saved wallet on Ethereum is the same wallet on every chain like it.
  const family: WalletFamily = isEvmOriginChain(origin?.chain) ? 'EVM' : origin?.chain === 'TRON' ? 'TRON' : 'SOLANA';
  const saved = provenOf(sources, family);
  const sender = saved.find((w) => w.address.toLowerCase() === from.toLowerCase()) ?? saved[0] ?? null;
  const refundTo = sender?.address ?? '';
  const valid = AMOUNT.test(amount.trim()) && Number(amount) > 0 && refundTo !== '';
  const ask = useCallback(() => ({ channel: 'swap', route: 'near_intents', sourceChain: origin?.chain, fromToken: origin?.token, amountIn: AMOUNT.test(amount.trim()) ? minorOf(amount, origin?.decimals) : '0', refundTo }), [origin, amount, refundTo]);

  function reset() {
    setQuote(null);
    setIntentId(null);
    setStatus({});
    setError(null);
    setFailed(false);
    setWhy(false);
    key.current = null;
    told.current = false;
  }

  /** The coin became USDC in the business's own wallet: the ordinary top-up of USDC on that chain, with that amount and wallet filled in. */
  const sendIn = useCallback((coin: SwapCoin, usdc: string, wallet: string) => {
    setOriginId(coin.arrivesAs);
    setAmount(usdc);
    setFrom(wallet);
    setQuote(null);
    setError(null);
    setChanged(coin);
    window.requestAnimationFrame(() => document.getElementById('nt-amount')?.focus());
  }, []);

  async function showQuote() {
    setBusy(true);
    setError(null);
    const answer = await call<{ quote?: Quote }>('/api/wallet/funding/quotes', { body: ask() });
    setBusy(false);
    if (!answer.ok || !answer.body?.quote) {
      setError(errorText(answer, 'There is no price for that right now. Nothing was made.'));
      return;
    }
    setQuote(answer.body.quote);
  }

  async function start() {
    if (!quote) return;
    setBusy(true);
    setError(null);
    key.current ??= newKey('near');
    const made = await call<{ intent?: { id: string }; quote?: Quote }>('/api/wallet/funding/intents', { key: key.current, body: { ...ask(), acceptedArrivesMinMinor: quote.arrivesMinMinor, declaration: declarationBody(declaration) } });
    if (!made.ok || !made.body?.intent) {
      setBusy(false);
      if (made.body?.quote) setQuote(made.body.quote);
      setError(errorText(made, 'The top-up was not started. Nothing was made.'));
      return;
    }
    const id = made.body.intent.id;
    const opened = await call<{ deposit?: Deposit }>(`/api/wallet/funding/intents/${encodeURIComponent(id)}/near`, { body: {} });
    setBusy(false);
    if (!opened.ok || !opened.body?.deposit) {
      // The price moved, or the route did not answer: no address exists, so nothing can be sent to one.
      key.current = null;
      setQuote(null);
      setError(errorText(opened, 'The route did not give an address. Nothing was made; get a new price.'));
      return;
    }
    setIntentId(id);
    setStatus({ stage: 'waiting', deposit: opened.body.deposit });
  }

  const flow: FlowStage = status.stage === 'arrived' ? 'arrived' : intentId ? 'arriving' : 'send';
  useEffect(() => { onStage?.(flow); }, [flow, onStage]);

  // Follow it until it ends. The server reads the route and, once it delivers, the chain.
  useEffect(() => {
    if (!intentId || (status.stage && SETTLED.includes(status.stage))) return;
    let live = true;
    const tick = async () => {
      const answer = await call<Status>(`/api/wallet/funding/intents/${encodeURIComponent(intentId)}/near`);
      if (!live || !answer.ok || !answer.body?.stage) return;
      const next = answer.body;
      setStatus((s) => ({ ...next, deposit: next.deposit ?? s.deposit }));
      if (told.current) return;
      // Said once, when the answer that ends it comes in.
      if (next.stage === 'arrived') {
        told.current = true;
        setLanded(`${formatUsdc(BigInt(next.deliveredOutMinor ?? next.deposit?.minOutMinor ?? '0'))} USDC`);
        onChanged();
      } else if (next.stage === 'refunded' || next.stage === 'failed') {
        told.current = true;
        setFailed(true);
      }
    };
    const timer = window.setInterval(() => void tick(), 8000);
    return () => { live = false; window.clearInterval(timer); };
  }, [intentId, status.stage, onChanged]);

  const stage = status.stage ?? 'not_opened';
  const deposit = status.deposit ?? null;
  if (!origin) return <Note tone="warn">Other coins are not switched on for this server.</Note>;

  if (intentId && deposit) {
    const sent = !['waiting', 'not_opened', 'closed'].includes(stage);
    const converted = ['delivered', 'checking', 'arrived'].includes(stage);
    const bad = stage === 'refunded' || stage === 'failed';
    const back = stage === 'refunded' ? topUpRefundWords(status.refundCause ?? 'other', deposit.token) : null;
    const rows: Array<{ label: string; detail: string; state: 'done' | 'now' | 'next' }> = [
      { label: `Send ${coin(deposit.amountIn, deposit.token, deposit.decimals)} on ${deposit.chainLabel}`, detail: stage === 'short' ? 'Less than the full amount has arrived. Send the rest before the address closes.' : sender ? `From ${sender.label}, your saved wallet, to the address above, before it closes.` : 'From your saved wallet, to the address above, before it closes.', state: sent && stage !== 'short' ? 'done' : 'now' },
      { label: 'Converted to USDC', detail: `At least ${formatUsdc(BigInt(deposit.minOutMinor))} USDC, or your ${deposit.token} is returned.`, state: converted ? 'done' : stage === 'seen' || stage === 'converting' ? 'now' : 'next' },
      { label: 'Arrives in your Splashz Wallet', detail: 'On Sui, as USDC.', state: stage === 'checking' || stage === 'arrived' ? 'done' : stage === 'delivered' ? 'now' : 'next' },
      { label: 'Checked', detail: stage === 'checking' ? 'We read the wallet that paid from the chain. It is released when that wallet is one you have proven is yours, under Saved wallets. Until then it is held.' : 'We read the wallet that paid from the chain. Money from a wallet you have proven is yours is released straight away.', state: stage === 'arrived' ? 'done' : stage === 'checking' ? 'now' : 'next' },
    ];
    return (
      <div className="space-y-3 jw-panel" aria-live="polite">
        <div className={`flex items-center gap-3 ${stage === 'arrived' ? 'justify-between' : ''}`}>
          <p className="jw-h">
            {stage === 'arrived' ? 'It is in your Splashz Wallet' : bad ? 'It did not go through' : stage === 'closed' ? 'This address has closed' : stage === 'checking' ? 'Arrived, being checked' : `Send ${coin(deposit.amountIn, deposit.token, deposit.decimals)} to this address`}
          </p>
          {stage === 'arrived' ? <SuccessMark /> : null}
        </div>
        {!converted && !bad && stage !== 'closed' ? (
          <>
            <div className="jw-well flex items-center gap-2">
              <Address value={deposit.address} />
              <CopyButton value={deposit.address} label="Copy the address" />
            </div>
            <Note tone="warn">Send only {deposit.token} on {deposit.chainLabel}, the exact amount, in one payment, before <LocalTime value={deposit.deadline} options={{ timeStyle: 'short' }} />. Another coin or network, or a payment after it closes, may be lost. This address is for this top-up only. Send it from the saved wallet you chose, not from an exchange: money from anywhere else is held.</Note>
          </>
        ) : null}
        {stage === 'closed' ? <Note tone="warn">This address has closed. Do not send to it now. Start a new top-up for a new address. If you sent before it closed, keep this page open: it updates when your money is seen.</Note> : null}
        {bad ? <Note tone="error">{back ? back.note : 'The route did not complete this. Nothing arrived in your Splashz Wallet.'}</Note> : null}
        <ol className="divide-y divide-[var(--mint-slab)]">
          {rows.map((r) => (
            <li key={r.label} className="flex items-start gap-3 py-2.5">
              <span className={`jw-dot ${r.state === 'done' ? 'jw-dot-done' : r.state === 'now' ? 'jw-dot-now' : 'jw-dot-next'}`} aria-hidden="true">
                {r.state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <Clock3 className="h-3.5 w-3.5" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[var(--ink-outline)]">{r.label}<span className="sr-only">: {r.state === 'done' ? 'done' : r.state === 'now' ? 'in progress' : 'not started'}</span></span>
                <span className="block jw-sub">{r.detail}</span>
              </span>
            </li>
          ))}
        </ol>
        <QuietButton type="button" onClick={reset}>{ENDED.includes(stage) ? 'Add more funds' : 'Start over'}</QuietButton>
        <SuccessToast open={landed !== null} title="Top-up successful" line="In your Splashz Wallet, ready to pay with." amount={landed ?? ''} onClose={closeLanded} />
        <FailToast open={failed} line={back ? back.toast : 'This top-up did not complete.'} amount={coin(deposit.amountIn, deposit.token, deposit.decimals)} onRetry={reset} onSee={seeFailure} />
        <FailDetail
          open={why}
          lead={back ? back.lead : 'The route did not complete this top-up. Nothing arrived in your Splashz Wallet for it.'}
          rows={[
            { label: 'You sent', value: coin(deposit.amountIn, deposit.token, deposit.decimals), mono: true },
            { label: 'You accepted at least', value: `${formatUsdc(BigInt(deposit.minOutMinor))} USDC`, mono: true },
            ...(status.refundedIn ? [{ label: 'Returned to you', value: coin(status.refundedIn, deposit.token, deposit.decimals), mono: true }] : []),
            { label: 'Your money now', value: stage === 'refunded' ? 'Going back to the wallet you sent from' : 'Not in your Splashz Wallet' },
            { label: 'Charged by Splashz', value: 'Nothing' },
          ]}
          onClose={closeWhy}
          onRetry={reset}
        />
      </div>
    );
  }

  const seconds = quote?.detail?.timeEstimateSeconds;
  const exposed = origin.kind === 'volatile' || origin.kind === 'meme';
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Coin you are sending" htmlFor="nt-origin">
          <SelectInput id="nt-origin" value={via ? swapId(via) : origin.id} onChange={(e) => { setOriginId(e.target.value); setFrom(''); setQuote(null); setError(null); setChanged(null); }}>
            {origins.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            {swaps.map((c) => <option key={swapId(c)} value={swapId(c)}>{c.symbol} on {CHAIN_LABEL[c.chain]}</option>)}
          </SelectInput>
        </Field>
        {via ? null : <Field label="Amount to send" hint={origin.note ?? (exposed ? `${origin.token}. Its price moves, so the USDC you get is an estimate until it lands.` : origin.token)} htmlFor="nt-amount">
          <TextInput id="nt-amount" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setQuote(null); }} inputMode="decimal" mono placeholder="1,000.00" autoComplete="off" />
        </Field>}
      </div>
      {via && wallets.length === 0 ? <FromSavedWallet family="EVM" network={CHAIN_LABEL[via.chain]} sources={sources} value={null} owner={owner} onChange={() => undefined} onChanged={onChanged} /> : via ? <IdrxSwap key={via.id} coin={via} wallets={wallets} onArrived={(usdc, wallet) => sendIn(via, usdc, wallet)} /> : <>
      {changed ? <Note>Filled in from your {changed.symbol}. Get a price, then send this USDC from the same wallet on {CHAIN_LABEL[changed.chain]}.</Note> : null}
      <FromSavedWallet key={family} family={family} network={origin.chainLabel} sources={sources} value={sender} owner={owner} onChange={(w) => { setFrom(w.address); setQuote(null); setError(null); }} onChanged={onChanged} />
      {sender ? <p className="jw-small">If it cannot be converted, the money goes back to this wallet.</p> : null}
      {quote ? (
        <div className="jw-quote text-[15px]" aria-live="polite">
          <p className="jw-h text-lg">At least {formatUsdc(BigInt(quote.arrivesMinMinor))} USDC arrives</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            <li className="flex justify-between gap-3"><span>You send</span><span className="font-mono">{coin(quote.amountMinor, origin.token, origin.decimals)}</span></li>
            {quote.detail?.estimatedOutMinor ? <li className="flex justify-between gap-3"><span>{exposed ? 'Expected to arrive (an estimate until it lands)' : 'Expected to arrive'}</span><span className="font-mono">{formatUsdc(BigInt(quote.detail.estimatedOutMinor))} USDC</span></li> : null}
          </ul>
          <FeeLines lines={topUpFeeLines(quote, origin)} />
          {exposed ? <p className="mt-2 jw-sub font-semibold">{origin.token} is not a dollar coin: its price moves. The route converts it as soon as it arrives, and the least you get is fixed now.</p> : null}
          <p className="mt-2 jw-sub">Every cost is above, before you send.{typeof seconds === 'number' ? ` It usually takes about ${seconds < 90 ? `${Math.round(seconds)} seconds` : `${Math.round(seconds / 60)} minutes`} after you send.` : ''} If it cannot give you at least this, your {origin.token} is returned.</p>
        </div>
      ) : null}
      {quote ? <DeclarationFields id="nt-decl" business={null} value={declaration} onChange={setDeclaration} /> : null}
      {error ? <Note tone="error">{error}</Note> : null}
      <div className="flex flex-wrap gap-2">
        {quote ? (
          <>
            <PrimaryButton type="button" disabled={busy || !declarationReady(declaration)} onClick={() => void start()}>{busy ? 'Getting your address…' : 'Get the address to send to'}</PrimaryButton>
            <QuietButton type="button" onClick={() => setQuote(null)}>Change</QuietButton>
          </>
        ) : (
          sender ? <PrimaryButton type="button" disabled={busy || !valid} onClick={() => void showQuote()}>{busy ? 'Getting the price…' : 'Get a price'}</PrimaryButton> : null
        )}
      </div>
      </>}
    </div>
  );
}
