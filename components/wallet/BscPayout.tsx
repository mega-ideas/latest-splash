'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, ShieldCheck } from 'lucide-react';

import { call, errorText, type SigningView } from '@/components/transfer/api';
import SignPanel, { type SignLabels } from '@/components/transfer/SignPanel';
import { Field, PrimaryButton, QuietButton, Segmented, SelectInput, TextInput } from '@/components/transfer/ui';
import { formatUsdc } from '@/lib/fees/copy';
import { BNB_CHAIN_WORDS, bscFollowEveryMs, bscPayoutLine, bscUnitsText, type BscPayoutStatus } from '@/lib/payouts/bsc-payout-words';
import type { Tone } from '@/lib/wallet-page/labels';
import LocalTime from '@/components/LocalTime';
import { Address, CopyButton, Note, Pill, newKey } from './parts';

export type BscRecipient = { id: string; chain: string; address: string; label: string; holderName: string; country: string | null; isContract: boolean | null; proven: boolean; exchangeConfirmed: boolean; payable: boolean; whyNot: string | null };
export type BscPayoutRow = { id: string; status: BscPayoutStatus; quoteCount: number; quoteDeadline: string; supplier: { id: string; label: string; address: string }; token: 'USDT' | 'USDC'; amountMinor: string; amountOutUnits: string; minAmountOutUnits: string; deliveredUnits: string | null; priceExpired: boolean; suiDigest: string | null; deliveryTxHash: string | null; signingRequestId: string | null };
export type BscOverview = { lane: boolean; recipients: BscRecipient[]; payouts: BscPayoutRow[] };
type Quote = { token: 'USDT' | 'USDC'; supplier: string; amountInMinor: string; amountOutUnits: string; minAmountOutUnits: string; rateMicro: string; splashFee: { minor: string; feesOn: boolean }; maxFeeMinor: string; totalDebitMinor: string; expiresAt: string; timeEstimateSeconds: number | null };

