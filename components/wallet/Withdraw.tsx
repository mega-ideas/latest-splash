'use client';

import { useState } from 'react';
import { ArrowLeftRight, ArrowRight, Landmark, Network, Wallet } from 'lucide-react';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { call, errorText, type SigningView } from '@/components/transfer/api';
import SignPanel, { type SignLabels } from '@/components/transfer/SignPanel';
import { Field, PrimaryButton, QuietButton, SelectInput, TextInput } from '@/components/transfer/ui';
import { formatUsdc } from '@/lib/fees/copy';
import { formatMoney } from '@/lib/formatMoney';
import { withdrawalLine } from '@/lib/wallet-page/labels';
import BscPayout, { type BscOverview } from './BscPayout';
import { BackButton, BackToWallet, Card, Loading, Note, Pill, Stepper, newKey, useLoad } from './parts';
import RouteSetup from './RouteSetup';
import type { SavedWalletsLoad } from './SavedWallets';
import WithdrawToWallet from './WithdrawToWallet';

type Destination = { id: string; route: string; country: string; currency: string; bankCode: string; holderName: string; last4: string; label: string };
type Withdrawal = { id: string; status: string; destination: { label: string; last4: string } | null; amountMinor: string; currency: string; receiveMinor: string; createdAt: string; kind: string };
type Quote = {
  route: string;
  currency: string;
  sendMinor: string;
  rateMicro: string;
  receiveMinor: string;
  partnerFees: Array<{ partner: string; label: string; currency: string; amountMinor: string }>;
  splashFee: { kind: number; minor: string; feesOn: boolean };
  maxFeeMinor: string;
  totalDebitMinor: string;
  expiresAt: string;
  sandbox: boolean;
};
type Overview = { withdrawals: Withdrawal[]; destinations: Destination[]; depositAddress: { status: string; address: string } | null };

const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
const toMinor = (text: string) => {
  const [whole, frac = ''] = text.trim().split('.');
  return BigInt(whole || '0') * 1_000_000n + BigInt(frac.padEnd(6, '0'));
};
const rateText = (micro: string) => {
  const m = BigInt(micro);
  return `${(m / 1_000_000n).toString()}.${(m % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')}`;
};

const LABELS: SignLabels = {
  working: 'Sending the withdrawal',
  done: 'Withdrawal sent',
  doneNote: 'The USDC has left your wallet for your bank partner. Its status updates below.',
  deadNote: 'Nothing left your wallet. You can start the withdrawal again.',
  restart: 'Start again',
};

const STEPS = ['Where to', 'Amount', 'Approve', 'Done'];
const WALLET_STEPS = ['Wallet and amount', 'Approve', 'Done'];

/**
 * Withdraw (Jade, 19 Dec 2026): first where the money goes. One of the
 * business's own saved wallets (WithdrawToWallet.tsx, 0106), or its own bank
 * account, as below. Any other wallet is somebody else: it is a payment, and
 * is made from Payments under the spending rules and approvals.
 *
 * In the USDC launch (LAUNCH_SCOPE) a saved wallet is the
 * only way: the bank and BNB Chain parts are neither shown nor read, and
 * their routes refuse.
 *
 * Withdraw to your own bank (v2 brief 4.4, 5.5). Only to a bank account in the
 * business's own name; Splash never receives the money. The quote comes
 * first, with each partner's fee as its own line; the fee shown is the fee
 * signed (`maxFeeMinor`), and the least the bank receives is the amount
 * shown. An owner, or a staff member asking the owners, withdraws; only the
 * owners' quorum signs. The Idempotency-Key is made once per attempt.
 *
 * A supplier on BNB Chain (BSC build spec section 5) is the third way, shown
 * only while that lane is switched on (components/wallet/BscPayout.tsx).
 */
