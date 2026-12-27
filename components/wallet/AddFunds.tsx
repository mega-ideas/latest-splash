'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react';
import Image from 'next/image';
import { ArrowLeftRight, Clock3, ExternalLink, Landmark } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, Segmented, SelectInput, TextInput } from '@/components/transfer/ui';
import { isEvmBurnChain } from '@/lib/funding/cctp-evm-burn';
import { formatUsdc } from '@/lib/fees/copy';
import AddressQr from './AddressQr';
import CctpTopUp, { type CctpBurnPlan } from './CctpTopUp';
import FromSavedWallet, { provenOf, type ProvenSavedWallet } from './FromSavedWallet';
import NearTopUp from './NearTopUp';
import ReceivingAccount from './ReceivingAccount';
import { DeclarationFields, EMPTY_DECLARATION, declarationBody, declarationReady } from './FundingDeclaration';
import { Address, BackButton, BackToWallet, Card, CopyButton, Note, Pill, Stepper, newKey, type FlowStage } from './parts';
import { FailDetail, FailToast, SuccessMark, SuccessToast } from './SuccessToast';
import type { FundingOptions } from './types';

type Channel = 'provider' | 'wallet' | 'cctp' | 'near';
type QuoteLine = { payee: string; label: string; amountMinor: string };
type FundingQuote = { arrivesMinMinor: string; lines: QuoteLine[]; expiresAt: string | null; sandbox: boolean; detail?: { wait?: string; burn?: CctpBurnPlan | null } | null };
type Intent = {
  id: string;
  status: string;
  channel?: string;
  sourceChain?: string | null;
  amountMinor?: string;
  quote?: FundingQuote | null;
  destination: string;
  instructions: { kind?: string; next?: { kind?: string; url?: string; reference?: string; note?: string }; sandbox?: boolean } | null;
  progress?: { expectedMinMinor: string; clearedMinor: string; heldMinor: string };
};

const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
const DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
const DONE = ['arrived', 'failed', 'expired', 'cancelled'];

