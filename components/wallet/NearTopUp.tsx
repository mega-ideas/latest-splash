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
import { CHAIN_LABEL } from '@/lib/funding/near-origins';
import IdrxSwap, { type ProvenWallet } from './IdrxSwap';
import { DeclarationFields, EMPTY_DECLARATION, declarationBody, declarationReady } from './FundingDeclaration';
import { Address, CopyButton, Note, newKey } from './parts';
import { FailDetail, FailToast, SuccessMark, SuccessToast } from './SuccessToast';
import '@/styles/jade-wallet-sub.css';

export type NearOrigin = { id: string; chain: string; token: string; label: string; chainLabel: string };
type Quote = { amountMinor: string; arrivesMinMinor: string; lines: Array<{ label: string; amountMinor: string }>; detail?: { estimatedOutMinor?: string; timeEstimateSeconds?: number | null; refundFeeIn?: string | null } };
type Deposit = { address: string; deadline: string; chainLabel: string; token: string; amountIn: string; minOutMinor: string };
type Stage = 'not_opened' | 'waiting' | 'seen' | 'short' | 'converting' | 'delivered' | 'refunded' | 'failed' | 'closed' | 'checking' | 'arrived';
type Status = { stage?: Stage; deposit?: Deposit | null; deliveredOutMinor?: string | null; refundedIn?: string | null };

const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
/** IDRX and MYRC are no coins of the route: each is changed to USDC in the business's own wallet (IDRX on Base, MYRC on Arbitrum), and that is sent in. This is such a coin's place in the list. */
const swapId = (coin: SwapCoin) => `${coin.symbol}_${coin.chain}`;
const ENDED: Stage[] = ['arrived', 'refunded', 'failed', 'closed'];