export default function Withdraw({ saved, canAsk, owner, onChanged }: { saved: SavedWalletsLoad; canAsk: boolean; owner: boolean; onChanged: () => void }) {
  return useLaunchScope() === 'stablecoin' ? <WalletOnly saved={saved} canAsk={canAsk} owner={owner} onChanged={onChanged} /> : <EveryWay saved={saved} canAsk={canAsk} owner={owner} onChanged={onChanged} />;
}

/** The USDC launch: to a saved wallet, and nothing else. */
function WalletOnly({ saved, canAsk, owner, onChanged }: { saved: SavedWalletsLoad; canAsk: boolean; owner: boolean; onChanged: () => void }) {
  const [stage, setStage] = useState<'form' | 'approve' | 'done'>('form');
  return (
    <div className="space-y-4">
    <BackToWallet />
    <Card id="withdraw" title="Withdraw" unfolded>
      <div className="space-y-4">
        <Stepper steps={WALLET_STEPS} at={stage === 'done' ? WALLET_STEPS.length : stage === 'approve' ? 1 : 0} label="Withdraw steps" />
        <h3 className="text-lg font-extrabold tracking-tight text-[var(--ink-outline)]">To a saved wallet</h3>
        <WithdrawToWallet saved={saved} canAsk={canAsk} owner={owner} onRequest={(open) => setStage(open ? 'approve' : 'form')} onSent={() => { setStage('done'); onChanged(); }} onAgain={() => setStage('form')} />
      </div>
    </Card>
    </div>
  );
}

