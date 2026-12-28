'use client';

import { useId, useState } from 'react';

import LocalTime from '@/components/LocalTime';
import { call, errorText, type SigningView } from '@/components/transfer/api';
import type { SignLabels } from '@/components/transfer/SignPanel';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { formatUsdc } from '@/lib/fees/copy';
import { moneyOutLine, ownWithdrawalLine } from '@/lib/wallet-page/labels';
import { liveWallets, type SavedWalletsLoad } from './SavedWallets';
import { Address, BackToWallet, Loading, Note, Pill, newKey, useLoad } from './parts';
import type { SavedWallet } from './types';
import WalletSignPanel from './WalletSignPanel';

type Quote = { sourceId: string; label: string; destination: string; amountMinor: string; receiveMinor: string; networkFee: { paidBy: string }; spendableMinor: string };
type OwnWithdrawal = { id: string; label: string; destination: string; amountMinor: string; status: string; createdAt: string };

const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
const toMinor = (text: string) => {
  const [whole, frac = ''] = text.trim().split('.');
  return BigInt(whole || '0') * 1_000_000n + BigInt(frac.padEnd(6, '0'));
};

const LABELS: SignLabels = {
  working: 'Sending the withdrawal',
  done: 'Withdrawal sent',
  doneNote: 'The USDC has left your Splashz Wallet for your saved wallet.',
  deadNote: 'Nothing left your wallet. You can start the withdrawal again.',
  restart: 'Start again',
};

/**
 * Withdraw USDC on Sui to one of the business's own saved wallets (0106).
 * Only a saved wallet can be chosen, and no address is typed here. One that is
 * not ready says why and what comes next. The quote comes first: the amount,
 * the network fee and the whole address. The server asks everything again when
 * the withdrawal is made and before every signature. The Idempotency-Key is
 * made with the quote, so a second press of the same quote is the same
 * withdrawal.
 */
