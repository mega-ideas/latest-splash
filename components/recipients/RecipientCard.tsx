'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, BadgeCheck, CircleAlert, Loader2, MailCheck, Send, ShieldOff, Trash2 } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import { call, errorText } from '@/components/transfer/api';
import { Address, CopyButton } from '@/components/wallet/parts';
import { formatUsdc } from '@/lib/fees/copy';
import { crossChainLabel } from '@/lib/transfer/addresses';
import { actionsFor, removeWords, type Action, type Entry, type PaidPayee, type Tone } from '@/lib/recipients-page/view';

const LABELS: Record<Action, string> = {
  send_proof: 'Send proof link',
  approve: 'Approve for payment',
  withdraw_proof: 'Withdraw the proof',
  remove: 'Delete',
};

type Result = { link: string | null; emailedTo: string | null; expiresAt: string } | null;

/** A payment from `GET /api/wallet/transfers`, with the amount the list carries. */
export type PaidRow = PaidPayee & { amountMinor?: string };

/** The payments to one recipient, or null when this role may not read them. */
export type Payments = PaidRow[] | null;

const PAYMENT_WORDS: Record<string, { label: string; tone: Tone }> = {
  settled: { label: 'Paid', tone: 'ok' },
  on_the_way: { label: 'On its way', tone: 'wait' },
  awaiting_signatures: { label: 'Waiting for signatures', tone: 'wait' },
  asked_owners: { label: 'Waiting for an owner', tone: 'wait' },
  failed: { label: 'Did not go through', tone: 'bad' },
  declined: { label: 'Declined by an owner', tone: 'bad' },
  expired: { label: 'Expired before it was signed', tone: 'bad' },
  withdrawn: { label: 'Withdrawn', tone: 'bad' },
};

export const pillClass = (tone: Tone) => `jd-pill ${tone === 'ok' ? 'jd-pill-ok' : tone === 'bad' ? 'jd-pill-bad' : 'jd-pill-wait'}`;

export function initialsOf(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return (words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? '?').slice(0, 2)).toUpperCase();
}

let regions: Intl.DisplayNames | null = null;
/** "Malaysia" for "MY"; the code itself when the name is not known. */
export function countryName(code: string): string {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return code;
  try {
    regions ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return regions.of(c) ?? c;
  } catch {
    return c;
  }
}

/** What kind of account it is, as the list names it. */
export function typeLabel(entry: Pick<Entry, 'kind' | 'subtitle'>): string {
  switch (entry.kind) {
    case 'splash_business':
      return 'Splashz business';
    case 'exchange':
      return 'Exchange account';
    case 'self_custody':
      return 'Wallet on Sui';
    case 'cross_chain': {
      const chain = entry.subtitle.split(' · ')[0] ?? '';
      return chain && chain !== 'Another chain' ? `Wallet on ${crossChainLabel(chain)}` : 'Wallet on another chain';
    }
    default:
      return 'Bank account';
  }
}

const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const usdcOf = (minor: string | undefined) => {
  try {
    return minor ? `${formatUsdc(BigInt(minor))} USDC` : '—';
  } catch {
    return '—';
  }
};

/**
 * One recipient: what it is, where it stands (in words, never colour alone),
 * the payments made to it, and the few things this person may do about it.
 * The buttons are exactly the ones the server would accept from this role
 * (lib/recipients-page/view.ts `actionsFor`); each one that cannot be undone
 * asks first, in its own step on the page.
 */
