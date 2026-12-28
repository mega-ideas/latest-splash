'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Image from 'next/image';
import { Clock3, ExternalLink, Landmark } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, Segmented, SelectInput, TextInput } from '@/components/transfer/ui';
import { isEvmBurnChain } from '@/lib/funding/cctp-evm-burn';
import { formatUsdc } from '@/lib/fees/copy';
import CctpTopUp, { type CctpBurnPlan } from './CctpTopUp';
import NearTopUp from './NearTopUp';
import ReceivingAccount from './ReceivingAccount';
import { DeclarationFields, EMPTY_DECLARATION, declarationBody, declarationReady } from './FundingDeclaration';
import { Address, Card, CopyButton, Note, Pill, newKey } from './parts';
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
 */
export default function AddFunds({ funding, canAdd, onChanged }: { funding: FundingOptions; canAdd: boolean; onChanged: () => void }) {
  const providers = funding.channels.provider;
  // A Sui wallet first: it is the way in that needs nothing set up (Jade, 19 Dec 2026).
  const [channel, setChannel] = useState<Channel>('wallet');
  const [nearWay, setNearWay] = useState<'once' | 'keep'>('once');
  const [providerId, setProviderId] = useState(providers.find((p) => p.available)?.id ?? providers[0]?.id ?? '');
  const provider = providers.find((p) => p.id === providerId) ?? null;
  const [method, setMethod] = useState<'bank' | 'card'>('bank');
  const [sourceId, setSourceId] = useState('');
  const [chain, setChain] = useState(funding.channels.cctp.chains.find((c) => isEvmBurnChain(c.chain))?.chain ?? '');
  const [speed, setSpeed] = useState<'standard' | 'fast'>('standard');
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

  const route = useCallback((): Record<string, string> => {
    if (channel === 'provider') return { channel, provider: providerId, method, ...(sourceId ? { sourceId } : {}) };
    if (channel === 'cctp') return { channel, asset: 'USDC', sourceChain: chain, speed };
    return { channel, asset: 'USDC' };
  }, [channel, providerId, method, sourceId, chain, speed]);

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
    setError(null);
    key.current = null;
    arrived.current = false;
    failTold.current = false;
    setFailed(false);
    setWhy(false);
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
    onChanged();
  }

  // IDRX is changed in the business's own wallet on Base, and MYRC on Arbitrum: one it has proven is its own (one EVM proof covers every EVM chain).
  const provenWallets = funding.sources.flatMap((s) => (s.kind === 'wallet' && s.chain === 'EVM' && s.status === 'verified' && s.address ? [{ id: s.id, label: s.label, address: s.address }] : []));
  const noSource = channel === 'provider' && sourcesOfKind.length === 0;
  return (
    <Card id="top-up" title="Add funds">
      {!canAdd ? <Note tone="warn">Viewers cannot add funds. Ask an owner.</Note> : (
        <div className="space-y-4">
          <WaysIn funding={funding} cctpLabels={cctpChains.map((c) => c.label)} value={channel} onChange={(c) => { setChannel(c); reset(); }} />
          <Note>Everything lands as USDC on Sui. Any route&rsquo;s fee is shown before you send.</Note>

          {channel === 'wallet' ? <WalletDeposit funding={funding} onChanged={onChanged} /> : channel === 'near' ? (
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
                : <NearTopUp origins={funding.channels.near?.origins ?? []} idrx={funding.channels.idrx?.enabled === true} myrc={funding.channels.myrc?.enabled === true} wallets={provenWallets} onChanged={onChanged} />}
            </div>
          ) : (
            <div className="space-y-3">
              {channel === 'provider' ? (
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
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Send from" htmlFor="af-chain">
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
                </div>
              )}
              {channel === 'provider' && provider && !provider.available ? <Note tone="warn">{provider.reason ?? 'This partner is not available.'}</Note> : null}
              {noSource ? <Note tone="warn">Add and verify {method === 'card' ? 'a card' : 'a bank account in your company’s name'} under Funding sources first. Money from an unverified source is held.</Note> : null}
              {!intent ? (
                <>
                  <Field label="Amount to arrive" hint="USDC" htmlFor="af-amount">
                    <TextInput id="af-amount" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setQuote(null); if (!intent) key.current = null; }} inputMode="decimal" mono placeholder="1,000.00" autoComplete="off" />
                  </Field>
                  {quote ? (
                    <div className="rounded-xl border border-[#326273]/15 bg-white p-4 text-sm text-[#1F4452]" aria-live="polite">
                      <p className="font-bold text-[#0c3e48]">At least {formatUsdc(BigInt(quote.arrivesMinMinor))} USDC arrives</p>
                      {quote.lines.length > 0 ? (
                        <ul className="mt-2 space-y-1 text-[13px]">
                          {quote.lines.map((l, i) => <li key={`${l.label}-${i}`} className="flex justify-between gap-3"><span>{l.label}</span><span className="font-mono">{formatUsdc(BigInt(l.amountMinor))} USDC</span></li>)}
                        </ul>
                      ) : null}
                      <p className="mt-2 text-[13px] text-[#326273]">Any fee here is the {channel === 'cctp' ? 'network’s' : 'funding partner’s'} own. Splashz adds none to a top-up.{quote.sandbox ? ' This quote is from a sandbox.' : ''}</p>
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
                      <PrimaryButton type="button" disabled={busy || !valid || noSource || (channel === 'provider' && (!provider?.available || !sourceId))} onClick={() => void showQuote()}>{busy ? 'Getting the quote…' : 'Get a quote'}</PrimaryButton>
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
                    onArrived={() => void poll(intent.id)}
                  />
                  <QuietButton type="button" onClick={reset}>Start over</QuietButton>
                </>
              ) : (
                <IntentProgress intent={intent} onAnother={reset} />
              )}
            </div>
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
  );
}

type Way = { value: Channel; title: string; line: string; logos: string[]; off: boolean };

/**
 * The ways in as one card each (Jade). A radio group: one is chosen, arrow
 * keys move between them, and a way that is not open (Bank or card with no
 * partner available) says Coming and cannot be chosen. Every line is read
 * from what the server offers, never written in twice.
 */
function WaysIn({ funding, cctpLabels, value, onChange }: { funding: FundingOptions; cctpLabels: string[]; value: Channel; onChange: (c: Channel) => void }) {
  const nearLabels = Array.from(new Set([...(funding.channels.near?.origins ?? []).map((o) => o.label), ...(funding.channels.idrx?.enabled ? ['IDRX on Base'] : []), ...(funding.channels.myrc?.enabled ? ['MYRC on Arbitrum'] : [])]));
  const providerOpen = funding.channels.provider.some((p) => p.available);
  const ways: Way[] = [
    { value: 'wallet', title: 'Sui wallet', line: 'USDC on Sui, from any Sui wallet or exchange.', logos: ['/jade/logo-sui.png'], off: false },
    { value: 'cctp', title: 'Another chain', line: cctpLabels.length > 0 ? `USDC on ${cctpLabels.join(', ')}, moved by Circle.` : 'USDC on another chain, moved by Circle.', logos: ['/jade/coin-eth.png', '/jade/logo-base.png', '/jade/logo-arbitrum.png'], off: cctpLabels.length === 0 },
    ...(funding.channels.near?.enabled ? [{ value: 'near' as const, title: 'Other coins', line: nearLabels.length > 0 ? `${nearLabels.join(', ')}. Turned into USDC on the way in.` : 'Turned into USDC on the way in.', logos: ['/jade/coin-tron.png', '/jade/logo-solana.png'], off: false }] : []),
    { value: 'provider', title: 'Bank or card', line: 'Through a funding partner.', logos: [], off: !providerOpen },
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
            <span className="text-[13px] leading-5 text-[var(--ink-body)]">{w.line}</span>
          </button>
        );
      })}
    </div>
  );
}