export default function WithdrawToWallet({ saved, canAsk, owner, onRequest, onSent, onAgain }: { saved: SavedWalletsLoad; canAsk: boolean; owner: boolean; /** Whether a request to sign is on the page, for the steps above. */ onRequest: (open: boolean) => void; onSent: () => void; onAgain: () => void }) {
  const history = useLoad<{ withdrawals: OwnWithdrawal[] }>('/api/wallet/withdrawals/wallet', 'Your withdrawals could not be loaded.');
  const amountId = useId();
  const [walletId, setWalletId] = useState('');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  const [sent, setSent] = useState(false);

  const wallets = liveWallets(saved.data?.sources ?? []);
  const ready = wallets.filter((w) => w.moneyOut?.state === 'ready');
  const waiting = wallets.filter((w) => w.moneyOut?.state !== 'ready');
  const chosen = ready.find((w) => w.id === walletId) ?? (ready.length === 1 ? ready[0] : null);
  const valid = AMOUNT.test(amount.trim()) && toMinor(amount) > 0n;

  function drop() {
    setQuote(null);
    setKey(null);
    setError(null);
  }

  async function getQuote() {
    if (!chosen || !valid) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const answer = await call<{ quote?: Quote }>('/api/wallet/withdrawals/wallet/quote', { body: { sourceId: chosen.id, amountMinor: toMinor(amount).toString() } });
    setBusy(false);
    if (!answer.ok || !answer.body?.quote) {
      setError(errorText(answer, 'There is no quote right now. Nothing was sent.'));
      return;
    }
    setQuote(answer.body.quote);
    setKey(newKey('own'));
  }

  async function send() {
    if (!quote || !key) return;
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView | null; created?: boolean }>('/api/wallet/withdrawals/wallet', { key, body: { sourceId: quote.sourceId, amountMinor: quote.amountMinor } });
    setBusy(false);
    if (!answer.ok) {
      setError(answer.status === 0 ? 'Could not reach Splashz. Press the button again: the same withdrawal is never made twice.' : errorText(answer, 'The withdrawal was not started. Nothing left your wallet.'));
      return;
    }
    const made = answer.body?.request ?? null;
    setRequest(made);
    onRequest(made !== null);
    setNotice(answer.body?.created === false ? 'This withdrawal was already started, so no second one was made. Its status is in the list below.' : null);
    drop();
    setAmount('');
    history.reload();
  }

  function restart() {
    setRequest(null);
    setSent(false);
    onRequest(false);
  }

  return (
    <div className="space-y-4">
      <p className="jw-body">USDC on Sui, only to a wallet your business saved and proved is its own. Your owners sign before anything leaves.</p>
      {request ? (
        <>
          <WalletSignPanel initial={request} labels={LABELS} onExecuted={() => { setSent(true); history.reload(); onSent(); }} onRestart={restart} />
          {sent ? (
            <div className="flex flex-wrap items-center gap-3">
              <BackToWallet />
              <QuietButton type="button" onClick={() => { restart(); onAgain(); }}>Withdraw again</QuietButton>
            </div>
          ) : null}
        </>
      ) : !canAsk ? (
        <Note tone="warn">Viewers cannot withdraw. Ask an owner.</Note>
      ) : saved.loading ? (
        <Loading label="Reading your saved wallets…" />
      ) : saved.error || !saved.data ? (
        <div className="space-y-3"><Note tone="error">{saved.error ?? 'Your saved wallets could not be read.'}</Note><QuietButton type="button" onClick={saved.reload}>Try again</QuietButton></div>
      ) : (
        <div className="space-y-4">
          {ready.length > 0 ? (
            <div role="radiogroup" aria-label="Which saved wallet" className="grid gap-3 sm:grid-cols-2">
              {ready.map((w) => (
                <button key={w.id} type="button" role="radio" aria-checked={chosen?.id === w.id} onClick={() => { setWalletId(w.id); drop(); }} className="jade-choice min-h-11 min-w-0">
                  <span className="break-words text-base font-extrabold text-[var(--ink-outline)]">{w.label}</span>
                  <span className="block break-all font-mono text-[13px] leading-5 text-[var(--ink-body)]">{w.address}</span>
                </button>
              ))}
            </div>
          ) : (
            <Note tone="warn">{wallets.length === 0 ? (owner ? 'You have no saved wallet yet. Save one first, then prove it is yours.' : 'There is no saved wallet yet. An owner saves one first.') : 'None of your saved wallets can receive money yet.'}</Note>
          )}
          {waiting.length > 0 ? <NotReady wallets={waiting} /> : null}
          <a href="#saved-wallets" className="jw-link !text-[14px]">{wallets.length === 0 ? 'Go to Saved wallets' : 'Manage your saved wallets'}</a>
          {ready.length > 0 ? (
            <>
              <Field label="Amount to withdraw" hint="USDC" htmlFor={amountId} className="sm:max-w-sm">
                <TextInput id={amountId} value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); drop(); }} inputMode="decimal" mono placeholder="1,000.00" autoComplete="off" />
              </Field>
              {quote ? <QuoteView quote={quote} owner={owner} /> : null}
              {error ? <Note tone="error">{error}</Note> : null}
              {notice ? <Note tone="warn">{notice}</Note> : null}
              <div className="flex flex-wrap gap-2">
                {quote ? (
                  <>
                    <PrimaryButton type="button" disabled={busy} onClick={() => void send()}>{busy ? 'Starting…' : owner ? 'Send for signatures' : 'Ask the owners to approve'}</PrimaryButton>
                    <QuietButton type="button" disabled={busy} onClick={drop}>Change</QuietButton>
                  </>
                ) : (
                  <PrimaryButton type="button" disabled={busy || !chosen || !valid} onClick={() => void getQuote()}>{busy ? 'Checking…' : 'See the amounts'}</PrimaryButton>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
      <Past load={history} />
    </div>
  );
}

function QuoteView({ quote, owner }: { quote: Quote; owner: boolean }) {
  const fee = BigInt(quote.amountMinor) - BigInt(quote.receiveMinor);
  return (
    <div className="jw-quote text-[15px]" aria-live="polite">
      <p className="jw-h text-lg">{formatUsdc(BigInt(quote.receiveMinor))} USDC arrives in {quote.label}</p>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3"><dt>You withdraw</dt><dd className="font-mono tabular-nums">{formatUsdc(BigInt(quote.amountMinor))} USDC</dd></div>
        <div className="flex justify-between gap-3"><dt>Splashz fee</dt><dd className="font-mono tabular-nums">{fee > 0n ? `${formatUsdc(fee)} USDC` : 'None'}</dd></div>
        <div className="flex justify-between gap-3"><dt>Network fee on Sui</dt><dd>{quote.networkFee.paidBy === 'splashz' ? 'Paid by Splashz' : 'Paid from your wallet'}</dd></div>
        <div className="jw-quote-total flex justify-between gap-3 font-bold text-[var(--ink-outline)]"><dt>Leaves your Splashz Wallet</dt><dd className="font-mono tabular-nums">{formatUsdc(BigInt(quote.amountMinor))} USDC</dd></div>
      </dl>
      <p className="mt-3 text-sm font-semibold text-[var(--ink-outline)]">To this address</p>
      <Address value={quote.destination} />
      <p className="mt-2 jw-sub">Check the address. A withdrawal cannot be called back once it is sent. {owner ? 'Your owners sign' : 'The owners sign'} before anything leaves the wallet.</p>
    </div>
  );
}

/** Saved wallets money cannot go out to yet: each with the reason and, while it waits, when it starts. */
function NotReady({ wallets }: { wallets: SavedWallet[] }) {
  return (
    <div className="space-y-2">
      <h4 className="jw-h">Not ready for withdrawals</h4>
      <ul className="space-y-2">
        {wallets.map((w) => {
          const line = moneyOutLine(w.moneyOut ?? { state: 'unproven', askedBy: null });
          return (
            <li key={w.id} className="jw-well flex flex-wrap items-start justify-between gap-2">
              <span className="min-w-0 flex-1 basis-52">
                <span className="block break-words text-sm font-bold text-[var(--ink-outline)]">{w.label}</span>
                <span className="jw-small block">{w.moneyOut?.state === 'waiting' && w.moneyOut.from ? <>You can withdraw to it from <LocalTime value={w.moneyOut.from} options={{ dateStyle: 'medium', timeStyle: 'short' }} />.</> : line.note}</span>
              </span>
              <Pill tone={line.tone}>{line.state}</Pill>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Past({ load }: { load: { data: { withdrawals: OwnWithdrawal[] } | null; error: string | null } }) {
  if (load.error) return <Note tone="error">{load.error}</Note>;
  const past = load.data?.withdrawals ?? [];
  if (past.length === 0) return null;
  return (
    <div>
      <h3 className="jw-h">Withdrawals to your saved wallets</h3>
      <ul className="mt-2 space-y-2">
        {past.slice(0, 6).map((w) => {
          const line = ownWithdrawalLine(w.status);
          return (
            <li key={w.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border-2 border-[var(--mint-slab)] bg-white p-3 text-sm">
              <span className="min-w-0 flex-1 basis-52">
                <span className="block break-words font-semibold tabular-nums text-[var(--ink-outline)]">{formatUsdc(BigInt(w.amountMinor))} USDC to {w.label}</span>
                <span className="jw-small block"><LocalTime value={w.createdAt} options={{ dateStyle: 'medium', timeStyle: 'short' }} />{line.note ? `. ${line.note}` : ''}</span>
              </span>
              <Pill tone={line.tone}>{line.state}</Pill>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