const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
const toMinor = (text: string) => {
  const [whole, frac = ''] = text.trim().split('.');
  return BigInt(whole || '0') * 1_000_000n + BigInt(frac.padEnd(6, '0'));
};
const rateText = (micro: string) => {
  const m = BigInt(micro);
  return `${m / 1_000_000n}.${(m % 1_000_000n).toString().padStart(6, '0').slice(0, 4)}`;
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const TONE: Record<string, Tone> = { good: 'ok', bad: 'bad', warn: 'bad', progress: 'wait', neutral: 'wait' };

const LABELS: SignLabels = {
  working: 'Sending the payment',
  done: 'Sent to NEAR Intents',
  doneNote: `The USDC left your wallet for NEAR Intents. It shows as Paid once Splashz reads the delivery on ${BNB_CHAIN_WORDS}.`,
  deadNote: 'Nothing left your wallet. You can start the payment again.',
  restart: 'Start again',
};

/**
 * Pay a supplier on BNB Chain (BSC build spec section 5), inside Withdraw.
 * Preview, confirm, result: a price first (amount in, amount out, Splash's
 * fee, the rate, and until when the price stands), then the owners sign,
 * then the status, which counts as Paid only once Splash reads the delivery
 * on BNB Chain. The chain is named on every screen.
 *
 * While a payout is on its way and this page is in view, it is looked up every
 * few seconds: a delivery takes about half a minute.
 */
export default function BscPayout({ data, reload, canAsk, owner, onRequest, onSent, onRefunded }: { data: BscOverview; reload: () => void; canAsk: boolean; owner: boolean; onRequest: (open: boolean) => void; onSent: () => void; /** USDC came back to the wallet: its balance has changed. */ onRefunded: () => void }) {
  const [recipientId, setRecipientId] = useState('');
  const [token, setToken] = useState<'USDT' | 'USDC'>('USDT');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  const [adding, setAdding] = useState(data.recipients.length === 0);
  // What the last look-up answered, kept for the list it was asked about: a reload of the page's own data starts it again.
  const [looked, setLooked] = useState<{ of: BscPayoutRow[]; payouts: BscPayoutRow[] } | null>(null);
  const payouts = looked?.of === data.payouts ? looked.payouts : data.payouts;
  const everyMs = bscFollowEveryMs(payouts);

  useEffect(() => {
    if (everyMs === null) return;
    let live = true;
    const look = async () => {
      if (document.hidden) return;
      const answer = await call<{ payouts?: BscPayoutRow[] }>('/api/wallet/payouts/bsc-status', { body: {} });
      // No answer changes nothing: what is shown stays, and it is asked again.
      const next = answer.ok ? answer.body?.payouts : null;
      if (!live || !next) return;
      setLooked({ of: data.payouts, payouts: next });
      if (next.some((n) => n.status === 'refunded' && payouts.some((p) => p.id === n.id && p.status !== 'refunded'))) onRefunded();
    };
    const timer = window.setInterval(() => void look(), everyMs);
    return () => { live = false; window.clearInterval(timer); };
  }, [everyMs, data.payouts, payouts, onRefunded]);

  const chosen = data.recipients.find((r) => r.id === recipientId) ?? null;
  const valid = AMOUNT.test(amount.trim()) && toMinor(amount) > 0n;
  const open = (view: SigningView | null) => {
    setRequest(view);
    onRequest(Boolean(view));
  };

  async function getQuote() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const answer = await call<{ quote?: Quote }>('/api/wallet/payouts/quotes', { body: { destination: { type: 'near_intents_bsc', recipientId: chosen.id, token }, amountMinor: toMinor(amount).toString() } });
    setBusy(false);
    if (!answer.ok || !answer.body?.quote) {
      setQuote(null);
      setError(errorText(answer, 'There is no price right now. Nothing was sent.'));
      return;
    }
    setQuote(answer.body.quote);
    setKey(newKey('bsc'));
  }

  async function confirm() {
    if (!chosen || !quote || !key) return;
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView | null; created?: boolean }>('/api/wallet/payouts', {
      key,
      body: { destination: { type: 'near_intents_bsc', recipientId: chosen.id, token: quote.token }, amountMinor: quote.amountInMinor, acceptedMinOutUnits: quote.minAmountOutUnits, maxFeeMinor: quote.maxFeeMinor },
    });
    setBusy(false);
    if (!answer.ok) {
      setError(errorText(answer, 'The payment was not started. Nothing left your wallet.'));
      return;
    }
    setKey(null);
    setQuote(null);
    setAmount('');
    setNotice(answer.body?.created === false ? 'This payment was already started, so no second one was made. Its status is in the list below.' : null);
    if (answer.body?.request) open(answer.body.request);
    reload();
  }

  async function requote(id: string) {
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView }>('/api/wallet/payouts', { body: { action: 'requote', payoutId: id } });
    setBusy(false);
    if (!answer.ok || !answer.body?.request) {
      setError(errorText(answer, 'There is no new price right now. Nothing was sent.'));
      return;
    }
    open(answer.body.request);
    reload();
  }

  if (request) {
    // Once it has left the wallet, how it is going is shown under the panel, on the page the person is already on.
    const going = payouts.find((p) => p.signingRequestId === request.id && p.status !== 'preparing' && p.status !== 'awaiting_signatures');
    return (
      <div className="space-y-4">
        <SignPanel initial={request} labels={LABELS} onExecuted={() => { onSent(); reload(); }} onRestart={() => open(null)} />
        {going ? <ul><PayoutItem payout={going} /></ul> : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!canAsk ? <Note tone="warn">Viewers cannot pay suppliers. Ask an owner.</Note> : null}
      {canAsk && adding ? (
        <AddSupplier onAdded={(r) => { setAdding(false); setRecipientId(r.id); reload(); }} onCancel={data.recipients.length ? () => setAdding(false) : null} />
      ) : null}
      {canAsk && !adding ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Supplier on ${BNB_CHAIN_WORDS}`} htmlFor="bsc-supplier">
              <SelectInput id="bsc-supplier" value={recipientId} onChange={(e) => { setRecipientId(e.target.value); setQuote(null); }}>
                <option value="">Choose a supplier</option>
                {data.recipients.map((r) => <option key={r.id} value={r.id}>{r.label} ({short(r.address)})</option>)}
              </SelectInput>
            </Field>
            <Field label="Amount to send" hint="USDC from your wallet" htmlFor="bsc-amount">
              <TextInput id="bsc-amount" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setQuote(null); }} inputMode="decimal" mono placeholder="1,000.00" autoComplete="off" />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="jw-sub">The supplier receives</span>
            <Segmented label="Token the supplier receives" value={token} options={[{ value: 'USDT', label: 'USDT' }, { value: 'USDC', label: 'USDC' }]} onChange={(t) => { setToken(t); setQuote(null); }} />
            <QuietButton type="button" onClick={() => setAdding(true)}>Add a supplier</QuietButton>
          </div>
          {chosen && !chosen.payable ? <Proof recipient={chosen} owner={owner} onChanged={reload} /> : null}
          {quote && chosen ? <QuoteView quote={quote} supplier={chosen} owners={owner ? 'Your owners' : 'The owners'} /> : null}
          {error ? <Note tone="error">{error}</Note> : null}
          {notice ? <Note tone="warn">{notice}</Note> : null}
          <div className="flex flex-wrap gap-2">
            {quote ? (
              <>
                <PrimaryButton type="button" disabled={busy} onClick={() => void confirm()}>{busy ? 'Sending…' : owner ? 'Send for signatures' : 'Ask the owners to approve'}</PrimaryButton>
                <QuietButton type="button" onClick={() => setQuote(null)}>Change</QuietButton>
              </>
            ) : (
              <PrimaryButton type="button" disabled={busy || !chosen?.payable || !valid} onClick={() => void getQuote()}>{busy ? 'Getting the price…' : 'Get a price'}</PrimaryButton>
            )}
          </div>
        </div>
      ) : null}

      {payouts.length > 0 ? (
        <div>
          <h3 className="jw-h">Your payments on {BNB_CHAIN_WORDS}</h3>
          <ul className="mt-2 space-y-2">
            {payouts.slice(0, 8).map((p) => <PayoutItem key={p.id} payout={p} action={p.priceExpired && canAsk ? <QuietButton type="button" disabled={busy} onClick={() => void requote(p.id)}>Get a new price</QuietButton> : null} />)}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** One payment in the list: what was sent to whom, how it stands, and what that means. A change of state is read out. */
function PayoutItem({ payout: p, action = null }: { payout: BscPayoutRow; action?: ReactNode }) {
  const line = bscPayoutLine(p);
  return (
    <li className="space-y-2 rounded-xl border-2 border-[var(--mint-slab)] bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2" aria-live="polite">
        <span className="min-w-0">
          <span className="block font-mono font-semibold text-[var(--ink-outline)]">{formatUsdc(BigInt(p.amountMinor))} USDC to {p.supplier.label}</span>
          <span className="block jw-small">{p.status === 'paid' && p.deliveredUnits ? `${bscUnitsText(p.deliveredUnits)} ${p.token} delivered` : `About ${bscUnitsText(p.amountOutUnits)} ${p.token}`} on {BNB_CHAIN_WORDS}, {short(p.supplier.address)}</span>
          <span className="block jw-small">{line.note}</span>
        </span>
        <Pill tone={TONE[line.tone]}>{line.state}</Pill>
      </div>
      {action}
    </li>
  );
}

/** The preview: what leaves, what arrives and where, the fee, the rate, and until when the price stands. */
function QuoteView({ quote, supplier, owners }: { quote: Quote; supplier: BscRecipient; owners: string }) {
  return (
    <div className="jw-quote text-[15px]" aria-live="polite">
      <p className="jw-h text-lg">{supplier.label} receives about {bscUnitsText(quote.amountOutUnits)} {quote.token} on {BNB_CHAIN_WORDS}</p>
      <ol className="mt-3 space-y-1 text-sm" aria-label="Where the money goes">
        <li className="font-semibold text-[var(--ink-outline)]">Your Sui wallet, {formatUsdc(BigInt(quote.amountInMinor))} USDC</li>
        <li className="flex items-center gap-1.5 jw-sub"><ArrowDown className="h-4 w-4" aria-hidden="true" />NEAR Intents swaps it</li>
        <li className="font-semibold text-[var(--ink-outline)]">{supplier.holderName} on {BNB_CHAIN_WORDS}, {quote.token}</li>
        <li className="flex flex-wrap items-center gap-2"><Address value={supplier.address} /><CopyButton value={supplier.address} label="Copy the supplier address" /></li>
      </ol>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3"><dt>You send</dt><dd className="font-mono">{formatUsdc(BigInt(quote.amountInMinor))} USDC</dd></div>
        <div className="flex justify-between gap-3"><dt>Splashz fee</dt><dd className="font-mono">{quote.splashFee.feesOn ? `${formatUsdc(BigInt(quote.splashFee.minor))} USDC` : 'None'}</dd></div>
        <div className="flex justify-between gap-3"><dt>Rate</dt><dd className="font-mono">1 USDC = {rateText(quote.rateMicro)} {quote.token}</dd></div>
        <div className="flex justify-between gap-3"><dt>The supplier receives at least</dt><dd className="font-mono">{bscUnitsText(quote.minAmountOutUnits)} {quote.token}</dd></div>
        <div className="flex justify-between gap-3 jw-quote-total font-bold text-[var(--ink-outline)]"><dt>Leaves your wallet at most</dt><dd className="font-mono">{formatUsdc(BigInt(quote.totalDebitMinor))} USDC</dd></div>
      </dl>
      <p className="mt-2 jw-sub">This price stands until <LocalTime value={quote.expiresAt} locale="en-GB" options={{ dateStyle: 'medium', timeStyle: 'short' }} />. After that it cannot be sent, and you get a new price. If NEAR Intents cannot deliver, the USDC comes back to your own Sui wallet.</p>
      <p className="mt-1 jw-sub">{owners} sign before anything leaves the wallet. It shows as Paid only once Splashz reads the delivery on {BNB_CHAIN_WORDS}.</p>
    </div>
  );
}

/** Add a supplier's BNB Chain address. Splash screens it before keeping it. */
function AddSupplier({ onAdded, onCancel }: { onAdded: (r: BscRecipient) => void; onCancel: (() => void) | null }) {
  const [holderName, setHolderName] = useState('');
  const [address, setAddress] = useState('');
  const [country, setCountry] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const looksRight = /^0x[0-9a-fA-F]{40}$/.test(address.trim());
  async function add() {
    setBusy(true);
    setError(null);
    const answer = await call<{ recipient?: BscRecipient }>('/api/wallet/payouts/bsc-recipients', { body: { holderName, supplierAddress: address.trim(), country } });
    setBusy(false);
    if (!answer.ok || !answer.body?.recipient) {
      setError(errorText(answer, 'The supplier was not added.'));
      return;
    }
    onAdded(answer.body.recipient);
  }
  return (
    <div className="space-y-3">
      <h3 className="jw-h">Add a supplier on {BNB_CHAIN_WORDS}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Supplier name" hint="The business that holds the address" htmlFor="bsc-holder">
          <TextInput id="bsc-holder" value={holderName} onChange={(e) => setHolderName(e.target.value)} autoComplete="organization" />
        </Field>
        <Field label="Country" hint="Two letters, optional" htmlFor="bsc-country">
          <TextInput id="bsc-country" value={country} onChange={(e) => setCountry(e.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase())} autoComplete="country" />
        </Field>
      </div>
      <Field label={`Their ${BNB_CHAIN_WORDS} address`} hint="0x and 40 letters or digits. Only an address on BNB Chain, chain id 56." htmlFor="bsc-address">
        <TextInput id="bsc-address" value={address} onChange={(e) => setAddress(e.target.value)} mono spellCheck={false} autoComplete="off" placeholder="0x…" />
      </Field>
      <p className="jw-sub">Splashz screens the address before it is kept, and again before every payment.</p>
      {error ? <Note tone="error">{error}</Note> : null}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="button" disabled={busy || holderName.trim().length < 2 || !looksRight} onClick={() => void add()}>{busy ? 'Checking the address…' : 'Add supplier'}</PrimaryButton>
        {onCancel ? <QuietButton type="button" onClick={onCancel}>Cancel</QuietButton> : null}
      </div>
    </div>
  );
}

/** A supplier that cannot be paid yet: the supplier signs Splash's message with the address, or an owner confirms an exchange deposit address. */
function Proof({ recipient, owner, onChanged }: { recipient: BscRecipient; owner: boolean; onChanged: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/wallet/payouts/bsc-recipients/${encodeURIComponent(recipient.id)}`;
  async function ask() {
    setBusy(true);
    setError(null);
    const answer = await call<{ message?: string }>(url);
    setBusy(false);
    if (!answer.ok || !answer.body?.message) return setError(errorText(answer, 'No message to sign right now.'));
    setMessage(answer.body.message);
  }
  async function check(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const answer = await call(url, { body });
    setBusy(false);
    if (!answer.ok) return setError(errorText(answer, 'Nothing was changed.'));
    setMessage(null);
    setSignature('');
    onChanged();
  }
  return (
    <div className="space-y-3 rounded-xl border-2 border-[var(--mint-slab)] bg-white p-3">
      <p className="flex items-start gap-2 text-sm text-[var(--ink-text)]"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{recipient.whyNot}</p>
      {message ? (
        <>
          <p className="jw-sub">Ask the supplier to sign this message with their {BNB_CHAIN_WORDS} wallet (personal sign), then paste the signature. It moves no money.</p>
          <div className="flex items-start gap-2"><pre className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-lg bg-[var(--jd-mint-bg)] p-2 font-mono text-xs text-[var(--ink-outline)]">{message}</pre><CopyButton value={message} label="Copy the message to sign" /></div>
          <Field label="Signature" htmlFor="bsc-sig">
            <TextInput id="bsc-sig" value={signature} onChange={(e) => setSignature(e.target.value.trim())} mono spellCheck={false} autoComplete="off" placeholder="0x…" />
          </Field>
          <PrimaryButton type="button" disabled={busy || signature.length < 132} onClick={() => void check({ signature })}>{busy ? 'Checking…' : 'Check signature'}</PrimaryButton>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <QuietButton type="button" disabled={busy} onClick={() => void ask()}>Get a message for the supplier to sign</QuietButton>
          {owner && recipient.isContract !== false ? <QuietButton type="button" disabled={busy} onClick={() => void check({ confirmExchange: true })}>This is an exchange deposit address</QuietButton> : null}
        </div>
      )}
      {error ? <Note tone="error">{error}</Note> : null}
    </div>
  );
}