export default function RecipientCard({
  entry,
  role,
  onPolicy,
  onChanged,
  onBack,
  onRemoved,
  payments,
  startWith = null,
}: {
  entry: Entry;
  role: string;
  /** Whether the spending policy on the chain still allows this address; null when it could not be read. */
  onPolicy: boolean | null;
  onChanged: () => void;
  onBack: () => void;
  onRemoved: (name: string) => void;
  payments: Payments;
  /** Opened from the list's delete button: go straight to the delete step. */
  startWith?: 'remove' | null;
}) {
  const actions = actionsFor(entry, role);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [confirming, setConfirming] = useState<'remove' | 'withdraw_proof' | 'approve' | null>(startWith && actions.includes(startWith) ? startWith : null);
  const owner = role === 'OWNER';

  async function run(action: Action) {
    setBusy(action);
    setError(null);
    let answer;
    if (action === 'send_proof') {
      answer = await call<{ link: string | null; emailedTo: string | null; expiresAt: string }>(`/api/recipients/${encodeURIComponent(entry.id)}/ownership-proof`, { method: 'POST', body: {} });
      if (answer.ok && answer.body) setResult({ link: answer.body.link, emailedTo: answer.body.emailedTo, expiresAt: answer.body.expiresAt });
    } else if (action === 'approve') {
      answer = await call(`/api/recipients/${encodeURIComponent(entry.id)}/approval`, { method: 'POST', body: {} });
    } else if (action === 'withdraw_proof') {
      answer = await call(`/api/recipients/${encodeURIComponent(entry.id)}/ownership-proof`, { method: 'DELETE' });
    } else {
      answer = await call(entry.source === 'beneficiary' ? `/api/wallet/payouts/beneficiaries/${encodeURIComponent(entry.id)}` : `/api/recipients/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
    }
    setBusy(null);
    setConfirming(null);
    if (!answer.ok) {
      setError(errorText(answer, 'That did not go through. Nothing was changed.'));
      return;
    }
    if (action === 'remove') onRemoved(entry.name);
    else if (action !== 'send_proof') onChanged();
  }

  const asked = (action: Action) => {
    if (action === 'remove' || action === 'withdraw_proof' || action === 'approve') setConfirming(action);
    else void run(action);
  };

  // "Keep them" from the list's delete button goes back to the list, as it came.
  const notYet = () => (startWith && confirming === startWith ? onBack() : setConfirming(null));

  const back = (
    <button type="button" onClick={onBack} className="jd-rc-back">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      Recipients
    </button>
  );

  const errorNote = error ? (
    <p role="alert" className="jd-rc-error-box">
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {error}
    </p>
  ) : null;

  if (confirming === 'remove') {
    return (
      <section className="dash-block jd-rc-card" aria-labelledby="rc-confirm-title">
        {back}
        <div className="jd-rc-panel jd-rc-del">
          <span className="jd-rc-panel-title">
            <span className="jd-rc-del-icon"><Trash2 className="h-4 w-4" aria-hidden="true" /></span>
            <span id="rc-confirm-title">Delete {entry.name}?</span>
          </span>
          <p>{removeWords(entry, onPolicy)}</p>
          {onPolicy !== false && (entry.kind === 'self_custody' || entry.kind === 'exchange') && entry.source === 'saved' ? (
            <Link href="/dashboard/settings#policy" className="jd-rc-link self-start">Open Settings to stop allowing it</Link>
          ) : null}
          <small>You will not be able to pay them from Splashz until you add them again.</small>
          {errorNote}
          <span className="flex flex-wrap gap-2.5">
            <button type="button" disabled={busy !== null} onClick={() => void run('remove')} className="jd-rc-btn-del">
              {busy === 'remove' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
              {busy === 'remove' ? 'Deleting…' : 'Delete recipient'}
            </button>
            <button type="button" disabled={busy !== null} onClick={notYet} className="dash-btn dash-btn-ghost jd-rc-btn">Keep them</button>
          </span>
        </div>
      </section>
    );
  }

  if (confirming === 'withdraw_proof') {
    return (
      <section className="dash-block jd-rc-card" aria-labelledby="rc-confirm-title">
        {back}
        <div className="jd-rc-panel jd-rc-del">
          <span className="jd-rc-panel-title">
            <span className="jd-rc-del-icon"><ShieldOff className="h-4 w-4" aria-hidden="true" /></span>
            <span id="rc-confirm-title">Withdraw the proof?</span>
          </span>
          <p>No payment can go to {entry.name} until the supplier proves the wallet again. A spending rule that allows this wallet stops working for it.</p>
          {errorNote}
          <span className="flex flex-wrap gap-2.5">
            <button type="button" disabled={busy !== null} onClick={() => void run('withdraw_proof')} className="jd-rc-btn-del">
              {busy === 'withdraw_proof' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {busy === 'withdraw_proof' ? 'Working…' : 'Withdraw the proof'}
            </button>
            <button type="button" disabled={busy !== null} onClick={notYet} className="dash-btn dash-btn-ghost jd-rc-btn">Not yet</button>
          </span>
        </div>
      </section>
    );
  }

  if (confirming === 'approve') {
    return (
      <section className="dash-block jd-rc-card" aria-labelledby="rc-confirm-title">
        {back}
        <div className="jd-rc-panel">
          <span className="jd-rc-panel-title">
            <span className="jd-rc-tile"><BadgeCheck className="h-5 w-5" aria-hidden="true" /></span>
            <span id="rc-confirm-title">Approve this address for payment?</span>
          </span>
          <p>Approving makes this address one that can be paid. Check every character against what {entry.name} gave you before you go on.</p>
          <dl className="jd-rc-dl">
            <div><dt>Recipient</dt><dd>{entry.name}</dd></div>
            <div><dt>Type</dt><dd>{typeLabel(entry)}</dd></div>
            <div><dt>Screening</dt><dd>Passed. The address was screened clean.</dd></div>
            <div>
              <dt>Address</dt>
              <dd>
                <span className="jd-rc-addr">
                  <Address value={entry.address} />
                  <CopyButton value={entry.address} label="Copy the address" />
                </span>
              </dd>
            </div>
          </dl>
          {errorNote}
          <span className="flex flex-wrap gap-2.5">
            <button type="button" disabled={busy !== null} onClick={() => void run('approve')} className="dash-btn dash-btn-gold jd-rc-btn">
              {busy === 'approve' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <BadgeCheck className="h-4 w-4" aria-hidden="true" />}
              {busy === 'approve' ? 'Working…' : 'Approve for payment'}
            </button>
            <button type="button" disabled={busy !== null} onClick={notYet} className="dash-btn dash-btn-ghost jd-rc-btn">Not yet</button>
          </span>
        </div>
      </section>
    );
  }

  const settled = (payments ?? []).filter((p) => p.status === 'settled');
  let settledMinor = 0n;
  for (const p of settled) {
    try {
      settledMinor += BigInt(p.amountMinor ?? '0');
    } catch {
      /* an amount that is not a number is left out of the total */
    }
  }

  return (
    <section className="dash-block jd-rc-card" aria-labelledby="rc-name">
      {back}

      <div className="jd-rc-who">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="jd-rc-ini is-lg" aria-hidden="true">{initialsOf(entry.name)}</span>
          <span className="min-w-0">
            <h2 id="rc-name" className="jd-rc-who-name">{entry.name}</h2>
            <span className="jd-rc-who-sub">{[typeLabel(entry), entry.country ? countryName(entry.country) : ''].filter(Boolean).join(' · ')}</span>
          </span>
        </span>
        {actions.length > 0 ? (
          <span className="flex flex-wrap gap-2">
            {actions.map((action) =>
              action === 'approve' || action === 'send_proof' ? (
                <button key={action} type="button" disabled={busy !== null} onClick={() => asked(action)} className="dash-btn dash-btn-gold jd-rc-btn" aria-label={`${LABELS[action]}: ${entry.name}`}>
                  {busy === action ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : action === 'send_proof' ? <Send className="h-4 w-4" aria-hidden="true" /> : <BadgeCheck className="h-4 w-4" aria-hidden="true" />}
                  {LABELS[action]}
                </button>
              ) : action === 'remove' ? (
                <button key={action} type="button" disabled={busy !== null} onClick={() => asked(action)} className="dash-btn dash-btn-ghost jd-rc-btn" aria-label={`Delete ${entry.name}`}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {LABELS[action]}
                </button>
              ) : (
                <button key={action} type="button" disabled={busy !== null} onClick={() => asked(action)} className="dash-btn dash-btn-ghost jd-rc-btn" aria-label={`${LABELS[action]}: ${entry.name}`}>
                  <ShieldOff className="h-4 w-4" aria-hidden="true" />
                  {LABELS[action]}
                </button>
              ),
            )}
          </span>
        ) : null}
      </div>
      {actions.includes('send_proof') ? <p className="text-[14px] leading-5 text-[var(--jd-sub)]">Sending the link again replaces the earlier link, which stops working.</p> : null}

      {result ? (
        <div role="status" className="jd-rc-panel">
          {result.emailedTo ? (
            <p className="flex items-start gap-2"><MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--jd-mint-ink)]" aria-hidden="true" /><span>The link was emailed to {result.emailedTo}. It works once and expires on {result.expiresAt.slice(0, 10)}.</span></p>
          ) : null}
          {result.link && owner ? (
            <>
              <p>{result.emailedTo ? 'You can also pass the link on yourself:' : 'No email is on file, so pass this link to the supplier yourself. It works once and expires on ' + result.expiresAt.slice(0, 10) + '.'}</p>
              <span className="jd-rc-addr">
                <span className="min-w-0 flex-1 rounded-lg bg-white p-2"><Address value={result.link} /></span>
                <CopyButton value={result.link} label="Copy the proof link" />
              </span>
            </>
          ) : null}
        </div>
      ) : null}

      {errorNote}

      <dl className="jd-rc-dl">
        {entry.address ? (
          <div>
            <dt>Address</dt>
            <dd>
              <span className="jd-rc-addr">
                <code>{entry.address}</code>
                <CopyButton value={entry.address} label="Copy the address" />
              </span>
            </dd>
          </div>
        ) : entry.masked ? (
          <div><dt>Account</dt><dd><span className="jd-rc-mono">{entry.masked}</span></dd></div>
        ) : null}
        <div><dt>{entry.kind === 'splash_business' ? 'Paid so far' : entry.kind === 'bank' ? 'Account' : 'Network'}</dt><dd>{entry.subtitle}</dd></div>
        {entry.country ? <div><dt>Country</dt><dd>{countryName(entry.country)}</dd></div> : null}
        <div>
          <dt>Check</dt>
          <dd>
            <span className={pillClass(entry.state.tone)}>{entry.state.label}</span>
            <small>{entry.state.detail}</small>
          </dd>
        </div>
        {entry.kind !== 'bank' && entry.kind !== 'splash_business' ? (
          <div>
            <dt>Paid so far</dt>
            <dd>
              {payments === null
                ? <small>Payments are not shown to your role.</small>
                : `${payments.length} ${payments.length === 1 ? 'payment' : 'payments'}${settled.length > 0 ? ` · ${formatUsdc(settledMinor)} USDC paid` : ''}`}
            </dd>
          </div>
        ) : null}
      </dl>

      {entry.kind === 'bank' ? (
        <p className="text-[14px] leading-6 text-[var(--jd-sub)]">
          Payouts to a bank account are in <Link href="/dashboard/history" className="jd-rc-link">History</Link>.
        </p>
      ) : payments && payments.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="jd-rc-sub-h">Recent payments</h3>
          <div className="overflow-x-auto">
            <table className="jd-rc-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col" className="is-num">Amount</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {payments.slice(0, 5).map((p) => {
                  const words = PAYMENT_WORDS[p.status] ?? { label: p.status.replace(/_/g, ' '), tone: 'wait' as const };
                  return (
                    <tr key={p.id}>
                      <td><LocalTime value={p.createdAt} format="date" locale="en-GB" options={DAY} /></td>
                      <td className="is-num"><span className="jd-rc-mono">{usdcOf(p.amountMinor)}</span></td>
                      <td><span className={pillClass(words.tone)}>{words.label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Link href="/dashboard/history" className="jd-rc-link self-start">Every payment in History</Link>
        </div>
      ) : payments ? (
        <p className="text-[14px] text-[var(--jd-sub)]">No payments to {entry.name} yet.</p>
      ) : null}
    </section>
  );
}
