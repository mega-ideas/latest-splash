'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, CircleAlert, Clock3, Fingerprint, ShieldCheck } from 'lucide-react';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import ApproveScreen from '@/components/approve/ApproveScreen';
import { usePhone } from '@/components/dashboard/Device';
import { approveFacts } from '@/lib/approve/facts';
import { SIGNING_CHANGED_EVENT } from '@/lib/dashboard/phone';
import type { OwnPasskey } from '@/lib/auth/passkey-id';
import { describeSignError, signWithPasskey } from '@/lib/wallet/sui-signers';
import { signTransactionWith } from '@/lib/wallet/other-key';
import { useKeys, type KeyWire } from '@/components/wallet/keys/useKeys';
import { reviewOnDevice, type DeviceReview } from '@/lib/wallet/review-on-device';
import { formatUsdc } from '@/lib/fees/copy';
import { groupAddress } from '@/lib/transfer/addresses';
import { signingItems } from '@/lib/wallet-page/actions';
import { differsFromApproved, differsFromApprovedBatch, type ApprovedPayment } from '@/lib/transfer/approved';
import { declinedByAllLabel } from '@/lib/team/declined-by';
import { call, errorText, type SigningView } from './api';
import ExchangeMessage from './ExchangeMessage';
import type { Made } from './flow';
import { PrimaryButton, QuietButton } from './ui';