function IntentProgress({ intent, onAnother }: { intent: Intent; onAnother: () => void }) {
  const done = intent.status === 'arrived';
  const dead = ['failed', 'expired', 'cancelled'].includes(intent.status);
  const next = intent.instructions?.next;
  const link = next?.kind === 'redirect' ? safeLink(next.url) : null;
  return (
    <div className="space-y-3 rounded-xl border border-[#326273]/15 bg-white p-4" aria-live="polite">
      <div className={`flex items-center gap-3 ${done ? 'flex-row-reverse justify-between' : ''}`}>
        {done ? <SuccessMark /> : (
          <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${dead ? 'bg-[var(--error-bg)] text-[var(--error)]' : 'bg-[var(--warn-bg)] text-[var(--warn-ink)]'}`}>
            <Clock3 className="h-5 w-5" aria-hidden="true" />
          </span>
        )}
        <p className="text-sm font-bold text-[#0c3e48]">
          {done ? 'It is in your Splashz Wallet' : dead ? 'This top-up did not complete' : intent.status === 'arriving' ? 'Funds are arriving and being checked' : 'Waiting for your funds'}
        </p>
      </div>
      {!done && !dead ? (
        <div className="space-y-2 text-[13px] text-[#1F4452]">
          {next?.kind === 'bank_transfer' ? <p>Pay by bank transfer using this reference: <code className="font-mono font-semibold">{next.reference}</code>. {next.note}</p> : null}
          {link ? <a href={link} rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-[var(--info)] underline underline-offset-2">Continue to payment<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a> : null}
          {intent.instructions?.kind === 'cctp' ? <p>Burn USDC on the other chain with Circle&rsquo;s CCTP V2 and name this wallet as the recipient of the mint:</p> : null}
          {intent.instructions?.kind === 'cctp' ? <div className="flex items-center gap-2"><Address value={intent.destination} /><CopyButton value={intent.destination} label="Copy the wallet address" /></div> : null}
        </div>
      ) : null}
      {intent.progress ? (
        <p className="text-[13px] text-[#326273]">
          Cleared {formatUsdc(BigInt(intent.progress.clearedMinor))} of at least {formatUsdc(BigInt(intent.progress.expectedMinMinor))} USDC
          {BigInt(intent.progress.heldMinor) > 0n ? `; ${formatUsdc(BigInt(intent.progress.heldMinor))} is held until its source is checked` : ''}.
        </p>
      ) : null}
      <QuietButton type="button" onClick={onAnother}>{done || dead ? 'Add more funds' : 'Start over'}</QuietButton>
    </div>
  );
}

function WalletDeposit({ funding, onChanged }: { funding: FundingOptions; onChanged: () => void }) {
  const [digest, setDigest] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'plain' | 'error'; text: string } | null>(null);
  const assets = funding.channels.wallet.assets;
  const converts = assets.filter((a) => a.converts).map((a) => (a.asset === 'USDSUI' ? 'USDsui' : a.asset));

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
    setNote({ tone: 'plain', text: held ? 'We found it. It is held until its source is checked; see the funding history.' : 'We found it and it is ready to use.' });
    setDigest('');
    onChanged();
  }

  return (
    <div className="space-y-3">
      <p className="text-sm leading-6 text-[#1F4452]">
        Send <strong>USDC on Sui</strong> from any Sui wallet or from an exchange, to your business wallet:
      </p>
      <div className="flex items-center gap-2 rounded-xl bg-[#F6F0ED]/70 p-3">
        <Address value={funding.channels.wallet.address} />
        <CopyButton value={funding.channels.wallet.address} label="Copy the wallet address" />
      </div>
      {converts.length > 0 ? <Note>{converts.join(' and ')} also arrive. They are not counted as USDC and stay in your wallet as they are.</Note> : null}
      <Note>Everything that arrives is screened. Money from a funding source you have not verified is held, not spent.</Note>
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
