'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Clock3 } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, SelectInput, TextInput } from '@/components/transfer/ui';
import { formatUsdc } from '@/lib/fees/copy';
import { formatUtc } from '@/lib/formatDate';
import { coinPerUsdc, formatCoin, parseCoin, usdcField, type CoinQuoteView, type SwapCoin } from '@/lib/funding/coin-swap';
import { followCoinSwap, runCoinSwap, type CoinStep } from '@/lib/funding/coin-wallet';
import { NO_WALLET_WORDS, browserWallet, shortAddress } from '@/lib/funding/evm-wallet';
import { IDRX } from '@/lib/funding/idrx-swap';
import { CHAIN_LABEL } from '@/lib/funding/near-origins';
import { Note } from './parts';
import { SuccessMark } from './SuccessToast';

export type ProvenWallet = { id: string; label: string; address: string };
type Phase = 'form' | 'working' | 'sent' | 'unseen' | 'done';
type RowState = 'done' | 'now' | 'next';

const BUSY: Record<CoinStep, string> = { connecting: 'Opening your wallet…', reading: 'Reading your wallet…', allowing: 'Approve the allowance in your wallet…', pricing: 'Getting a new price…', sending: 'Approve the change in your wallet…' };
const STATE_WORDS: Record<RowState, string> = { done: 'done', now: 'in progress', next: 'not started' };
/** Basis points as a percentage: 33 is "0.33%". */
const percent = (bps: number) => `${(bps / 100).toFixed(2)}%`;