/** A link the partner gave us is followed only if it is https, or a path on this site. */
function safeLink(url: string | undefined): string | null {
  if (!url) return null;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Add funds (v2 brief 4.3, 5.5): one interface, many providers. Every way in
 * delivers to the business wallet the business account names on chain; the
 * page never names the destination. The quote is shown first, and a top-up
 * is made only at a quote the person saw (`acceptedArrivesMinMinor`).
 * Anything that arrives is screened; held money is not spent.
 *
 * Money from a wallet comes only from one the business saved and proved is its
 * own (0106), so that is asked first, and the server asks it again.
 */
export default function AddFunds({ funding, canAdd, owner = false, onChanged }: { funding: FundingOptions; canAdd: boolean; /** Only an owner saves a wallet. */ owner?: boolean; onChanged: () => void }) {
  const providers = funding.channels.provider;
  // A Sui wallet first: it is the way in that needs nothing set up (Jade, 19 Dec 2026).
  // `?way=card` (the dashboard's card button) opens Bank or card directly, when a partner is offered.
  const cardFirst = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('way') === 'card' && providers.some((p) => p.available);
  const [channel, setChannel] = useState<Channel>(() => (cardFirst() ? 'provider' : 'wallet'));
  // Step 1 picks the way in; step 2 is that way's own form or address; step 3 is the money arriving (Jade, 19 Dec 2026).
  const [step, setStep] = useState<'source' | 'send'>(() => (cardFirst() ? 'send' : 'source'));
  const [stage, setStage] = useState<FlowStage>('send');
  const [nearWay, setNearWay] = useState<'once' | 'keep'>('once');
  // Transak first when this server offers it: it needs no card or bank account saved in Splash.
  const [providerId, setProviderId] = useState(providers.find((p) => p.id === CHECKOUT_PARTNER && p.available)?.id ?? providers.find((p) => p.available)?.id ?? providers[0]?.id ?? '');
  const provider = providers.find((p) => p.id === providerId) ?? null;
  // A partner with its own checkout takes the payment details itself, so no saved source is chosen here.
  const checkout = providerId === CHECKOUT_PARTNER;
  const [method, setMethod] = useState<'bank' | 'card'>('bank');
  const [sourceId, setSourceId] = useState('');
  const [chain, setChain] = useState(funding.channels.cctp.chains.find((c) => isEvmBurnChain(c.chain))?.chain ?? '');
  const [speed, setSpeed] = useState<'standard' | 'fast'>('standard');
  const [evmWalletId, setEvmWalletId] = useState('');
  // The saved wallet the open top-up was made for: choosing another one starts over.
  const [sentFrom, setSentFrom] = useState<ProvenSavedWallet | null>(null);
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<FundingQuote | null>(null);
  const [intent, setIntent] = useState<Intent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [declaration, setDeclaration] = useState(EMPTY_DECLARATION);
  const [landed, setLanded] = useState<string | null>(null);
  const closeLanded = useCallback(() => setLanded(null), []);
  const [failed, setFailed] = useState(false);
  const [why, setWhy] = useState(false);
  const seeFailure = useCallback(() => { setFailed(false); setWhy(true); }, []);
  const closeWhy = useCallback(() => setWhy(false), []);
  const failTold = useRef(false);
  // Chains Splash can follow from start to finish. USDC from Solana comes through the receiving account instead (Sky, 19 Dec 2026).
  const cctpChains = funding.channels.cctp.chains.filter((c) => isEvmBurnChain(c.chain));
  // One key per attempt: a retry after a dropped answer is the same top-up, never a second one.
  const key = useRef<string | null>(null);
  const arrived = useRef(false);

  const sourcesOfKind = funding.sources.filter((s) => s.status === 'verified' && s.kind === (method === 'card' ? 'card' : 'bank_account'));
  const valid = AMOUNT.test(amount.trim()) && Number(amount) > 0;
  // USDC on another chain is sent from here; IDRX is changed in it on Base, and MYRC on Arbitrum. One proof covers every chain like Ethereum.
  const evmWallets = provenOf(funding.sources, 'EVM');
  const evmWallet = evmWallets.find((w) => w.id === evmWalletId) ?? evmWallets[0] ?? null;
  const evmSourceId = evmWallet?.id ?? '';

  const route = (): Record<string, string> => {
    if (channel === 'provider') return checkout ? { channel, provider: providerId, method: 'card' } : { channel, provider: providerId, method, ...(sourceId ? { sourceId } : {}) };
    if (channel === 'cctp') return { channel, asset: 'USDC', sourceChain: chain, speed, sourceId: evmSourceId };
    return { channel, asset: 'USDC' };
  };

  const poll = useCallback(
    async (id: string) => {
      const answer = await call<{ intent?: Intent }>(`/api/wallet/funding/intents/${encodeURIComponent(id)}`);
      if (!answer.body?.intent) return;
      setIntent(answer.body.intent);
      if (answer.body.intent.status === 'arrived' && !arrived.current) {
        arrived.current = true;
        const got = answer.body.intent.progress?.clearedMinor ?? answer.body.intent.amountMinor;
        if (got) setLanded(`${formatUsdc(BigInt(got))} USDC`);
        onChanged();
      }
      if (['failed', 'expired'].includes(answer.body.intent.status) && !failTold.current) {
        failTold.current = true;
        setFailed(true);
      }
    },
    [onChanged],
  );

  useEffect(() => {
    if (!intent || DONE.includes(intent.status)) return;
    const timer = window.setInterval(() => void poll(intent.id), 5000);
    return () => window.clearInterval(timer);
  }, [intent, poll]);

  function reset() {
    setQuote(null);
    setIntent(null);
    setSentFrom(null);
    setError(null);
    key.current = null;
    arrived.current = false;
    failTold.current = false;
    setFailed(false);
    setWhy(false);
    setStage('send');
  }

  /** On to the chosen way's own step. The browser remembers it, so its Back goes to the list of ways first and not out of Add funds. */
  function openWay() {
    window.history.pushState({ addFundsWay: true }, '');
    setStep('send');
  }

  /** Back to step 1: the way in can be changed until something has been started. */
  function changeWay() {
    if (window.history.state?.addFundsWay) window.history.back();
    reset();
    setStep('source');
  }

  async function showQuote() {
    setBusy(true);
    setError(null);
    const answer = await call<{ quote?: FundingQuote }>('/api/wallet/funding/quotes', { body: { ...route(), amount: amount.trim() } });
    setBusy(false);
    if (!answer.ok || !answer.body?.quote) {
      setQuote(null);
      setError(errorText(answer, 'There is no quote for that right now.'));
      return;
    }
    setQuote(answer.body.quote);
    if (!key.current) key.current = newKey('top');
  }

  async function start() {
    if (!quote || !key.current) return;
    setBusy(true);
    setError(null);
    const answer = await call<{ intent?: Intent; quote?: FundingQuote }>('/api/wallet/funding/intents', { key: key.current, body: { ...route(), amount: amount.trim(), acceptedArrivesMinMinor: quote.arrivesMinMinor, declaration: declarationBody(declaration) } });
    setBusy(false);
    if (!answer.ok || !answer.body?.intent) {
      // A worse quote than the one shown comes back to look at; nothing was made.
      if (answer.body?.quote) setQuote(answer.body.quote);
      setError(errorText(answer, 'The top-up was not started. Nothing was charged.'));
      return;
    }
    setIntent(answer.body.intent);
    setSentFrom(channel === 'cctp' ? evmWallet : null);
    onChanged();
  }

  const noSource = channel === 'provider' && !checkout && sourcesOfKind.length === 0;
  // The stage of a top-up this card follows itself (another chain, bank or card); the NEAR and Sui wallet forms tell theirs.
  const ownStage: FlowStage = intent?.status === 'arrived' ? 'arrived' : intent ? 'arriving' : 'send';
  const shown: FlowStage = channel === 'cctp' || channel === 'provider' ? ownStage : stage;
  const at = step === 'source' ? 0 : shown === 'arrived' ? 3 : shown === 'arriving' ? 2 : 1;
  const chosen = WAY_TITLE[channel];
  const canChange = step === 'send' && at <= 1;
  const browserBack = useEffectEvent(() => {
    if (!canChange || window.history.state?.addFundsWay) return;
    reset();
    setStep('source');
  });
  useEffect(() => {
    const back = () => browserBack();
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  return (
    <div className="space-y-4">
    {canChange ? <BackButton onClick={changeWay}>Back to all methods</BackButton> : <BackToWallet />}
    <Card id="top-up" title="Add funds" unfolded>
      {!canAdd ? <Note tone="warn">Viewers cannot add funds. Ask an owner.</Note> : (
        <div className="space-y-4">
          <Stepper steps={['Source', 'Send', 'Arrives']} at={at} label="Add funds steps" />
          {step === 'source' ? (
            <>
              <p className="jw-body">Choose how the money comes in. Everything lands as USDC on Sui, and any route&rsquo;s fee is shown before you send.</p>
              <WaysIn funding={funding} cctpLabels={cctpChains.map((c) => c.label)} value={channel} onChange={(c) => { setChannel(c); reset(); }} />
              <Note>Is the money at an exchange? Withdraw it to your own saved wallet first, then send it from that wallet. Money sent here straight from an exchange is held.</Note>
              <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--mint-well)] pt-4">
                <PrimaryButton type="button" onClick={openWay}>Continue</PrimaryButton>
              </div>
            </>
          ) : (
          <>
          <div className="jw-method">
            <p className="jw-small">Adding money by</p>
            <h3 className="jw-method-name">{chosen}</h3>
            {canChange ? <QuietButton type="button" onClick={changeWay}><ArrowLeftRight className="h-4 w-4" aria-hidden="true" />Change method</QuietButton> : null}
          </div>
          {channel === 'wallet' ? <WalletDeposit funding={funding} owner={owner} onChanged={onChanged} onStage={setStage} /> : channel === 'near' ? (
            <div className="space-y-3">
              {funding.channels.receiving?.enabled ? (
                <Segmented
                  label="Which address"
                  value={nearWay}
                  onChange={setNearWay}
                  options={[{ value: 'once', label: 'One payment' }, { value: 'keep', label: 'Receiving account' }]}
                />
              ) : null}
              {nearWay === 'keep' && funding.channels.receiving?.enabled
                ? <ReceivingAccount origins={funding.channels.near?.origins ?? []} onChanged={onChanged} />
                : <NearTopUp origins={funding.channels.near?.origins ?? []} idrx={funding.channels.idrx?.enabled === true} myrc={funding.channels.myrc?.enabled === true} wallets={evmWallets} sources={funding.sources} owner={owner} onChanged={onChanged} onStage={setStage} />}
            </div>
          ) : (
            <div className="space-y-3">
              {channel === 'provider' && checkout ? (
                <div className="space-y-3">
                  {providers.filter((p) => p.available).length > 1 ? (
                    <Field label="Funding partner" htmlFor="af-provider">
                      <SelectInput id="af-provider" value={providerId} onChange={(e) => { setProviderId(e.target.value); reset(); }}>
                        {providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? '' : ' (not available)'}</option>)}
                      </SelectInput>
                    </Field>
                  ) : null}
                  <p className="jw-body">You pay in your own currency by card, bank transfer or a local method, in {named(provider?.label) ? `${provider?.label}’s` : 'the partner’s'} own window. The USDC goes straight to your Splashz Wallet.</p>
                </div>
              ) : channel === 'provider' ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Funding partner" htmlFor="af-provider">
                    <SelectInput id="af-provider" value={providerId} onChange={(e) => { setProviderId(e.target.value); reset(); }}>
                      {providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? '' : ' (not available)'}</option>)}
                    </SelectInput>
                  </Field>
                  <Field label="Pay by" htmlFor="af-method">
                    <SelectInput id="af-method" value={method} onChange={(e) => { setMethod(e.target.value as 'bank' | 'card'); setSourceId(''); reset(); }}>
                      <option value="bank">Bank transfer</option>
                      <option value="card">Card</option>
                    </SelectInput>
                  </Field>
                  <Field label="From your source" htmlFor="af-source">
                    <SelectInput id="af-source" value={sourceId} onChange={(e) => { setSourceId(e.target.value); reset(); }}>
                      <option value="">Choose a verified source</option>
                      {sourcesOfKind.map((s) => <option key={s.id} value={s.id}>{s.label}{s.last4 ? ` ••${s.last4}` : ''}</option>)}
                    </SelectInput>
                  </Field>
                </div>
              ) : (
                <>
                {intent ? null : <FromSavedWallet family="EVM" network="Ethereum" sources={funding.sources} value={evmWallet} owner={owner} onChange={(w) => { setEvmWalletId(w.id); reset(); }} onChanged={onChanged} />}
                {evmWallet ? <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Send on" htmlFor="af-chain">
                    <SelectInput id="af-chain" value={chain} onChange={(e) => { setChain(e.target.value); reset(); }}>
                      {cctpChains.map((c) => <option key={c.chain} value={c.chain}>{c.label}</option>)}
                    </SelectInput>
                  </Field>
                  <Field label="Speed" htmlFor="af-speed">
                    <SelectInput id="af-speed" value={speed} onChange={(e) => { setSpeed(e.target.value as 'standard' | 'fast'); reset(); }}>
                      <option value="standard">Standard</option>
                      {funding.channels.cctp.chains.find((c) => c.chain === chain)?.fast ? <option value="fast">Fast (Circle charges a fee)</option> : null}
                    </SelectInput>
                  </Field>
                </div> : null}
                </>
              )}
              {channel === 'provider' && provider && !provider.available ? <Note tone="warn">{provider.reason ?? 'This partner is not available.'}</Note> : null}
              {noSource ? <Note tone="warn">Add and verify {method === 'card' ? 'a card' : 'a bank account in your company’s name'} under Bank accounts and cards in Wallet first. Money from an unverified one is held.</Note> : null}
              {channel === 'cctp' && !intent && !evmWallet ? null : !intent ? (
                <>
                  <Field label="Amount to arrive" hint="USDC" htmlFor="af-amount">
                    <TextInput id="af-amount" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setQuote(null); if (!intent) key.current = null; }} inputMode="decimal" mono placeholder="1,000.00" autoComplete="off" />
                  </Field>
                  {quote ? (
                    <div className="jw-quote text-[15px]" aria-live="polite">
                      <p className="jw-h text-lg">At least {formatUsdc(BigInt(quote.arrivesMinMinor))} USDC arrives</p>
                      {quote.lines.length > 0 ? (
                        <ul className="mt-2 space-y-1.5 text-sm">
                          {quote.lines.map((l, i) => <li key={`${l.label}-${i}`} className="flex justify-between gap-3"><span>{l.label}</span><span className="font-mono">{formatUsdc(BigInt(l.amountMinor))} USDC</span></li>)}
                        </ul>
                      ) : null}
                      <p className="mt-2 jw-sub">Any fee here is the {channel === 'cctp' ? 'network’s' : 'funding partner’s'} own. Splashz adds none to a top-up.{checkout ? ' This is an estimate: the partner shows the final price in your currency before you pay.' : ''}{quote.sandbox ? (checkout ? ' Test mode: no real money moves.' : ' This quote is from a sandbox.') : ''}</p>
                    </div>
                  ) : null}
                  {quote ? <DeclarationFields id="af-decl" business={null} value={declaration} onChange={setDeclaration} /> : null}
                  {error ? <Note tone="error">{error}</Note> : null}
                  <div className="flex flex-wrap gap-2">
                    {quote ? (
                      <>
                        <PrimaryButton type="button" disabled={busy || !declarationReady(declaration)} onClick={() => void start()}>{busy ? 'Starting…' : 'Start this top-up'}</PrimaryButton>
                        <QuietButton type="button" onClick={() => setQuote(null)}>Change</QuietButton>
                      </>
                    ) : (
                      <PrimaryButton type="button" disabled={busy || !valid || noSource || (channel === 'provider' && (!provider?.available || (!checkout && !sourceId)))} onClick={() => void showQuote()}>{busy ? 'Getting the quote…' : 'Get a quote'}</PrimaryButton>
                    )}
                  </div>
                </>
              ) : intent.channel === 'cctp' && intent.quote?.detail?.burn && intent.status !== 'arrived' ? (
                <>
                  <CctpTopUp
                    intentId={intent.id}
                    destination={intent.destination}
                    chainLabel={funding.channels.cctp.chains.find((c) => c.chain === intent.sourceChain)?.label ?? 'the other chain'}
                    wait={intent.quote.detail.wait ?? null}
                    burn={intent.quote.detail.burn}
                    from={sentFrom && evmWallets.some((w) => w.id === sentFrom.id) ? sentFrom : null}
                    onArrived={() => void poll(intent.id)}
                  />
                  <QuietButton type="button" onClick={reset}>Start over</QuietButton>
                </>
              ) : (
                <IntentProgress intent={intent} onAnother={reset} checkoutLabel={checkout ? provider?.label ?? null : null} />
              )}
            </div>
          )}
          </>
          )}
        </div>
      )}
      <SuccessToast open={landed !== null} title="Top-up successful" line="In your Splashz Wallet, ready to pay with." amount={landed ?? ''} onClose={closeLanded} />
      <FailToast open={failed} line="This top-up did not complete. Nothing was taken from your wallet here." onRetry={reset} onSee={seeFailure} />
      <FailDetail
        open={why}
        lead={intent?.status === 'expired' ? 'This top-up ran out of time before any money arrived for it. Nothing was taken.' : 'This top-up was stopped before it completed. Nothing arrived in your Splashz Wallet for it.'}
        rows={[
          { label: 'Top-up', value: intent?.amountMinor ? `${formatUsdc(BigInt(intent.amountMinor))} USDC` : 'Not set', mono: true },
          { label: 'Sent from', value: intent?.channel === 'cctp' ? (funding.channels.cctp.chains.find((c) => c.chain === intent.sourceChain)?.label ?? 'Another chain') : 'Bank or card' },
          { label: 'Ended as', value: intent?.status === 'expired' ? 'Ran out of time' : 'Did not complete' },
          { label: 'Arrived so far', value: `${formatUsdc(BigInt(intent?.progress?.clearedMinor ?? '0'))} USDC`, mono: true },
          { label: 'Charged by Splashz', value: 'Nothing' },
        ]}
        onClose={closeWhy}
        onRetry={reset}
      />
    </Card>
    </div>
  );
}