function EveryWay({ saved, canAsk, owner, onChanged }: { saved: SavedWalletsLoad; canAsk: boolean; owner: boolean; onChanged: () => void }) {
  const data = useLoad<Overview>('/api/wallet/withdrawals', 'Your withdrawals could not be loaded.');
  const bsc = useLoad<BscOverview>('/api/wallet/payouts/bsc-recipients', 'Your suppliers on BNB Chain could not be loaded.');
  const [bscOpen, setBscOpen] = useState(false);
  const [destinationId, setDestinationId] = useState('');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  const [where, setWhere] = useState<'wallet' | 'bank' | 'bsc' | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  const [sent, setSent] = useState(false);

  if (data.loading) return <Card id="withdraw" title="Withdraw" unfolded><Loading label="Reading your withdrawals…" /></Card>;
  if (!data.data) return <Card id="withdraw" title="Withdraw" unfolded><div className="space-y-3"><Note tone="error">{data.error}</Note><QuietButton type="button" onClick={data.reload}>Try again</QuietButton></div></Card>;
  const { destinations, withdrawals } = data.data;
  const ready = destinations.length > 0 && data.data.depositAddress?.status === 'verified';
  const chosen = destinations.find((d) => d.id === destinationId) ?? null;
  const valid = AMOUNT.test(amount.trim()) && toMinor(amount) > 0n;

  async function getQuote() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const answer = await call<{ quote?: Quote }>('/api/wallet/withdrawals/quotes', { body: { destinationId: chosen.id, amountMinor: toMinor(amount).toString() } });
    setBusy(false);
    if (!answer.ok || !answer.body?.quote) {
      setQuote(null);
      setError(errorText(answer, 'There is no quote right now. Nothing was sent.'));
      return;
    }
    setQuote(answer.body.quote);
    setKey(newKey('wd'));
  }

  async function send() {
    if (!chosen || !quote || !key) return;
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView | null; created?: boolean }>('/api/wallet/withdrawals', {
      key,
      body: { destinationId: chosen.id, amountMinor: toMinor(amount).toString(), acceptedReceiveMinor: quote.receiveMinor, maxFeeMinor: quote.maxFeeMinor },
    });
    setBusy(false);
    if (!answer.ok) {
      setError(errorText(answer, 'The withdrawal was not started. Nothing left your wallet.'));
      return;
    }
    setRequest(answer.body?.request ?? null);
    setKey(null);
    setNotice(answer.body?.created === false ? 'This withdrawal was already started, so no second one was made. Its status is in the list below.' : null);
    setQuote(null);
    setAmount('');
    data.reload();
  }

  const owners = owner ? 'your owners' : 'the owners';
  const at = where === null ? 0 : sent ? STEPS.length : (where === 'bsc' ? bscOpen : where === 'wallet' ? walletOpen : request) ? 2 : 1;
  function again() {
    setRequest(null);
    setBscOpen(false);
    setWalletOpen(false);
    setSent(false);
    setWhere(null);
  }
  const canChange = where !== null && at === 1;
  /** Back to the ways out. Nothing was started, so nothing is lost but a quote. */
  function leaveWay() {
    setQuote(null);
    setError(null);
    setWhere(null);
  }
  return (
    <div className="space-y-4">
    {canChange ? <BackButton onClick={leaveWay}>Back to all methods</BackButton> : <BackToWallet />}
    <Card id="withdraw" title="Withdraw" unfolded>
      <div className="space-y-4">
        <Stepper steps={STEPS} at={at} label="Withdraw steps" />
        {where === null ? (
          <WhereTo onWallet={() => setWhere('wallet')} onBank={() => setWhere('bank')} onBsc={bsc.data?.lane ? () => setWhere('bsc') : null} />
        ) : where === 'wallet' ? (
        <>
        <Method name="A saved wallet" onChange={canChange ? leaveWay : null} />
        <WithdrawToWallet saved={saved} canAsk={canAsk} owner={owner} onRequest={setWalletOpen} onSent={() => { setSent(true); onChanged(); }} onAgain={again} />
        </>
        ) : where === 'bsc' && bsc.data ? (
        <>
        <Method name="A supplier on BNB Chain" onChange={canChange ? leaveWay : null} />
        <p className="jw-body">Your wallet sends USDC to NEAR Intents, which pays the supplier USDT or USDC on BNB Chain. Splashz counts it as paid only once it reads the delivery on BNB Chain.</p>
        <BscPayout data={bsc.data} reload={bsc.reload} canAsk={canAsk} owner={owner} onRequest={setBscOpen} onSent={() => { setSent(true); onChanged(); }} onRefunded={onChanged} />
        {sent ? (
          <div className="flex flex-wrap items-center gap-3">
            <BackToWallet />
            <QuietButton type="button" onClick={again}>Pay again</QuietButton>
          </div>
        ) : null}
        </>
        ) : (
        <>
        <Method name="Your business bank account" onChange={canChange ? leaveWay : null} />
        <p className="jw-body">Only to a bank account in your company&rsquo;s own name. Splashz never receives the money: your wallet pays your bank partner directly, and the partner pays your bank.</p>
        {request ? (
          <>
            <SignPanel initial={request} labels={LABELS} onExecuted={() => { setSent(true); data.reload(); onChanged(); }} onRestart={() => setRequest(null)} />
            {sent ? (
              <div className="flex flex-wrap items-center gap-3">
                <BackToWallet />
                <QuietButton type="button" onClick={again}>Withdraw again</QuietButton>
              </div>
            ) : null}
          </>
        ) : !canAsk ? (
          <Note tone="warn">Viewers cannot withdraw. Ask an owner.</Note>
        ) : !ready ? (
          <>
          <ExampleRate currency="PHP" />
          {owner ? (
            <RouteSetup destinations={destinations} depositAddress={data.data.depositAddress} onChanged={data.reload} onSigned={() => { data.reload(); onChanged(); }} />
          ) : (
            <Note tone="warn"><Landmark className="mr-1.5 inline h-4 w-4 align-text-bottom" aria-hidden="true" />Withdrawals to your bank are not set up yet. An owner sets up the bank account and the partner route first.</Note>
          )}
          </>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="To your bank account" htmlFor="wd-dest">
                <SelectInput id="wd-dest" value={destinationId} onChange={(e) => { setDestinationId(e.target.value); setQuote(null); }}>
                  <option value="">Choose an account</option>
                  {destinations.map((d) => <option key={d.id} value={d.id}>{d.label} ••{d.last4} ({d.currency})</option>)}
                </SelectInput>
              </Field>
              <Field label="Amount to withdraw" hint="USDC" htmlFor="wd-amount">
                <TextInput id="wd-amount" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setQuote(null); }} inputMode="decimal" mono placeholder="1,000.00" autoComplete="off" />
              </Field>
            </div>
            {quote ? null : <ExampleRate currency={chosen?.currency ?? destinations[0].currency} />}
            {quote ? (
              <div className="jw-quote text-[15px]" aria-live="polite">
                <p className="jw-h text-lg">Your bank receives about {formatMoney(BigInt(quote.receiveMinor), quote.currency)}</p>
                <p className="jw-sub">1 USDC = {rateText(quote.rateMicro)} {quote.currency}. The rate is fixed when the partner receives your USDC; you accept no less than this amount.</p>
                <dl className="mt-3 space-y-1.5 text-sm">
                  <div className="flex justify-between gap-3"><dt>You withdraw</dt><dd className="font-mono">{formatUsdc(BigInt(quote.sendMinor))} USDC</dd></div>
                  <div className="flex justify-between gap-3"><dt>Splashz fee</dt><dd className="font-mono">{quote.splashFee.feesOn ? `${formatUsdc(BigInt(quote.splashFee.minor))} USDC` : 'None'}</dd></div>
                  {quote.partnerFees.map((l, i) => <div key={`${l.label}-${i}`} className="flex justify-between gap-3"><dt>{l.label}<span className="text-[var(--ink-body)]"> (partner&rsquo;s own fee)</span></dt><dd className="font-mono">{formatMoney(BigInt(l.amountMinor), l.currency)}</dd></div>)}
                  <div className="flex justify-between gap-3 jw-quote-total font-bold text-[var(--ink-outline)]"><dt>Leaves your wallet at most</dt><dd className="font-mono">{formatUsdc(BigInt(quote.totalDebitMinor))} USDC</dd></div>
                </dl>
                <p className="mt-2 jw-sub">{quote.route}.{quote.sandbox ? ' This quote is from a sandbox.' : ''} {owners.charAt(0).toUpperCase() + owners.slice(1)} sign before anything leaves the wallet.</p>
              </div>
            ) : null}
            {error ? <Note tone="error">{error}</Note> : null}
            {notice ? <Note tone="warn">{notice}</Note> : null}
            <div className="flex flex-wrap gap-2">
              {quote ? (
                <>
                  <PrimaryButton type="button" disabled={busy} onClick={() => void send()}>{busy ? 'Sending…' : owner ? 'Send for signatures' : 'Ask the owners to approve'}</PrimaryButton>
                  <QuietButton type="button" onClick={() => setQuote(null)}>Change</QuietButton>
                </>
              ) : (
                <PrimaryButton type="button" disabled={busy || !chosen || !valid} onClick={() => void getQuote()}>{busy ? 'Getting the quote…' : 'Get a quote'}</PrimaryButton>
              )}
            </div>
          </div>
        )}
        </>
        )}

        {withdrawals.filter((w) => w.kind === 'withdrawal').length > 0 ? (
          <div>
            <h3 className="jw-h">Your withdrawals</h3>
            <ul className="mt-2 space-y-2">
              {withdrawals.filter((w) => w.kind === 'withdrawal').slice(0, 6).map((w) => {
                const line = withdrawalLine(w.status);
                return (
                  <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[var(--mint-slab)] bg-white p-3 text-sm">
                    <span className="min-w-0">
                      <span className="block font-mono font-semibold text-[var(--ink-outline)]">{formatUsdc(BigInt(w.amountMinor))} USDC to {w.destination ? `${w.destination.label} ••${w.destination.last4}` : 'your bank'}</span>
                      {line.note ? <span className="block jw-small">{line.note}</span> : null}
                    </span>
                    <Pill tone={line.tone}>{line.state}</Pill>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </Card>
    </div>
  );
}

/** The way out that was chosen, in the middle, with the button that changes it. */
function Method({ name, onChange }: { name: string; onChange: (() => void) | null }) {
  return (
    <div className="jw-method">
      <p className="jw-small">Sending money to</p>
      <h3 className="jw-method-name">{name}</h3>
      {onChange ? <QuietButton type="button" onClick={onChange}><ArrowLeftRight className="h-4 w-4" aria-hidden="true" />Change method</QuietButton> : null}
    </div>
  );
}

/** What 1,000 USDC comes to in the bank's currency, as an example only. Shown when the partner answers with a rate; otherwise nothing. */
function ExampleRate({ currency }: { currency: string }) {
  const read = useLoad<{ rate: string | null; receivedMinor: string | null; sandbox: boolean }>(`/api/quotes/preview?currency=${encodeURIComponent(currency)}&amount=1000`, '');
  const q = read.data;
  if (!q?.rate || !q.receivedMinor) return null;
  return (
    <div className="jw-soft">
      <p className="jw-h">Example: 1,000 USDC is about {formatMoney(BigInt(q.receivedMinor), currency)}</p>
      <p className="jw-sub">1 USDC = {q.rate} {currency}{q.sandbox ? ', from a test partner' : ''}. The rate moves. You see your own before anyone signs.</p>
    </div>
  );
}

/**
 * Where the money goes. The ways are cards in one group, and none is chosen
 * for the person.
 */
function WhereTo({ onWallet, onBank, onBsc }: { onWallet: () => void; onBank: () => void; onBsc: (() => void) | null }) {
  return (
    <div className="space-y-3">
      <p className="jw-body">Where should the money go?</p>
      <div className={`grid gap-3 sm:grid-cols-2 ${onBsc ? 'lg:grid-cols-3' : ''}`}>
        <button type="button" onClick={onWallet} className="jade-choice min-h-11">
          <span className="flex items-center justify-between gap-2">
            <Wallet className="h-7 w-7 text-[var(--ink-outline)]" aria-hidden="true" />
            <ArrowRight className="h-4 w-4 text-[var(--ink-faint)]" aria-hidden="true" />
          </span>
          <span className="text-base font-extrabold text-[var(--ink-outline)]">A saved wallet</span>
          <span className="jw-sub">USDC on Sui, to a wallet your business saved and proved is its own. Your owners sign before anything leaves.</span>
        </button>
        <button type="button" onClick={onBank} className="jade-choice min-h-11">
          <span className="flex items-center justify-between gap-2">
            <Landmark className="h-7 w-7 text-[var(--ink-outline)]" aria-hidden="true" />
            <ArrowRight className="h-4 w-4 text-[var(--ink-faint)]" aria-hidden="true" />
          </span>
          <span className="text-base font-extrabold text-[var(--ink-outline)]">Your business bank account</span>
          <span className="jw-sub">A bank account in your company&rsquo;s own name, paid through a bank partner. Your owners sign before anything leaves.</span>
        </button>
        {onBsc ? (
          <button type="button" onClick={onBsc} className="jade-choice min-h-11">
            <span className="flex items-center justify-between gap-2">
              <Network className="h-7 w-7 text-[var(--ink-outline)]" aria-hidden="true" />
              <ArrowRight className="h-4 w-4 text-[var(--ink-faint)]" aria-hidden="true" />
            </span>
            <span className="text-base font-extrabold text-[var(--ink-outline)]">A supplier on BNB Chain</span>
            <span className="jw-sub">Pay a supplier USDT or USDC on BNB Chain from your USDC, through NEAR Intents. You see the price first; your owners sign.</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