function Dot({ state }: { state: RowState }) {
  return (
    <span className={`jw-dot jw-dot-${state}`} aria-hidden="true">
      {state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <Clock3 className="h-3.5 w-3.5" />}
    </span>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return <li className="flex flex-wrap justify-between gap-x-3"><span>{label}</span><span className="font-mono">{children}</span></li>;
}

/**
 * IDRX on Base, in two steps. First the business changes it to USDC inside its
 * own wallet, through Li.Fi: the wallet allows the exact amount and sends the
 * swap, and the USDC lands back in the same wallet. Splash asks the wallet and
 * reads the result; it never holds or signs for the money. Then the USDC is
 * sent in as an ordinary top-up from Base (`onArrived` opens it, filled in).
 * If the page closes in between, the USDC is in the business's own wallet and
 * the ordinary top-up takes it.
 *
 * Any coin changed this way uses this same screen: `coin` says which (MYRC on
 * Arbitrum is the other one), and its chain, names and amounts follow. Give it
 * a `key` of the coin, so one coin's amount and price are never left under another.
 * A coin with a public rate (`quote.fair`) shows its loss against that rate, and
 * the rate with its day.
 */
export default function IdrxSwap({ coin = IDRX, wallets, onArrived }: { coin?: SwapCoin; wallets: ProvenWallet[]; onArrived: (usdc: string, from: string) => void }) {
  const { symbol } = coin;
  const chain = CHAIN_LABEL[coin.chain];
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<CoinQuoteView | null>(null);
  const [lapsed, setLapsed] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [step, setStep] = useState<CoinStep>('connecting');
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<{ tone: 'error' | 'warn'; text: string } | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const [arrived, setArrived] = useState<bigint | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  // A price is good for 60 seconds. When it lapses the button asks for a new one.
  const expiresAt = quote?.expiresAt ?? null;
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = window.setTimeout(() => setLapsed(true), Math.max(0, new Date(expiresAt).getTime() - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt]);

  const wallet = wallets.find((w) => w.id === walletId) ?? wallets[0] ?? null;
  const minor = parseCoin(coin, amount);
  const badAmount = amount.trim() !== '' && minor === null;

  const show = useCallback((next: CoinQuoteView | null) => { setLapsed(false); setQuote(next); }, []);

  const price = useCallback(async (): Promise<{ ok: true; quote: CoinQuoteView } | { ok: false; message: string }> => {
    const answer = await call<{ quote?: CoinQuoteView }>(`/api/wallet/funding/${coin.id}`, { body: { amount: amount.trim(), from: wallet?.address } });
    if (!answer.ok || !answer.body?.quote) return { ok: false, message: errorText(answer, `There is no price for ${symbol} right now. Nothing was sent.`) };
    return { ok: true, quote: answer.body.quote };
  }, [coin.id, symbol, amount, wallet?.address]);

  async function getPrice() {
    setAsking(true);
    setNote(null);
    const got = await price();
    if (!live.current) return;
    setAsking(false);
    show(got.ok ? got.quote : null);
    if (!got.ok) setNote({ tone: 'error', text: got.message });
  }

  async function follow(sent: string, from: string) {
    const eth = browserWallet();
    if (!eth) return;
    setPhase('sent');
    setNote(null);
    const outcome = await followCoinSwap(coin, eth, { hash: sent, wallet: from, live: () => live.current });
    if (!live.current) return;
    if (outcome.state === 'arrived') {
      setArrived(outcome.usdcMinor);
      setPhase('done');
    } else if (outcome.state === 'unseen') {
      setPhase('unseen');
    } else {
      setPhase('form');
      setHash(null);
      show(null);
      setNote(outcome.state === 'failed'
        ? { tone: 'error', text: `The change did not go through on ${chain}. Your ${symbol} has not moved; only ${chain}’s network fee was used. Get a new price to try again.` }
        : { tone: 'warn', text: `The change went through, but the USDC could not be read from it. Look at this wallet’s USDC on ${chain}, then choose USDC on ${chain} above to send it in.` });
    }
  }

  async function run() {
    if (!quote || !wallet) return;
    const eth = browserWallet();
    if (!eth) {
      setNote({ tone: 'error', text: NO_WALLET_WORDS });
      return;
    }
    setPhase('working');
    setStep('connecting');
    setNote(null);
    const result = await runCoinSwap(coin, eth, { wallet: wallet.address, quote, requote: price, onStep: setStep, live: () => live.current });
    if (!live.current) return;
    if (result.state === 'sent') {
      setHash(result.hash);
      show(result.quote);
      await follow(result.hash, wallet.address);
      return;
    }
    setPhase('form');
    if (result.state === 'price_changed') {
      show(result.quote);
      setNote({ tone: 'warn', text: 'The price moved while your wallet was open, so nothing was changed yet. This is the new one. The allowance you gave still stands.' });
      return;
    }
    setNote({ tone: 'error', text: result.message });
  }

  if (!wallet) {
    return <Note tone="warn">{symbol} is changed to USDC in your own wallet on {chain}, so first prove that wallet is yours under Funding sources: add it there as “Ethereum and other EVM chains” and sign the message. Then come back here.</Note>;
  }

  const working = phase === 'working';
  const following = phase === 'sent' || phase === 'unseen';
  const amountIn = quote ? BigInt(quote.amountIn) : minor;
  const rows: Array<{ label: string; detail: string; state: RowState }> = [
    { label: 'Connect your wallet', detail: `${shortAddress(wallet.address)}, on ${chain}.`, state: following || (working && step !== 'connecting') ? 'done' : 'now' },
    { label: `Allow exactly ${amountIn ? formatCoin(coin, amountIn) : ''} ${symbol}`, detail: 'Li.Fi’s contract may take this amount and no more. Asked only if you have not allowed it yet.', state: following || step === 'sending' ? 'done' : step === 'connecting' ? 'next' : 'now' },
    { label: 'Change it to USDC', detail: following ? `Sent. ${chain} is putting it in a block.` : 'Your wallet asks you once more, then sends it.', state: following || step === 'sending' ? 'now' : 'next' },
  ];

  return (
    <ol className="space-y-3">
      <li className="jw-panel space-y-3" aria-current={phase === 'done' ? undefined : 'step'}>
        <div className="flex items-start gap-3">
          <Dot state={phase === 'done' ? 'done' : 'now'} />
          <div className="min-w-0">
            <h4 className="jw-h">Change {symbol} to USDC in your own wallet<span className="sr-only">: {STATE_WORDS[phase === 'done' ? 'done' : 'now']}</span></h4>
            <p className="jw-sub">Your wallet does this itself, on {chain}, through Li.Fi. The USDC lands back in the same wallet.</p>
          </div>
        </div>

        {phase === 'form' ? (
          <>
            {wallets.length > 1 ? (
              <Field label={`Wallet the ${symbol} is in`} htmlFor={`${coin.id}-wallet`}>
                <SelectInput id={`${coin.id}-wallet`} value={wallet.id} onChange={(e) => { setWalletId(e.target.value); show(null); setNote(null); }}>
                  {wallets.map((w) => <option key={w.id} value={w.id}>{w.label} ({shortAddress(w.address)})</option>)}
                </SelectInput>
              </Field>
            ) : <p className="jw-sub">From {wallet.label}, <span className="font-mono">{shortAddress(wallet.address)}</span>.</p>}
            <Field label={`${symbol} to change`} hint="Up to two decimals" htmlFor={`${coin.id}-amount`} errorId={`${coin.id}-amount-error`} error={badAmount ? `Write it like ${coin.example} or ${coin.example}.50, with commas for thousands.` : null}>
              <TextInput id={`${coin.id}-amount`} value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.,]/g, '')); show(null); setNote(null); }} inputMode="decimal" mono placeholder={coin.example} autoComplete="off" aria-invalid={badAmount} aria-describedby={badAmount ? `${coin.id}-amount-error` : undefined} />
            </Field>
          </>
        ) : null}

        {quote && phase === 'form' ? (
          <div className="jw-quote text-[15px]" aria-live="polite">
            <p className="jw-h text-lg">At least {formatUsdc(BigInt(quote.minOutMinor))} USDC in your wallet</p>
            <ul className="mt-2 space-y-1.5 text-sm">
              <Figure label="You change">{formatCoin(coin, BigInt(quote.amountIn))} {symbol}</Figure>
              <Figure label="Expected">{formatUsdc(BigInt(quote.estimatedOutMinor))} USDC</Figure>
              <Figure label="1 USDC costs you">{coinPerUsdc(coin, BigInt(quote.amountIn), BigInt(quote.estimatedOutMinor)) ?? 'Not available'} {symbol}</Figure>
              {quote.fair ? <Figure label={`${quote.fair.source}’s selling rate, ${formatUtc(quote.fair.date, 'date')}`}>1 USD = {quote.fair.perUsd} {quote.fair.currency}</Figure> : null}
              <Figure label="Li.Fi’s fee, inside the price">{formatCoin(coin, BigInt(quote.feeIn), 'up')} {symbol}</Figure>
              {quote.fair
                ? <Figure label={`Value lost, against ${quote.fair.source}’s rate`}>{percent(quote.fair.lossBps)}</Figure>
                : <Figure label="Value lost, fee included">{percent(quote.valueLostBps)}</Figure>}
            </ul>
            <p className="mt-2 jw-sub">{lapsed ? 'This price has lapsed. Get a new one.' : 'This price is good for 60 seconds.'} Splashz takes nothing from this change. Your wallet also pays {chain}’s network fee, in ETH.</p>
          </div>
        ) : null}

        {working || following ? (
          <ol className="divide-y divide-[var(--mint-slab)]" aria-live="polite">
            {rows.map((r) => (
              <li key={r.label} className="flex items-start gap-3 py-2.5">
                <Dot state={r.state} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[var(--ink-outline)]">{r.label}<span className="sr-only">: {STATE_WORDS[r.state]}</span></span>
                  <span className="block jw-sub">{r.detail}</span>
                </span>
              </li>
            ))}
          </ol>
        ) : null}

        {phase === 'unseen' ? <Note tone="warn">{chain} has not shown this change yet. Do not send it again. Keep your wallet on {chain} and look again, or check your wallet’s activity: once it goes through, the USDC is in the same wallet. If your wallet says it was dropped, reload this page to start over.</Note> : null}
        {note ? <Note tone={note.tone}>{note.text}</Note> : null}

        {phase === 'form' ? (
          <div className="flex flex-wrap gap-2">
            {quote && !lapsed
              ? <PrimaryButton type="button" onClick={() => void run()}>Change it in my wallet</PrimaryButton>
              : <PrimaryButton type="button" disabled={asking || minor === null} onClick={() => void getPrice()}>{asking ? 'Getting the price…' : quote ? 'Get a new price' : 'Get a price'}</PrimaryButton>}
          </div>
        ) : working ? <p role="status" className="jw-sub font-semibold">{BUSY[step]}</p>
          : phase === 'sent' ? <p role="status" className="jw-sub font-semibold">Waiting for {chain}. This usually takes a few seconds.</p>
            : phase === 'unseen' ? (
              <PrimaryButton type="button" onClick={() => { if (hash) void follow(hash, wallet.address); }}>Look again</PrimaryButton>
            ) : null}

        {phase === 'done' && arrived !== null ? (
          <div className="flex items-center justify-between gap-3" role="status">
            <p className="jw-h text-lg">{usdcField(arrived)} USDC is in your own wallet</p>
            <SuccessMark />
          </div>
        ) : null}
      </li>

      <li className="jw-panel space-y-3" aria-current={phase === 'done' ? 'step' : undefined}>
        <div className="flex items-start gap-3">
          <Dot state={phase === 'done' ? 'now' : 'next'} />
          <div className="min-w-0">
            <h4 className="jw-h">Send it to your Splashz Wallet<span className="sr-only">: {phase === 'done' ? 'next' : 'not started'}</span></h4>
            <p className="jw-sub">{phase === 'done' ? `Opens a top-up of USDC on ${chain} with this amount filled in. You see its price before you send.` : `An ordinary top-up of USDC on ${chain}, from the same wallet. If you leave after the change, your USDC stays in your wallet and you can do this later.`}</p>
          </div>
        </div>
        {phase === 'done' && arrived !== null ? <PrimaryButton type="button" onClick={() => onArrived(usdcField(arrived), wallet.address)}>Send it to your Splashz Wallet</PrimaryButton> : null}
      </li>
    </ol>
  );
}
