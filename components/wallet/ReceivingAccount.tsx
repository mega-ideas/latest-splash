'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Clock3, KeyRound } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { askPasskey, type PasskeySignRequest } from '@/lib/auth/ask-passkey';
import { formatUsdc } from '@/lib/fees/copy';
import { moveRefundWords, type RefundCause } from '@/lib/funding/refund-words';
import { topUpFeeLines } from '@/lib/wallet/fee-lines';
import FeeLines from './FeeLines';
import { DeclarationFields, EMPTY_DECLARATION, declarationBody, declarationReady } from './FundingDeclaration';
import { Address, CopyButton, Loading, Note, newKey } from './parts';
import { FailDetail, FailToast, SuccessMark, SuccessToast } from './SuccessToast';
import type { NearOrigin } from './NearTopUp';

type ReceivingAddress = { chain: string; chainLabel: string; address: string; coins: string[] };
type Balance = { origin: string; label: string; chain: string; token: string; decimals?: number; priceExposed?: boolean; amountIn: string };
type State = {
  enabled: boolean;
  account?: { accountId: string; addresses: ReceivingAddress[]; yours: boolean; balances: Balance[] | null; keys: Keys } | null;
  passkey?: { enrolled: boolean };
};
type KeyProblem = 'not_owner' | 'left_team' | 'passkey_replaced';
type AccountKey = { id: string; name: string; title: string | null; status: 'active' | 'requested'; you: boolean; signer: boolean; problem: KeyProblem | null; change: { action: 'add' | 'remove'; byYou: boolean; sent: boolean; failure: string | null } | null };
type Keys = { keys: AccountKey[]; signers: number; you: { owner: boolean; signer: boolean; canAsk: boolean; asked: boolean }; relay: boolean };
const PROBLEM: Record<KeyProblem, string> = {
  not_owner: 'is no longer an owner',
  left_team: 'has left the business',
  passkey_replaced: 'has replaced this passkey (lost or changed)',
};
type Quote = { amountMinor: string; arrivesMinMinor: string; lines: Array<{ label: string; amountMinor: string }>; detail?: { estimatedOutMinor?: string; timeEstimateSeconds?: number | null; payer?: string; refundFeeIn?: string | null; amountInUsd?: number | null; amountOutUsd?: number | null } };
type Stage = 'not_opened' | 'waiting' | 'seen' | 'short' | 'converting' | 'delivered' | 'refunded' | 'failed' | 'closed' | 'checking' | 'arrived';
type Status = { stage?: Stage; deliveredOutMinor?: string | null; refundCause?: RefundCause | null; move?: { approved: boolean } | null };

const ENDED: Stage[] = ['arrived', 'refunded', 'failed'];
const TX = /^[0-9A-Za-z]{43,128}$/;
/** An amount of a coin with `decimals` (18 for USDe), shown to the cent like USDC. Rounded down. */
const coin = (minor: string | bigint, token: string, decimals = 6) => {
  const m = BigInt(minor);
  return `${formatUsdc(decimals >= 6 ? m / 10n ** BigInt(decimals - 6) : m * 10n ** BigInt(6 - decimals))} ${token}`;
};

const CHAIN_NAME: Record<string, string> = { TRON: 'Tron', SOLANA: 'Solana', ARBITRUM: 'Arbitrum', ROBINHOOD: 'Robinhood Chain', BSC: 'BNB Chain', ETHEREUM: 'Ethereum', BASE: 'Base' };