type Way = { value: Channel; title: string; line: string; logos: string[]; off: boolean };

/** Each way's name, said the same on its card and on its step. */
/** The partner with its own checkout window (lib/funding/transak.ts). Test servers only: never offered on a live server. */
const CHECKOUT_PARTNER = 'transak';

/** A partner label is its name only once signed (lib/partners/signed-partners.ts); until then it is a role such as "a card and bank funding partner". */
function named(label: string | null | undefined): label is string {
  return Boolean(label) && !/^an? /.test(label as string);
}

const WAY_TITLE: Record<Channel, string> = { wallet: 'Sui wallet', cctp: 'Another chain', near: 'Other coins', provider: 'Bank or card' };

/**
 * The ways in as one card each (Jade). A radio group: one is chosen, arrow
 * keys move between them, and a way that is not open (Bank or card with no
 * partner available) says Coming and cannot be chosen. Every line is read
 * from what the server offers, never written in twice.
 */
function WaysIn({ funding, cctpLabels, value, onChange }: { funding: FundingOptions; cctpLabels: string[]; value: Channel; onChange: (c: Channel) => void }) {
  const nearLabels = Array.from(new Set([...(funding.channels.near?.origins ?? []).map((o) => o.label), ...(funding.channels.idrx?.enabled ? ['IDRX on Base'] : []), ...(funding.channels.myrc?.enabled ? ['MYRC on Arbitrum'] : [])]));
  const nearLogos = ['/jade/coin-tron.png', '/jade/logo-solana.png', ...((funding.channels.near?.origins ?? []).some((o) => o.chain === 'BASE') ? ['/jade/logo-base.png'] : [])];
  const providerOpen = funding.channels.provider.some((p) => p.available);
  const checkoutOpen = funding.channels.provider.some((p) => p.id === CHECKOUT_PARTNER && p.available);
  const ways: Way[] = [
    { value: 'wallet', title: WAY_TITLE.wallet, line: 'USDC on Sui, from your saved Sui wallet.', logos: ['/jade/logo-sui.png'], off: false },
    { value: 'cctp', title: WAY_TITLE.cctp, line: cctpLabels.length > 0 ? `USDC on ${cctpLabels.join(', ')}, moved by Circle.` : 'USDC on another chain, moved by Circle.', logos: ['/jade/coin-eth.png', '/jade/logo-base.png', '/jade/logo-arbitrum.png'], off: cctpLabels.length === 0 },
    ...(funding.channels.near?.enabled ? [{ value: 'near' as const, title: WAY_TITLE.near, line: nearLabels.length > 0 ? `${nearLabels.join(', ')}. Turned into USDC on the way in.` : 'Turned into USDC on the way in.', logos: nearLogos, off: false }] : []),
    { value: 'provider', title: WAY_TITLE.provider, line: checkoutOpen ? 'Card, bank transfer or a local method, in your own currency.' : 'Through a funding partner.', logos: [], off: !providerOpen },
  ];
  const open = ways.filter((w) => !w.off);
  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step || open.length === 0) return;
    event.preventDefault();
    const at = open.findIndex((w) => w.value === value);
    const next = open[(at + step + open.length) % open.length];
    onChange(next.value);
    document.getElementById(`way-${next.value}`)?.focus();
  }
  return (
    <div role="radiogroup" aria-label="How to add funds" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {ways.map((w) => {
        const chosen = w.value === value;
        return (
          <button
            key={w.value}
            id={`way-${w.value}`}
            type="button"
            role="radio"
            aria-checked={chosen}
            aria-disabled={w.off}
            tabIndex={chosen ? 0 : -1}
            onClick={() => { if (!w.off) onChange(w.value); }}
            onKeyDown={move}
            className="jade-choice min-h-11"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center">
                {w.logos.length > 0
                  ? w.logos.map((src) => <Image key={src} src={src} alt="" width={24} height={24} className="-mr-1.5 rounded-full border-2 border-white" />)
                  : <Landmark className="h-6 w-6 text-[var(--ink-faint)]" aria-hidden="true" />}
              </span>
              {w.off ? <Pill tone="wait">Coming</Pill> : null}
            </span>
            <span className="text-base font-extrabold text-[var(--ink-outline)]">{w.title}</span>
            <span className="jw-sub">{w.line}</span>
          </button>
        );
      })}
    </div>
  );
}