/** "5 hours" or "12 minutes" until a request ends, or null when it has no end or has ended. */
function expiresIn(iso: string): string | null {
  const left = Date.parse(iso) - Date.now();
  if (!Number.isFinite(left) || left <= 0) return null;
  const hours = Math.floor(left / 3_600_000);
  if (hours >= 1) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const minutes = Math.max(1, Math.round(left / 60_000));
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** What was reviewed, kept apart from the live request: the bytes and digest the owner looked at are the ones signed. */
type Reviewed = { transactionBytes: string; digest: string; review: DeviceReview };

/**
 * Collecting the owners' signatures (v2 brief 4.1 and 5.4 step 4). Each owner
 * signs on their own device: the device decodes the exact bytes itself
 * (reviewOnDevice, never the server's reading), shows who is paid and how
 * much, and signs those bytes with the owner's own passkey. Splash combines
 * the signatures and submits at the threshold. This panel shows who has
 * signed, lets this person sign if they are one of the signers, and goes on
 * only when the payment has executed.
 */
/** What the panel says about the request it is collecting for: a payment by default; the Wallet page passes its own for a wallet change. */
export type SignLabels = { working: string; done: string; doneNote: string; deadNote: string; restart: string };
const PAYMENT_LABELS: SignLabels = { working: 'Sending the payment', done: 'Paid', doneNote: 'The payment, its record and its receipt happened together.', deadNote: 'Nothing was sent. You can start the payment again.', restart: 'Start a new payment' };
/** A staff member paying alone under their spending rule (`staff_rule_payment`): one signer, and it is them. */
const RULE_LABELS: SignLabels = { working: 'Sending the payment', done: 'Paid', doneNote: 'It was paid from your business wallet, within your spending rule. The payment, its record and its receipt happened together.', deadNote: 'Nothing was sent. You can start the payment again, or ask the owners.', restart: 'Start a new payment' };

/** A batch's signers see every payment, each checked on their own device against the batch they approved (v2 brief 5.6). */
export type ExpectedBatch = Array<ApprovedPayment & { payeeName: string }>;

export default function SignPanel({ initial, expected = null, expectedBatch = null, labels: given = PAYMENT_LABELS, autoReview = false, onExecuted, onRestart, onCancelReview, onNeedPasskey }: { initial: SigningView; expected?: Made['expected']; expectedBatch?: ExpectedBatch | null; labels?: SignLabels; /** Open the review as soon as the request is in front of a signer who must sign: the Approve screen is for nothing else. */ autoReview?: boolean; onExecuted: (digest: string | null) => void; onRestart: () => void; /** What "Not now" does on the phone's Approve screen. */ onCancelReview?: () => void; /** This person has no passkey on this site yet: the page sets one up in place (a dialog) instead of sending them to Settings. Nothing is signed by it; the review stays open for their own tap. */ onNeedPasskey?: () => void }) {
  const [view, setView] = useState<SigningView>(initial);
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const reviewedDigest = useRef<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);
  const headingId = useId();
  const phone = usePhone();
  const autoOpened = useRef(false);
  const isOpen = !['executed', 'failed', 'expired', 'cancelled'].includes(view.status);
  // A change of the wallet's keys may be signed by a backup key, on this screen, by whoever keeps it (lib/wallet/key-plan.ts).
  // The server names one here only where it may sign, so a payment never offers it. Only owners can read the keys.
  const backupIds = isOpen ? view.signers.filter((s) => s.kind === 'backup' && !s.signed).map((s) => s.userId) : [];
  const ring = useKeys(backupIds.length > 0);
  const backups = (ring.data?.keys ?? []).filter((k) => backupIds.includes(k.id));

  const refresh = useCallback(async () => {
    const answer = await call<{ request?: SigningView }>(`/api/wallet/signing-requests/${encodeURIComponent(initial.id)}`);
    const next = answer.body?.request;
    if (!next) return;
    // The request changed under an open review: what was reviewed is no longer what is waiting, so the review closes.
    if (reviewedDigest.current && next.digest !== reviewedDigest.current) {
      reviewedDigest.current = null;
      setReviewed(null);
      setReviewError('The request changed while you were reviewing it. Review it again before you sign.');
    }
    setView(next);
    if (next.status === 'executed' && !done.current) {
      done.current = true;
      onExecuted(next.executedDigest);
    }
  }, [initial.id, onExecuted]);

  useEffect(() => {
    if (['executed', 'failed', 'expired', 'cancelled'].includes(view.status)) return;
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(timer);
  }, [view.status, refresh]);

  function openReview() {
    setReviewError(null);
    try {
      const snapshot = { transactionBytes: view.transactionBytes, digest: view.digest };
      const review = reviewOnDevice({ ...snapshot, bytesHash: view.bytesHash, expect: view.expect as Parameters<typeof reviewOnDevice>[0]['expect'] });
      const wrong = expectedBatch ? differsFromApprovedBatch(review, expectedBatch) : expected ? differsFromApproved(review, expected) : null;
      if (wrong) throw new Error(`${wrong} Do not sign it.`);
      reviewedDigest.current = snapshot.digest;
      setReviewed({ ...snapshot, review });
    } catch (e) {
      reviewedDigest.current = null;
      setReviewed(null);
      setReviewError(e instanceof Error ? e.message : 'This request could not be checked on your device, so do not sign it.');
    }
  }

  // The Approve screen opens a request to review it: the person came to sign.
  useEffect(() => {
    if (!autoReview || autoOpened.current || !view.you.mustSign || view.you.signed || view.status !== 'collecting') return;
    autoOpened.current = true;
    openReview();
    // openReview reads the request in view; it is run once for the first one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoReview, view.you.mustSign, view.you.signed, view.status]);

  async function sign(backup: KeyWire | null = null) {
    if (!reviewed) return;
    // The button is off for a blocked request; this is the same rule where the signing is, in case it is reached another way.
    if (approveFacts(reviewed.review).blocked) {
      setError('This request is not to be signed from here. Do not sign it.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let signature: string;
      if (backup) signature = await signTransactionWith(backup.sign, reviewed.transactionBytes);
      else {
        const key = await call<{ passkey?: OwnPasskey | null }>('/api/stablecoin/wallet');
        const passkey = key.body?.passkey;
        if (!passkey && onNeedPasskey) {
          // The review stays open: once the passkey is set up, the person signs with their own tap.
          onNeedPasskey();
          return;
        }
        if (!passkey) throw new Error('Your passkey is not set up on this device yet. Set it up in Settings, then sign.');
        signature = (await signWithPasskey(passkey, reviewed.transactionBytes)).signature;
      }
      const answer = await call<{ request?: SigningView }>(`/api/wallet/signing-requests/${encodeURIComponent(view.id)}/signatures`, { body: { signature, digest: reviewed.digest, ...(backup ? { signer: backup.id } : {}) } });
      if (!answer.ok || !answer.body?.request) throw new Error(errorText(answer, 'The signature was not accepted.'));
      setView(answer.body.request);
      reviewedDigest.current = null;
      setReviewed(null);
      // The tab bar's count of what waits for this person is looked at again at once.
      window.dispatchEvent(new Event(SIGNING_CHANGED_EVENT));
      if (answer.body.request.status === 'executed' && !done.current) {
        done.current = true;
        onExecuted(answer.body.request.executedDigest);
      }
    } catch (e) {
      setError(describeSignError(e));
    } finally {
      setBusy(false);
    }
  }

  const finished = view.status === 'executed';
  const dead = ['failed', 'expired', 'cancelled'].includes(view.status);
  // A staff member's payment under their rule has one signer, the staff member: the wording is theirs, not the owners'.
  const underRule = (view.purpose ?? initial.purpose) === 'staff_rule_payment';
  const labels = underRule ? RULE_LABELS : given;
  const review = reviewed?.review ?? null;
  const opens = review?.actions.filter((a) => a.type === 'open_intent') ?? [];
  const pays = review?.actions.filter((a) => a.type === 'pay_intent') ?? [];
  const isBatch = opens.length > 1;
  const open = review?.actions.find((a) => a.type === 'open_intent');
  const pay = review?.actions.find((a) => a.type === 'pay_intent');
  const withdraw = review?.actions.find((a) => a.type === 'withdraw');
  const withdrawn = (review?.actions.filter((a) => a.type === 'withdraw') ?? []).reduce((sum, a) => sum + (a.type === 'withdraw' ? BigInt(a.amountMinor) : 0n), 0n);
  // Under a rule the money leaves in the command that pays, as a draw on the person's allowance.
  const drawn = pay && pay.type === 'pay_intent' && pay.underRule ? BigInt(pay.underRule.withdrawalMinor) : null;
  const items = review ? signingItems(review.actions as Parameters<typeof signingItems>[0]) : [];
  // A batch repeats the same few commands once per payment: each is said once, with how many times.
  const counted = new Map<string, { item: (typeof items)[number]; times: number }>();
  for (const item of items.filter((i) => !i.covered)) {
    const key = `${item.line}|${item.fields.map((f) => `${f.label}=${f.value}`).join(';')}`;
    const seen = counted.get(key);
    if (seen) seen.times += 1;
    else counted.set(key, { item, times: 1 });
  }
  const steps = [...counted.values()].map(({ item, times }) => (times > 1 ? { ...item, line: `${item.line.replace(/\.$/, '')}, ${times} times, once for each payment.` } : item));
  // One reading of the bytes for the whole panel (it never throws). A command the page cannot word, a payment that does more than it says, an amount that does not add up and a rate that cannot be shown are never signed: the owner would be signing something that is not on the screen.
  const facts = review ? approveFacts(review) : null;
  const blocked = facts ? facts.blocked : items.some((i) => i.unknown);
  const blockedReason = facts?.blockedReason ?? 'Part of this request cannot be shown here, so it cannot be signed from this screen.';
  // The rate the intent in the bytes carries, for a payment that is not in USDC.
  const rate = facts && !isBatch ? facts.payments[0]?.rate ?? null : null;

  // Every signature needed is in (or the request is with the network): it is being sent, never "waiting for the others".
  const sending = !finished && !dead && (view.status === 'submitting' || view.status === 'unknown' || view.signedWeight >= view.threshold);
  const youSign = view.you.mustSign && !view.you.signed;
  const canSign = youSign || backups.length > 0;
  const replacing = view.signers.some((s) => s.kind === 'replaced');
  const ownerNumber = new Map(view.signers.filter((s) => (s.kind ?? 'owner') === 'owner').map((s, i) => [s.userId, i + 1]));
  const signerName = (s: SigningView['signers'][number]) => {
    if (underRule) return 'You';
    if (s.kind === 'replaced') return 'The lost key';
    if (s.kind !== 'backup') return `Owner ${ownerNumber.get(s.userId)}`;
    const k = ring.data?.keys.find((x) => x.id === s.userId);
    return k ? (k.kind === 'spare' ? 'Spare key' : `Backup key, ${k.holderName}`) : 'Backup key';
  };
  const sendingNote = view.status === 'unknown' ? 'Sent to Sui. Splashz is waiting for the network to confirm it; nothing else is needed from you.' : 'Sending to Sui…';
  // On a phone an open review is the whole screen (v2 brief 5.10): who is paid comes first, and where the signatures stand is one line of it.
  if (phone && review && !finished && !dead && view.you.mustSign && !view.you.signed) {
    return (
      <section aria-label="Approve" aria-live="polite">
        <ApproveScreen
          review={review}
          names={isBatch ? (expectedBatch ?? []).map((e) => e.payeeName) : [expected?.payeeName]}
          busy={busy}
          error={error}
          onSign={() => void sign()}
          onCancel={() => {
            reviewedDigest.current = null;
            setReviewed(null);
            onCancelReview?.();
          }}
          expiresIn={expiresIn(view.expiresAt)}
          signed={view.signedWeight}
          needed={view.threshold}
          withinRule={underRule}
          replacing={replacing}
          declined={view.declinedBy ? declinedByAllLabel(view.declinedBy) : null}
        />
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4 rounded-2xl border border-[var(--jd-sub)]/15 bg-white p-4 sm:p-5" aria-live="polite">
      <div className="flex items-center gap-3">
        <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${finished ? 'bg-[var(--ok-bg)] text-[var(--jd-teal)]' : dead ? 'bg-[var(--error-bg)] text-[var(--error)]' : 'bg-[var(--warn-bg)] text-[var(--warn-ink)]'}`}>
          {finished ? <Check className="h-5 w-5" aria-hidden="true" /> : dead ? <CircleAlert className="h-5 w-5" aria-hidden="true" /> : <Clock3 className="h-5 w-5" aria-hidden="true" />}
        </span>
        <div>
          <h3 id={headingId} className="text-base font-extrabold text-[var(--jd-ink)]">
            {finished ? labels.done : dead ? (view.status === 'expired' ? 'The request expired' : 'This did not go through') : view.status === 'submitting' || view.status === 'unknown' ? labels.working : underRule ? 'Waiting for your signature' : 'Waiting for signatures'}
          </h3>
          <p className="text-[13px] text-[var(--jd-sub)]">
            {finished ? labels.doneNote : dead ? labels.deadNote : sending ? sendingNote : underRule ? 'This is within your spending rule, so you sign it yourself with your passkey. No one else has to.' : `${view.signedWeight} of ${view.threshold} needed. ${replacing ? 'The keys that are left sign.' : 'Each owner signs on their own device.'}`}
          </p>
        </div>
      </div>

      <ul className="grid gap-2 sm:grid-cols-2">
        {view.signers.map((s) => (
          <li key={s.userId} className="flex min-h-11 items-center gap-2 rounded-lg bg-[var(--jd-mint-bg)] px-3 text-sm text-[var(--jd-text)]">
            {s.signed ? <Check className="h-4 w-4 text-[var(--jd-teal)]" aria-hidden="true" /> : <Clock3 className="h-4 w-4 text-[var(--jd-sub)]" aria-hidden="true" />}
            <span className="min-w-0 break-words font-semibold">{signerName(s)}</span>
            <span className="text-[13px] text-[var(--jd-sub)]">{s.kind === 'replaced' ? 'is not asked' : s.signed ? 'signed' : s.declined ? 'declined' : 'not yet'}</span>
          </li>
        ))}
      </ul>

      {/* Everyone who declined, by name and title, to the people of this business still signing: History says the first two, this says all. */}
      {view.declinedBy ? <p className="break-words text-[13px] leading-5 text-[var(--jd-sub)]" data-testid="declined-by">{declinedByAllLabel(view.declinedBy)}</p> : null}

      {/* A staff member's exchange payment: whether its Travel Rule message has gone, read from the server each time the payment is shown, with the way to send it again. */}
      {underRule && !finished && !dead && view.you.requested ? <ExchangeMessage signingId={view.id} /> : null}

      {!finished && !dead && canSign ? (
        review ? (
          <div className="space-y-3 rounded-xl border border-[var(--jd-teal)]/30 bg-[var(--jd-mint-bg)] p-4">
            <p className="flex items-center gap-2 text-sm font-bold text-[var(--jd-ink)]"><ShieldCheck className="h-4 w-4" aria-hidden="true" />Checked on this device</p>
            <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              {isBatch ? (
                <>
                  <dt className="text-[var(--jd-sub)]">Pays</dt>
                  <dd className="min-w-0 text-[var(--jd-ink)]">
                    <span className="block font-mono text-[13px]">{opens.length} payments in one transaction</span>
                    <ol className="mt-2 space-y-2">
                      {opens.map((o, i) => (
                        <li key={`${i}-${o.type === 'open_intent' ? o.recipient : ''}`} className="rounded-lg bg-white p-2.5">
                          {o.type === 'open_intent' ? (
                            <>
                              <span className="flex flex-wrap items-baseline justify-between gap-2">
                                <span className="font-semibold">{expectedBatch?.[i]?.payeeName ? `${i + 1}. ${expectedBatch[i].payeeName}` : `Payment ${i + 1}`}</span>
                                <span className="font-mono text-[13px]">{formatUsdc(BigInt(o.amountMinor))} USDC</span>
                              </span>
                              <span className="mt-0.5 block break-all font-mono text-[13px] leading-5 text-[var(--jd-text)]">{groupAddress(normalizeSuiAddress(o.recipient))}</span>
                              {pays[i] && pays[i].type === 'pay_intent' ? <span className="block text-[13px] text-[var(--jd-sub)]">{`Splashz fee at most ${formatUsdc(BigInt(pays[i].maxFeeMinor ?? '0'))} USDC`}</span> : null}
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </dd>
                  <dt className="text-[var(--jd-sub)]">Leaves your wallet at most</dt>
                  <dd className="font-mono text-[13px] text-[var(--jd-ink)]">{formatUsdc(withdrawn)} USDC</dd>
                </>
              ) : null}
              {!isBatch && open && open.type === 'open_intent' ? (
                <>
                  <dt className="text-[var(--jd-sub)]">Pays</dt>
                  <dd className="font-mono text-[13px] text-[var(--jd-ink)]">{formatUsdc(BigInt(open.amountMinor))} USDC</dd>
                  <dt className="text-[var(--jd-sub)]">To</dt>
                  <dd className="min-w-0 text-[var(--jd-ink)]">
                    {expected?.payeeName ? <span className="block font-semibold">{expected.payeeName}</span> : null}
                    <span className="block break-all font-mono text-[13px] leading-5">{groupAddress(normalizeSuiAddress(open.recipient))}</span>
                  </dd>
                </>
              ) : null}
              {!isBatch && pay && pay.type === 'pay_intent' ? (
                <>
                  <dt className="text-[var(--jd-sub)]">Splashz fee at most</dt>
                  <dd className="font-mono text-[13px] text-[var(--jd-ink)]">{formatUsdc(BigInt(pay.maxFeeMinor))} USDC</dd>
                </>
              ) : null}
              {!isBatch && rate ? (
                <>
                  <dt className="text-[var(--jd-sub)]">Rate</dt>
                  <dd className="text-[var(--jd-ink)]">
                    <span className="block font-mono text-[13px]">{rate.text}</span>
                    <span className="block text-[13px] text-[var(--jd-sub)]">About {rate.receiveApprox} before the payout partner&rsquo;s fee</span>
                  </dd>
                </>
              ) : null}
              {!isBatch && withdraw && withdraw.type === 'withdraw' ? (
                <>
                  <dt className="text-[var(--jd-sub)]">Leaves your wallet at most</dt>
                  <dd className="font-mono text-[13px] text-[var(--jd-ink)]">{formatUsdc(BigInt(withdraw.amountMinor))} USDC</dd>
                </>
              ) : null}
              {!isBatch && drawn !== null ? (
                <>
                  <dt className="text-[var(--jd-sub)]">Leaves your wallet at most</dt>
                  <dd className="min-w-0 text-[var(--jd-ink)]">
                    <span className="block font-mono text-[13px]">{formatUsdc(drawn)} USDC</span>
                    <span className="block text-[13px] text-[var(--jd-sub)]">Taken under your spending rule. What the fee does not use stays in the wallet.</span>
                  </dd>
                </>
              ) : null}
              {steps.length > 0 ? (
                <>
                  <dt className="text-[var(--jd-sub)]">This will</dt>
                  <dd className="min-w-0 text-[var(--jd-ink)]">
                    <ul className="space-y-3">
                      {steps.map((item, n) => (
                        <li key={`${n}-${item.line}`} className={item.unknown || facts?.unexpected.some((u) => u.line === item.line) ? 'font-semibold text-[var(--error)]' : undefined}>
                          <span className="block">{item.line}</span>
                          {item.fields.length > 0 ? (
                            <dl className="mt-1 grid gap-x-3 gap-y-1 text-[13px] sm:grid-cols-[auto_1fr]">
                              {item.fields.map((f) => (
                                <div key={`${f.label}-${f.value}`} className="contents">
                                  <dt className="text-[var(--jd-sub)]">{f.label}</dt>
                                  <dd className={`min-w-0 break-all font-mono leading-5 text-[var(--jd-ink)]`}>{f.address ? groupAddress(normalizeSuiAddress(f.value)) : f.value}</dd>
                                </div>
                              ))}
                            </dl>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              ) : null}
              <dt className="text-[var(--jd-sub)]">Transaction code</dt>
              <dd className="font-mono text-[13px] font-bold text-[var(--jd-ink)]">{review.code}</dd>
            </dl>
            <p className="text-sm leading-5 text-[var(--jd-sub)]">If your WhatsApp message shows a different code, do not sign. Opening this page from a link signs nothing; only your passkey does.</p>
            {blocked ? <p role="alert" className="text-sm font-semibold text-[var(--error)]">{blockedReason} Do not sign it.</p> : null}
            {error ? <p role="alert" className="text-sm font-medium text-[var(--error)]">{error}</p> : null}
            <div className="flex flex-wrap gap-2">
              {youSign ? (
                <PrimaryButton type="button" disabled={busy || blocked} onClick={() => void sign()}>
                  <Fingerprint className="h-4 w-4" aria-hidden="true" />
                  {busy ? 'Waiting for your passkey…' : 'Sign with your passkey'}
                </PrimaryButton>
              ) : null}
              {backups.map((k, i) => {
                const Button = !youSign && i === 0 ? PrimaryButton : QuietButton;
                return (
                  <Button key={k.id} type="button" disabled={busy || blocked} onClick={() => void sign(k)}>
                    <Fingerprint className="h-4 w-4" aria-hidden="true" />
                    {k.kind === 'spare' ? 'Sign with your spare key' : `Sign with ${k.holderName}’s key`}
                  </Button>
                );
              })}
              <QuietButton type="button" onClick={() => { reviewedDigest.current = null; setReviewed(null); }}>Cancel</QuietButton>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <PrimaryButton type="button" onClick={openReview}>
              <Fingerprint className="h-4 w-4" aria-hidden="true" />
              Review and sign
            </PrimaryButton>
            {reviewError ? <p role="alert" className="text-sm font-medium text-[var(--error)]">{reviewError}</p> : null}
          </div>
        )
      ) : null}
      {!finished && !dead && !sending && !view.you.mustSign && !underRule && backups.length === 0 ? <p className="text-sm text-[var(--jd-text)]">The owners have been told on WhatsApp and in their Splashz inbox. This page updates when they sign.</p> : null}
      {!finished && !dead && view.you.signed && !sending ? <p className="text-sm font-semibold text-[var(--jd-teal)]">{underRule ? 'You have signed. Sending the payment.' : 'You have signed. Waiting for the others.'}</p> : null}
      {dead ? <QuietButton type="button" onClick={onRestart}>{labels.restart}</QuietButton> : null}
    </section>
  );
}