/** The chains offered on this server, as a phrase: Tron, Solana and Arbitrum. */
function chainList(origins: NearOrigin[]): string {
  const names = [...new Set(origins.map((o) => o.chainLabel))];
  if (names.length === 0) return 'other chains';
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The business's receiving account at NEAR Intents: permanent addresses on
 * other chains, the coins that have arrived there, and the move into the
 * Splash Wallet, approved with the passkey that opened it.
 */
export default function ReceivingAccount({ origins, onChanged }: { origins: NearOrigin[]; onChanged: () => void }) {
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<Balance | null>(null);
  const [txIds, setTxIds] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [declaration, setDeclaration] = useState(EMPTY_DECLARATION);
  const [kept, setKept] = useState(false);
  const [intentId, setIntentId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({});
  const [landed, setLanded] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [why, setWhy] = useState(false);
  const key = useRef<string | null>(null);
  const told = useRef(false);
  const closeLanded = useCallback(() => setLanded(null), []);
  const seeFailure = useCallback(() => { setFailed(false); setWhy(true); }, []);
  const closeWhy = useCallback(() => setWhy(false), []);

  const load = useCallback(async () => {
    const answer = await call<State>('/api/wallet/funding/receiving');
    if (!answer.ok || !answer.body) {
      setLoadError(errorText(answer, 'The receiving account could not be read just now.'));
      return;
    }
    setLoadError(null);
    setState(answer.body);
  }, []);

  useEffect(() => {
    let live = true;
    void call<State>('/api/wallet/funding/receiving').then((answer) => {
      if (!live) return;
      if (!answer.ok || !answer.body) setLoadError(errorText(answer, 'The receiving account could not be read just now.'));
      else setState(answer.body);
    });
    return () => { live = false; };
  }, []);

  function resetMove() {
    setMoving(null);
    setTxIds('');
    setQuote(null);
    setDeclaration(EMPTY_DECLARATION);
    setKept(false);
    setIntentId(null);
    setStatus({});
    setError(null);
    setFailed(false);
    setWhy(false);
    key.current = null;
    told.current = false;
  }

  async function askForKey() {
    setBusy(true);
    setError(null);
    const answer = await call('/api/wallet/funding/receiving/keys', { body: {} });
    setBusy(false);
    if (!answer.ok) setError(errorText(answer, 'Your passkey could not be asked for just now.'));
    void load();
  }

  /** Add or remove one passkey on the account with this owner's passkey, or withdraw a request. */
  async function changeKey(id: string, action: 'add' | 'remove' | 'withdraw') {
    setBusy(true);
    setError(null);
    const prepared = await call<{ sign?: PasskeySignRequest; withdrawn?: boolean }>(`/api/wallet/funding/receiving/keys/${encodeURIComponent(id)}`, { body: { action } });
    if (!prepared.ok || (!prepared.body?.sign && !prepared.body?.withdrawn)) {
      setBusy(false);
      setError(errorText(prepared, 'That could not be prepared. Nothing was changed.'));
      return;
    }
    if (prepared.body.sign) {
      let assertion;
      try {
        assertion = await askPasskey(prepared.body.sign);
      } catch (e) {
        setBusy(false);
        setError(e instanceof Error ? e.message : 'Your passkey could not be used here.');
        return;
      }
      if (!assertion) {
        setBusy(false);
        setError('The passkey was not used. Nothing was changed.');
        return;
      }
      const sent = await call(`/api/wallet/funding/receiving/keys/${encodeURIComponent(id)}`, { body: { assertion } });
      if (!sent.ok) setError(errorText(sent, 'The change was not made.'));
    }
    setBusy(false);
    void load();
  }

  async function open() {
    setBusy(true);
    setError(null);
    const proof = await call<PasskeySignRequest>('/api/wallet/funding/receiving/proof', { body: {} });
    if (!proof.ok || !proof.body?.payload) {
      setBusy(false);
      setError(errorText(proof, 'Your passkey could not be asked just now. Nothing was opened.'));
      return;
    }
    let assertion;
    try {
      assertion = await askPasskey(proof.body);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Your passkey could not be used here.');
      return;
    }
    if (!assertion) {
      setBusy(false);
      setError('The passkey was not used. Nothing was opened.');
      return;
    }
    const opened = await call<State>('/api/wallet/funding/receiving', { body: { payload: proof.body.payload, assertion } });
    setBusy(false);
    if (!opened.ok || !opened.body) {
      setError(errorText(opened, 'The receiving account was not opened.'));
      return;
    }
    setState(opened.body);
  }

  const arrivals = txIds.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
  const arrivalsValid = arrivals.length > 0 && arrivals.length <= 5 && arrivals.every((t) => TX.test(t)) && new Set(arrivals).size === arrivals.length;
  const ask = useCallback(() => ({ channel: 'swap', route: 'near_intents', sourceChain: moving?.chain, fromToken: moving?.token, fromReceiving: true, originTxIds: arrivals }), [moving, arrivals]);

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

  async function approve() {
    if (!quote) return;
    setBusy(true);
    setError(null);
    let id = intentId;
    if (!id) {
      key.current ??= newKey('move');
      const made = await call<{ intent?: { id: string }; quote?: Quote }>('/api/wallet/funding/intents', { key: key.current, body: { ...ask(), acceptedArrivesMinMinor: quote.arrivesMinMinor, declaration: declarationBody(declaration) } });
      if (!made.ok || !made.body?.intent) {
        setBusy(false);
        if (made.body?.quote) setQuote(made.body.quote);
        setError(errorText(made, 'The move was not started. Nothing left your receiving account.'));
        return;
      }
      id = made.body.intent.id;
      setIntentId(id);
    }
    const prepared = await call<{ sign?: PasskeySignRequest }>(`/api/wallet/funding/intents/${encodeURIComponent(id)}/near/move`, { body: {} });
    if (!prepared.ok || !prepared.body?.sign) {
      setBusy(false);
      setError(errorText(prepared, 'The move could not be prepared. Nothing left your receiving account.'));
      return;
    }
    let assertion;
    try {
      assertion = await askPasskey(prepared.body.sign);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Your passkey could not be used here.');
      return;
    }
    if (!assertion) {
      setBusy(false);
      setError('The passkey was not used. Nothing left your receiving account.');
      return;
    }
    const sent = await call<{ approved?: boolean }>(`/api/wallet/funding/intents/${encodeURIComponent(id)}/near/move`, { body: { assertion } });
    setBusy(false);
    if (!sent.ok || !sent.body?.approved) {
      setError(errorText(sent, 'The move was not sent. Look at it again before approving again.'));
      return;
    }
    setStatus({ stage: 'converting', move: { approved: true } });
  }

  // Follow an approved move until it ends. The server reads the route and, once it delivers, the chains.
  useEffect(() => {
    if (!intentId || !status.move?.approved || (status.stage && ENDED.includes(status.stage))) return;
    let live = true;
    const tick = async () => {
      const answer = await call<Status>(`/api/wallet/funding/intents/${encodeURIComponent(intentId)}/near`);
      if (!live || !answer.ok || !answer.body?.stage) return;
      const next = answer.body;
      setStatus(next);
      if (told.current) return;
      if (next.stage === 'arrived') {
        told.current = true;
        setLanded(`${formatUsdc(BigInt(next.deliveredOutMinor ?? quote?.arrivesMinMinor ?? '0'))} USDC`);
        onChanged();
        void load();
      } else if (next.stage === 'refunded' || next.stage === 'failed') {
        told.current = true;
        setFailed(true);
        void load();
      }
    };
    const timer = window.setInterval(() => void tick(), 8000);
    return () => { live = false; window.clearInterval(timer); };
  }, [intentId, status.stage, status.move?.approved, onChanged, load, quote]);

  if (loadError) return <div className="space-y-3"><Note tone="error">{loadError}</Note><QuietButton type="button" onClick={() => void load()}>Try again</QuietButton></div>;
  if (!state) return <Loading label="Reading your receiving account…" />;
  if (!state.enabled) return <Note tone="warn">The receiving account is not switched on for this server.</Note>;

  const header = (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="jw-h">Receiving account</p>
        <p className="jw-sub">NEAR Intents · coins from other chains</p>
      </div>
      <span className="jw-tag jw-tag-warn shrink-0">
        <KeyRound className="h-3.5 w-3.5" aria-hidden />Owners&rsquo; passkeys move it
      </span>
    </div>
  );

  // ── Not opened yet ──────────────────────────────────────────────────
  if (!state.account) {
    return (
      <div className="space-y-3 jw-panel">
        {header}
        <p className="jw-body">A set of addresses on {chainList(origins)} that are yours to keep. Send to them from a wallet you saved with Splashz, whenever you like. Money from an exchange, or from any other wallet, cannot be used until the wallet that sent it is saved and proven. What arrives waits in this account until you move it to your Splashz Wallet, where it becomes USDC.</p>
        <Note tone="warn">The receiving account is the business&rsquo;s own account at NEAR Intents, opened with your passkey. Money in it is outside your approval rules: any one owner&rsquo;s passkey on it can move it alone. Add every owner&rsquo;s passkey after you open it, so a lost one can be replaced. If every passkey on it is lost, nobody can move what is in it, Splashz included.</Note>
        {state.passkey?.enrolled ? null : <Note tone="error">Set up your passkey first, under your profile. The receiving account is opened with it.</Note>}
        {error ? <Note tone="error">{error}</Note> : null}
        <PrimaryButton type="button" disabled={busy || !state.passkey?.enrolled} onClick={() => void open()}>{busy ? 'Waiting for your passkey…' : 'Open with your passkey'}</PrimaryButton>
        <p className="jw-sub">Only an owner can open it. Signing to open it moves no money.</p>
      </div>
    );
  }

  const account = state.account;
  const holding = (account.balances ?? []).filter((b) => BigInt(b.amountIn) > 0n);

  // ── A move in progress or ended ─────────────────────────────────────
  if (moving && intentId && status.move?.approved) {
    const stage = status.stage ?? 'converting';
    const converted = ['delivered', 'checking', 'arrived'].includes(stage);
    const bad = stage === 'refunded' || stage === 'failed';
    const back = stage === 'refunded' ? moveRefundWords(status.refundCause ?? 'other', moving.token) : null;
    const rows: Array<{ label: string; detail: string; state: 'done' | 'now' | 'next' }> = [
      { label: `Moved ${coin(quote?.amountMinor ?? '0', moving.token, moving.decimals)} from your receiving account`, detail: 'Approved with your passkey.', state: 'done' },
      { label: 'Converted to USDC', detail: `At least ${formatUsdc(BigInt(quote?.arrivesMinMinor ?? '0'))} USDC, or your ${moving.token} goes back to your receiving account.`, state: converted ? 'done' : bad ? 'next' : 'now' },
      { label: 'Arrives in your Splashz Wallet', detail: 'On Sui, as USDC.', state: stage === 'checking' || stage === 'arrived' ? 'done' : stage === 'delivered' ? 'now' : 'next' },
      { label: 'Checked', detail: stage === 'checking' ? 'We check the wallet the money first came from. It is released when that wallet is one you have proven is yours, under Saved wallets. Until then it is held.' : 'We check the wallet the money first came from.', state: stage === 'arrived' ? 'done' : stage === 'checking' ? 'now' : 'next' },
    ];
    return (
      <div className="space-y-3 jw-panel" aria-live="polite">
        <div className={`flex items-center gap-3 ${stage === 'arrived' ? 'justify-between' : ''}`}>
          <p className="jw-h">{stage === 'arrived' ? 'It is in your Splashz Wallet' : bad ? 'It did not go through' : stage === 'checking' ? 'Arrived, being checked' : 'Moving to your Splashz Wallet'}</p>
          {stage === 'arrived' ? <SuccessMark /> : null}
        </div>
        {bad ? <Note tone="error">{back ? back.note : 'The route did not complete this move. Nothing arrived in your Splashz Wallet.'}</Note> : null}
        <ol className="divide-y divide-[var(--mint-slab)]">
          {rows.map((r) => (
            <li key={r.label} className="flex items-start gap-3 py-2.5">
              <span className={`jw-dot ${r.state === 'done' ? 'jw-dot-done' : r.state === 'now' ? 'jw-dot-now' : 'jw-dot-next'}`} aria-hidden>
                {r.state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <Clock3 className="h-3.5 w-3.5" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[var(--ink-outline)]">{r.label}<span className="sr-only">: {r.state === 'done' ? 'done' : r.state === 'now' ? 'in progress' : 'not started'}</span></span>
                <span className="block jw-sub">{r.detail}</span>
              </span>
            </li>
          ))}
        </ol>
        <QuietButton type="button" onClick={resetMove}>Back to the receiving account</QuietButton>
        <SuccessToast open={landed !== null} title="Moved to your Splashz Wallet" line="In your Splashz Wallet, ready to pay with." amount={landed ?? ''} onClose={closeLanded} />
        <FailToast open={failed} line={back ? back.toast : 'This move did not complete.'} amount={coin(quote?.amountMinor ?? '0', moving.token, moving.decimals)} onRetry={resetMove} onSee={seeFailure} />
        <FailDetail
          open={why}
          lead={back ? back.lead : 'The route did not complete this move. Nothing arrived in your Splashz Wallet.'}
          rows={[
            { label: 'You moved', value: coin(quote?.amountMinor ?? '0', moving.token, moving.decimals), mono: true },
            { label: 'You accepted at least', value: `${formatUsdc(BigInt(quote?.arrivesMinMinor ?? '0'))} USDC`, mono: true },
            { label: 'Your money now', value: stage === 'refunded' ? 'Back in your receiving account' : 'Not in your Splashz Wallet' },
            { label: 'Charged by Splashz', value: 'Nothing' },
          ]}
          onClose={closeWhy}
          onRetry={resetMove}
        />
      </div>
    );
  }

  // ── Moving: name the arrival, see the price, declare, approve ───────
  if (moving) {
    const seconds = quote?.detail?.timeEstimateSeconds;
    return (
      <div className="space-y-3 jw-panel">
        <p className="jw-h">Move {moving.label} to your Splashz Wallet</p>
        <p className="jw-sub">{moving.token === 'USDC' ? 'It arrives as USDC on Sui.' : `${moving.token} becomes USDC on the way.`} You see what arrives before you approve.</p>
        <Field label={`The ${CHAIN_NAME[moving.chain] ?? 'other chain'} transaction that paid your receiving address`} hint="Copy it from the wallet that sent it. We read it from the chain to see which wallet paid. Up to 5, separated by spaces. Each one can be moved once." htmlFor="ra-tx">
          <TextInput id="ra-tx" value={txIds} onChange={(e) => { setTxIds(e.target.value); setQuote(null); }} mono spellCheck={false} autoComplete="off" />
        </Field>
        {quote ? (
          <div className="jw-quote text-[15px]" aria-live="polite">
            <ul className="space-y-1.5 text-sm">
              <li className="flex justify-between gap-3"><span>You move</span><span className="font-mono">{coin(quote.amountMinor, moving.token, moving.decimals)}</span></li>
              {quote.detail?.estimatedOutMinor ? <li className="flex justify-between gap-3"><span>You get about</span><span className="font-mono">{formatUsdc(BigInt(quote.detail.estimatedOutMinor))} USDC</span></li> : null}
              <li className="flex justify-between gap-3 font-semibold text-[var(--ink-outline)]"><span>You get at least</span><span className="font-mono">{formatUsdc(BigInt(quote.arrivesMinMinor))} USDC</span></li>
            </ul>
            {/* The coin is already in the receiving account: nothing is sent on its chain, so there is no network-fee line of the payer's. */}
            <FeeLines lines={topUpFeeLines(quote, { token: moving.token, decimals: moving.decimals, chainLabel: CHAIN_NAME[moving.chain] ?? 'its chain', kind: moving.priceExposed ? 'volatile' : 'stable' }, { originGas: false })} />
            {quote.detail?.payer ? <p className="mt-2 text-sm">Sent from <span className="font-mono">{quote.detail.payer.slice(0, 6)}…{quote.detail.payer.slice(-4)}</span>, read from the chain.</p> : null}
            <p className="mt-2 text-[13px] text-[var(--ink-body)]">The route takes its cost out of the amount.{typeof seconds === 'number' ? ` Takes about ${seconds < 90 ? `${Math.round(seconds)} seconds` : `${Math.round(seconds / 60)} minutes`}.` : ''}</p>
          </div>
        ) : null}
        {quote ? <DeclarationFields id="ra-decl" business={null} value={declaration} onChange={setDeclaration} /> : null}
        {kept ? <Note>Kept in your receiving account. Money here is outside your approval rules. Any one owner&rsquo;s passkey on it can move it, and it is held through NEAR Intents, not in your Sui wallet. Payments only go out from your Splashz Wallet.</Note> : null}
        {error ? <Note tone="error">{error}</Note> : null}
        <div className="flex flex-wrap gap-2">
          {quote ? (
            <>
              <PrimaryButton type="button" disabled={busy || !declarationReady(declaration)} onClick={() => void approve()}>{busy ? 'Waiting for your passkey…' : 'Approve with your passkey'}</PrimaryButton>
              <QuietButton type="button" onClick={() => { setKept(true); setQuote(null); }}>Keep it there for now</QuietButton>
            </>
          ) : (
            <>
              <PrimaryButton type="button" disabled={busy || !arrivalsValid} onClick={() => void showQuote()}>{busy ? 'Reading the chain…' : 'Get a price'}</PrimaryButton>
              <QuietButton type="button" onClick={resetMove}>Back</QuietButton>
            </>
          )}
        </div>
      </div>
    );
  }

  // ── The account: addresses and what is in it ───────────────────────
  return (
    <div className="space-y-4 jw-panel">
      {header}
      <div>
        <p className="jw-h">Your receiving addresses</p>
        <p className="jw-sub">These are yours to keep. Send to them from a wallet you saved with Splashz, not straight from an exchange.</p>
        <ul className="mt-2 divide-y divide-[var(--mint-slab)]">
          {account.addresses.map((a) => (
            <li key={a.chain} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <span className="w-20 shrink-0 text-sm font-semibold text-[var(--ink-outline)]">{a.chainLabel}</span>
              <span className="min-w-0 flex-1"><Address value={a.address} /><span className="block jw-sub">{a.coins.join(', ')} only</span></span>
              <CopyButton value={a.address} label={`Copy the ${a.chainLabel} address`} />
            </li>
          ))}
        </ul>
        <Note tone="warn">Send each coin on its own chain, and only the coins listed. A coin sent to the wrong chain&rsquo;s address can be lost.</Note>
      </div>
      <div>
        <p className="jw-h">In your receiving account</p>
        {account.balances === null ? <p className="jw-sub">NEAR Intents could not be read just now. Look again in a moment.</p> : holding.length === 0 ? (
          <p className="jw-sub">Nothing yet. Money sent to the addresses above appears here.</p>
        ) : (
          <ul className="mt-1 divide-y divide-[var(--mint-slab)]">
            {holding.map((b) => (
              <li key={b.origin} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="text-sm text-[var(--ink-text)]">{b.label}<span className="ml-2 font-mono font-semibold text-[var(--ink-outline)]">{coin(b.amountIn, b.token, b.decimals)}</span>{b.priceExposed ? <span className="mt-0.5 block text-[13px] font-semibold text-[var(--warn-ink)]">Price moves: its USDC value changes until you move it in.</span> : null}</span>
                {account.yours && origins.some((o) => o.id === b.origin) ? <PrimaryButton type="button" onClick={() => { resetMove(); setMoving(b); }}>Move to Splashz Wallet</PrimaryButton> : null}
              </li>
            ))}
          </ul>
        )}
        {holding.length > 0 && !account.yours ? <p className="mt-1 text-[13px] text-[var(--ink-body)]">Only the person whose passkey opened the receiving account can move money out of it.</p> : null}
      </div>
      <KeysSection keys={account.keys} busy={busy} onAsk={() => void askForKey()} onChange={(id, action) => void changeKey(id, action)} />
      {error ? <Note tone="error">{error}</Note> : null}
      <Note>Money here is outside your approval rules. Any one owner&rsquo;s passkey on it can move it, and it is held through NEAR Intents, not in your Sui wallet. Payments only go out from your Splashz Wallet.</Note>
      <QuietButton type="button" onClick={() => void load()}>Look again</QuietButton>
    </div>
  );
}

/**
 * Who can move money out of the receiving account: the owners' passkeys on
 * it. Any one of them can move it alone, so the list is short and a key that
 * should not be there is said plainly.
 */
function KeysSection({ keys, busy, onAsk, onChange }: { keys: Keys; busy: boolean; onAsk: () => void; onChange: (id: string, action: 'add' | 'remove' | 'withdraw') => void }) {
  const stale = keys.keys.filter((k) => k.status === 'active' && k.problem);
  return (
    <div>
      <p className="jw-h">Who can move this money</p>
      <p className="jw-sub">Each owner&rsquo;s passkey. Any one of them can move it alone.</p>
      {stale.map((k) => (
        <Note key={`stale-${k.id}`} tone="error">{k.name} {PROBLEM[k.problem as KeyProblem]}, but their passkey can still move this money outside Splashz. Remove it.</Note>
      ))}
      <ul className="mt-2 divide-y divide-[var(--mint-slab)]">
        {keys.keys.map((k) => {
          const moving = k.change && k.change.sent;
          const canApprove = keys.relay && keys.you.signer && !moving;
          return (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5">
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[var(--ink-outline)]">{k.name}{k.you ? <span className="ml-1.5 font-normal text-[var(--ink-body)]">(you)</span> : null}</span>
                <span className="block jw-sub">
                  {moving ? (k.change?.action === 'add' ? 'Being added…' : 'Being removed…') : k.status === 'requested' ? 'Asked to be added' : k.problem ? 'Should be removed' : 'Can move this money'}
                  {k.title ? ` · ${k.title}` : ''}
                </span>
                {k.change?.failure && !moving ? <span className="block text-[13px] text-[var(--error)]">{k.change.failure}</span> : null}
              </span>
              <span className="flex flex-wrap gap-2">
                {k.status === 'requested' && canApprove && !k.you ? <PrimaryButton type="button" disabled={busy} onClick={() => onChange(k.id, 'add')}>Approve with your passkey</PrimaryButton> : null}
                {k.status === 'requested' && (k.you || keys.you.owner) && !moving ? <QuietButton type="button" disabled={busy} onClick={() => onChange(k.id, 'withdraw')}>Withdraw</QuietButton> : null}
                {k.status === 'active' && canApprove && (k.problem || keys.signers > 1) ? (
                  k.problem
                    ? <PrimaryButton type="button" disabled={busy} onClick={() => onChange(k.id, 'remove')}>Remove with your passkey</PrimaryButton>
                    : <QuietButton type="button" disabled={busy} onClick={() => onChange(k.id, 'remove')}>Remove</QuietButton>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {keys.you.canAsk ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <PrimaryButton type="button" disabled={busy} onClick={onAsk}>Add my passkey</PrimaryButton>
          <span className="text-[13px] text-[var(--ink-body)]">An owner whose passkey is already on it approves.</span>
        </div>
      ) : null}
      {keys.you.asked ? <p className="mt-2 text-[13px] text-[var(--ink-body)]">Waiting for an owner whose passkey is on it to approve yours.</p> : null}
      {keys.signers <= 1 ? <Note tone="warn">Only one passkey can move this money. If it is lost, nobody can move what is in it, Splashz included. Ask another owner to add theirs.</Note> : null}
      {!keys.relay ? <Note>Adding or removing a passkey is not set up on this server yet.</Note> : null}
      <p className="mt-2 text-[13px] text-[var(--ink-body)]">Keep your passkey saved to your Apple or Google account (iCloud Keychain or Google Password Manager). Then a lost or broken phone does not lose it.</p>
    </div>
  );
}