function IntentProgress({ intent, onAnother, checkoutLabel = null }: { intent: Intent; onAnother: () => void; checkoutLabel?: string | null }) {
  const done = intent.status === 'arrived';
  const dead = ['failed', 'expired', 'cancelled'].includes(intent.status);
  const next = intent.instructions?.next;
  const link = next?.kind === 'redirect' ? safeLink(next.url) : null;
  return (
    <div className="space-y-3 jw-panel" aria-live="polite">
      <div className={`flex items-center gap-3 ${done ? 'flex-row-reverse justify-between' : ''}`}>
        {done ? <SuccessMark /> : (
          <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${dead ? 'bg-[var(--error-bg)] text-[var(--error)]' : 'bg-[var(--warn-bg)] text-[var(--warn-ink)]'}`}>
            <Clock3 className="h-5 w-5" aria-hidden="true" />
          </span>
        )}
        <p className="jw-h">
          {done ? 'It is in your Splashz Wallet' : dead ? 'This top-up did not complete' : intent.status === 'arriving' ? 'Funds are arriving and being checked' : 'Waiting for your funds'}
        </p>
      </div>
      {!done && !dead ? (
        <div className="space-y-2 jw-body">
          {next?.kind === 'bank_transfer' ? <p>Pay by bank transfer using this reference: <code className="font-mono font-semibold">{next.reference}</code>. {next.note}</p> : null}
          {link && checkoutLabel ? (
            <>
              <p>Pay in {named(checkoutLabel) ? `${checkoutLabel}’s` : 'the partner’s'} window. It opens in a new tab, and this page updates when the USDC arrives. The link works once, for 5 minutes; if it lapses, start over.</p>
              <a href={link} target="_blank" rel="noopener noreferrer" className="dash-btn dash-btn-gold inline-flex min-h-11 items-center gap-2 !px-4 !py-2 !text-[14px]">{named(checkoutLabel) ? `Pay with ${checkoutLabel}` : 'Continue to payment'}<ExternalLink className="h-4 w-4" aria-hidden="true" /></a>
              {intent.instructions?.sandbox ? <p className="jw-sub">Test mode: no real money moves, and no USDC arrives on Sui.</p> : null}
            </>
          ) : link ? <a href={link} rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-[var(--info)] underline underline-offset-2">Continue to payment<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a> : null}
          {intent.instructions?.kind === 'cctp' ? <p>Burn USDC on the other chain with Circle&rsquo;s CCTP V2 and name this wallet as the recipient of the mint:</p> : null}
          {intent.instructions?.kind === 'cctp' ? <div className="flex items-center gap-2"><Address value={intent.destination} /><CopyButton value={intent.destination} label="Copy the wallet address" /></div> : null}
        </div>
      ) : null}
      {intent.progress ? (
        <p className="jw-sub">
          Cleared {formatUsdc(BigInt(intent.progress.clearedMinor))} of at least {formatUsdc(BigInt(intent.progress.expectedMinMinor))} USDC
          {BigInt(intent.progress.heldMinor) > 0n ? `; ${formatUsdc(BigInt(intent.progress.heldMinor))} is held until its source is checked` : ''}.
        </p>
      ) : null}
      <QuietButton type="button" onClick={onAnother}>{done || dead ? 'Add more funds' : 'Start over'}</QuietButton>
    </div>
  );
}

function WalletDeposit({ funding, owner, onChanged, onStage }: { funding: FundingOptions; owner: boolean; onChanged: () => void; onStage: (stage: FlowStage) => void }) {
  const [walletId, setWalletId] = useState('');
  const [digest, setDigest] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'plain' | 'error'; text: string } | null>(null);
  const assets = funding.channels.wallet.assets;
  const converts = assets.filter((a) => a.converts).map((a) => (a.asset === 'USDSUI' ? 'USDsui' : a.asset));
  const kept = assets.filter((a) => a.held).map((a) => a.symbol ?? a.asset);
  const proven = provenOf(funding.sources, 'SUI');
  const from = proven.find((w) => w.id === walletId) ?? proven[0] ?? null;

  async function record() {
    setBusy(true);
    setNote(null);
    const answer = await call<{ deposits?: Array<{ status: string }> }>('/api/wallet/funding/deposits', { body: { digest: digest.trim() } });
    setBusy(false);
    if (!answer.ok) {
      setNote({ tone: 'error', text: errorText(answer, 'That transaction could not be read.') });
      return;
    }
    const held = answer.body?.deposits?.some((d) => d.status !== 'cleared');
    setNote({ tone: 'plain', text: held ? 'We found it. It is on hold; the funding history says why.' : 'We found it and it is ready to use.' });
    onStage(held ? 'arriving' : 'arrived');
    setDigest('');
    onChanged();
  }

  return (
    <div className="space-y-3">
      <FromSavedWallet family="SUI" network="Sui" sources={funding.sources} value={from} owner={owner} onChange={(w) => setWalletId(w.id)} onChanged={onChanged} />
      {from ? (
        <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-3">
            <p className="jw-body">Send <strong>USDC on Sui</strong> from {from.label} to your Splashz Wallet:</p>
            <div className="jw-well flex items-center gap-2">
              <Address value={funding.channels.wallet.address} />
              <CopyButton value={funding.channels.wallet.address} label="Copy the wallet address" />
            </div>
          </div>
          <AddressQr value={funding.channels.wallet.address} label="Your Splashz Wallet address as a QR code" />
        </div>
      ) : null}
      {kept.length > 0 ? <Note>{kept.join(', ')} on Sui can be sent here too. Each is kept as it is and shown as its own balance; it is screened like USDC. Payments go out in USDC.</Note> : null}
      {converts.length > 0 ? <Note>{converts.join(' and ')} also arrive. They are not counted as USDC and stay in your wallet as they are.</Note> : null}
      <Note>Everything that arrives is screened. Money from a wallet you have not saved and proven is held: it cannot be spent through Splashz, and an owner can send it back.</Note>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Already sent it? Paste the transaction digest" htmlFor="af-digest" hint="We read the amount from the chain">
          <TextInput id="af-digest" value={digest} onChange={(e) => setDigest(e.target.value.trim())} mono spellCheck={false} autoComplete="off" />
        </Field>
        <PrimaryButton type="button" disabled={busy || !DIGEST.test(digest)} onClick={() => void record()}>{busy ? 'Reading…' : 'Look for it'}</PrimaryButton>
      </div>
      {note ? <Note tone={note.tone}>{note.text}</Note> : null}
    </div>
  );
}