/** A decimal amount of a six-decimal coin, in its smallest unit. */
function minorOf(amount: string): string {
  const [whole, frac = ''] = amount.trim().split('.');
  return (BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'))).toString();
}

const coin = (minor: string | bigint, token: string) => `${formatUsdc(BigInt(minor))} ${token}`;

/**
 * Another coin in (USDT on Tron, USDC or USDT on Solana), USDC on Sui out,
 * by NEAR Intents. The business sees the least that arrives before anything
 * is made, says where the money is from, and only then gets an address to
 * send to from its own wallet. If the route cannot convert at that price it
 * returns the money to the sending wallet.
 *
 * With `idrx` on, IDRX on Base is in the list too: choosing it opens the change
 * to USDC in the business's own wallet (IdrxSwap.tsx), and what arrives there
 * comes back here as an ordinary top-up of USDC on Base, filled in. `myrc` does
 * the same for MYRC, with USDC on Arbitrum.
 */
export default function NearTopUp({ origins, idrx = false, myrc = false, wallets = [], onChanged }: { origins: NearOrigin[]; /** The server says IDRX on Base is taken. */ idrx?: boolean; /** The server says MYRC on Arbitrum is taken. */ myrc?: boolean; /** The business's own proven EVM wallets. */ wallets?: ProvenWallet[]; onChanged: () => void }) {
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
  const valid = AMOUNT.test(amount.trim()) && Number(amount) > 0 && from.trim().length >= 32;
  const ask = useCallback(() => ({ channel: 'swap', route: 'near_intents', sourceChain: origin?.chain, fromToken: origin?.token, amountIn: AMOUNT.test(amount.trim()) ? minorOf(amount) : '0', refundTo: from.trim() }), [origin, amount, from]);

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

  // Follow it until it ends. The server reads the route and, once it delivers, the chain.
  useEffect(() => {
    if (!intentId || (status.stage && ENDED.includes(status.stage))) return;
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
    const rows: Array<{ label: string; detail: string; state: 'done' | 'now' | 'next' }> = [
      { label: `Send ${coin(deposit.amountIn, deposit.token)} on ${deposit.chainLabel}`, detail: stage === 'short' ? 'Less than the full amount has arrived. Send the rest before the address closes.' : 'From your own wallet, to the address above, before it closes.', state: sent && stage !== 'short' ? 'done' : 'now' },
      { label: 'Converted to USDC', detail: `At least ${formatUsdc(BigInt(deposit.minOutMinor))} USDC, or your ${deposit.token} is returned.`, state: converted ? 'done' : stage === 'seen' || stage === 'converting' ? 'now' : 'next' },
      { label: 'Arrives in your Splashz Wallet', detail: 'On Sui, as USDC.', state: stage === 'checking' || stage === 'arrived' ? 'done' : stage === 'delivered' ? 'now' : 'next' },
      { label: 'Checked', detail: stage === 'checking' ? 'We read the wallet that paid from the chain. It is released when that wallet is one you have proven is yours, under Funding sources. Until then it is held.' : 'We read the wallet that paid from the chain. Money from a wallet you have proven is yours is released straight away.', state: stage === 'arrived' ? 'done' : stage === 'checking' ? 'now' : 'next' },
    ];
    return (
      <div className="space-y-3 rounded-xl border border-[#326273]/15 bg-white p-4" aria-live="polite">
        <div className={`flex items-center gap-3 ${stage === 'arrived' ? 'justify-between' : ''}`}>
          <p className="text-sm font-bold text-[#0c3e48]">
            {stage === 'arrived' ? 'It is in your Splashz Wallet' : bad ? 'It did not go through' : stage === 'closed' ? 'This address has closed' : stage === 'checking' ? 'Arrived, being checked' : `Send ${coin(deposit.amountIn, deposit.token)} to this address`}
          </p>
          {stage === 'arrived' ? <SuccessMark /> : null}
        </div>
        {!converted && !bad && stage !== 'closed' ? (
          <>
            <div className="flex items-center gap-2 rounded-xl bg-[#F6F0ED]/70 p-3">
              <Address value={deposit.address} />
              <CopyButton value={deposit.address} label="Copy the address" />
            </div>
            <Note tone="warn">Send only {deposit.token} on {deposit.chainLabel}, the exact amount, in one payment, before <LocalTime value={deposit.deadline} options={{ timeStyle: 'short' }} />. Another coin or network, or a payment after it closes, may be lost. This address is for this top-up only.</Note>
          </>
        ) : null}
        {stage === 'closed' ? <Note tone="warn">Nothing arrived before the address closed. Do not send to it now. Start a new top-up for a new address.</Note> : null}
        {bad ? <Note tone="error">{stage === 'refunded' ? `The route could not convert at the price you accepted, so it is returning your ${deposit.token} to the wallet you sent from.` : 'The route did not complete this. Nothing arrived in your Splashz Wallet.'}</Note> : null}
        <ol className="divide-y divide-[#326273]/10">
          {rows.map((r) => (
            <li key={r.label} className="flex items-start gap-3 py-2.5">
              <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${r.state === 'done' ? 'bg-[var(--mint-jade)] text-white' : r.state === 'now' ? 'bg-[var(--warn-bg)] text-[var(--warn-ink)]' : 'border border-[#326273]/25 text-transparent'}`} aria-hidden="true">
                {r.state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <Clock3 className="h-3.5 w-3.5" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[#0c3e48]">{r.label}<span className="sr-only">: {r.state === 'done' ? 'done' : r.state === 'now' ? 'in progress' : 'not started'}</span></span>
                <span className="block text-[13px] text-[#326273]">{r.detail}</span>
              </span>
            </li>
          ))}
        </ol>
        <QuietButton type="button" onClick={reset}>{ENDED.includes(stage) ? 'Add more funds' : 'Start over'}</QuietButton>
        <SuccessToast open={landed !== null} title="Top-up successful" line="In your Splashz Wallet, ready to pay with." amount={landed ?? ''} onClose={closeLanded} />
        <FailToast open={failed} line={stage === 'refunded' ? `Nothing was lost. Your ${deposit.token} is going back to the wallet you sent from.` : 'This top-up did not complete.'} amount={coin(deposit.amountIn, deposit.token)} onRetry={reset} onSee={seeFailure} />
        <FailDetail
          open={why}
          lead={stage === 'refunded' ? 'The price moved while the route was working, so it could not give you the amount you accepted. It returned your money instead of converting it for less.' : 'The route did not complete this top-up. Nothing arrived in your Splashz Wallet for it.'}
          rows={[
            { label: 'You sent', value: coin(deposit.amountIn, deposit.token), mono: true },
            { label: 'You accepted at least', value: `${formatUsdc(BigInt(deposit.minOutMinor))} USDC`, mono: true },
            ...(status.refundedIn ? [{ label: 'Returned to you', value: coin(status.refundedIn, deposit.token), mono: true }] : []),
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
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Coin you are sending" htmlFor="nt-origin">
          <SelectInput id="nt-origin" value={via ? swapId(via) : origin.id} onChange={(e) => { setOriginId(e.target.value); setFrom(''); setQuote(null); setError(null); setChanged(null); }}>
            {origins.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            {swaps.map((c) => <option key={swapId(c)} value={swapId(c)}>{c.symbol} on {CHAIN_LABEL[c.chain]}</option>)}
          </SelectInput>
        </Field>
        {via ? null : <Field label="Amount to send" hint={origin.token} htmlFor="nt-amount">
          <TextInput id="nt-amount" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setQuote(null); }} inputMode="decimal" mono placeholder="1,000.00" autoComplete="off" />
        </Field>}
      </div>
      {via ? <IdrxSwap key={via.id} coin={via} wallets={wallets} onArrived={(usdc, wallet) => sendIn(via, usdc, wallet)} /> : <>
      {changed ? <Note>Filled in from your {changed.symbol}. Get a price, then send this USDC from the same wallet on {CHAIN_LABEL[changed.chain]}.</Note> : null}
      <Field label={`Your ${origin.chainLabel} wallet address`} hint="The wallet you send from. If it cannot be converted, the money goes back here. Prove this wallet is yours under Funding sources, or what arrives is held." htmlFor="nt-from">
        <TextInput id="nt-from" value={from} onChange={(e) => { setFrom(e.target.value.trim()); setQuote(null); }} mono spellCheck={false} autoComplete="off" />
      </Field>
      {quote ? (
        <div className="rounded-xl border border-[#326273]/15 bg-white p-4 text-sm text-[#1F4452]" aria-live="polite">
          <p className="font-bold text-[#0c3e48]">At least {formatUsdc(BigInt(quote.arrivesMinMinor))} USDC arrives</p>
          <ul className="mt-2 space-y-1 text-[13px]">
            <li className="flex justify-between gap-3"><span>You send</span><span className="font-mono">{coin(quote.amountMinor, origin.token)}</span></li>
            {quote.detail?.estimatedOutMinor ? <li className="flex justify-between gap-3"><span>Expected to arrive</span><span className="font-mono">{formatUsdc(BigInt(quote.detail.estimatedOutMinor))} USDC</span></li> : null}
            {quote.lines.map((l, i) => <li key={`${l.label}-${i}`} className="flex justify-between gap-3"><span>{l.label}</span><span className="font-mono">{formatUsdc(BigInt(l.amountMinor))} USDC</span></li>)}
          </ul>
          <p className="mt-2 text-[13px] text-[#326273]">The route&rsquo;s cost is its own. Splashz adds none to a top-up.{typeof seconds === 'number' ? ` It usually takes about ${seconds < 90 ? `${Math.round(seconds)} seconds` : `${Math.round(seconds / 60)} minutes`} after you send.` : ''} If it cannot give you at least this, your {origin.token} is returned.</p>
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
          <PrimaryButton type="button" disabled={busy || !valid} onClick={() => void showQuote()}>{busy ? 'Getting the price…' : 'Get a price'}</PrimaryButton>
        )}
      </div>
      </>}
    </div>
  );
}
