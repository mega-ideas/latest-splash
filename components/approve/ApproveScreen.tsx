'use client';

import { ChevronDown, Fingerprint, Loader2, ShieldCheck, TriangleAlert } from 'lucide-react';

import PhoneBar from '@/components/dashboard/PhoneBar';
import { approveFacts, type ApprovePayment } from '@/lib/approve/facts';
import type { DeviceReview } from '@/lib/wallet/review-on-device';
import { normalizeSuiAddress } from '@mysten/sui/utils';
import { groupAddress } from '@/lib/transfer/addresses';
import '@/styles/jade-approve.css';

/**
 * The approver's passkey sign screen, on a phone (v2 brief 5.10): the most
 * important phone screen. It shows who is paid, how much, in what asset, the
 * fee bound and the rate, every one of them read from the exact bytes on this
 * device (reviewOnDevice, via approveFacts), then one 56px button for the
 * passkey. The sign panel that renders this keeps the bytes that were
 * reviewed and signs those and no others; this component only shows them.
 *
 * The button sits in a bar at the foot, clear of the home indicator, and the
 * tab bar steps aside for it.
 */
export default function ApproveScreen({
  review,
  names = [],
  busy,
  error,
  onSign,
  onCancel,
  expiresIn,
  signed,
  needed,
  withinRule = false,
  replacing = false,
  declined = null,
}: {
  review: DeviceReview;
  /** The payees' names as the page knew them, in the order of the payments. Shown beside the address from the bytes, never instead of it. */
  names?: Array<string | null | undefined>;
  busy: boolean;
  error: string | null;
  onSign: () => void;
  onCancel: () => void;
  /** "5 hours" or "12 minutes", when the request has an end. */
  expiresIn?: string | null;
  /** Where the signatures stand: how many are in, and how many are needed. */
  signed?: number;
  needed?: number;
  /** A staff member's own payment under their spending rule: one signer, and it is them. */
  withinRule?: boolean;
  /** A lost key is being replaced: the keys that are left sign, not every owner. */
  replacing?: boolean;
  /** Who has declined this request, said in full ("Declined by Aisha (CFO) and Ben (Finance lead)"), when anyone has. */
  declined?: string | null;
}) {
  const facts = approveFacts(review, { names });
  const blocked = facts.blocked;
  const first = facts.payments[0] ?? null;

  return (
    <div className="jd-ap space-y-4 pb-32" data-testid="approve-screen">
      {/* First, above the amount: a request that is not to be signed says so before it says what it pays. */}
      {blocked ? (
        <p role="alert" className="jd-ap-alert">
          <TriangleAlert className="h-4 w-4" aria-hidden="true" />
          {facts.blockedReason} Do not sign it.
        </p>
      ) : null}
      <section aria-labelledby="approve-heading" className="jd-ap-hero">
        <p id="approve-heading" className="jd-ap-hero-label">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          Checked on this device
        </p>
        {facts.kind === 'payment' && first ? (
          <>
            <p className="jd-ap-hero-label mt-3">You are approving</p>
            <p className="jd-ap-amount">
              {first.amount}
              <small>USDC</small>
            </p>
            <p className="jd-ap-hero-to">{first.payeeName ? `to ${first.payeeName}` : 'to the address below'}</p>
            {first.kindLabel ? <p className="jd-ap-hero-sub">{first.kindLabel} · USDC on Sui</p> : null}
          </>
        ) : facts.kind === 'batch' ? (
          <>
            <p className="jd-ap-hero-label mt-3">You are approving</p>
            <p className="jd-ap-headline">{facts.headline}</p>
          </>
        ) : (
          <>
            <p className="jd-ap-hero-label mt-3">You are approving</p>
            <p className="jd-ap-headline">{facts.headline}</p>
          </>
        )}
        {facts.leavesAtMost || withinRule || (signed !== undefined && needed !== undefined) ? (
          <div className="jd-ap-hero-foot">
            {facts.leavesAtMost ? (
              <p>
                At most <b>{facts.leavesAtMost} USDC</b> leaves your wallet.
              </p>
            ) : null}
            {/* The fee bound and the rate are in the first screenful, not below it: they are what the amount is not. */}
            {facts.kind === 'payment' && first?.maxFee ? (
              <p>
                Splashz fee at most <b>{first.maxFee} USDC</b>.
              </p>
            ) : null}
            {facts.kind === 'payment' && first?.rate ? (
              <p>
                <b>{first.rate.text}</b>, about {first.rate.receiveApprox} before the payout partner&rsquo;s fee.
              </p>
            ) : null}
            {withinRule ? (
              <p>Within your spending rule, so you sign this yourself with your passkey.{expiresIn ? ` Expires in ${expiresIn}.` : ''}</p>
            ) : signed !== undefined && needed !== undefined ? (
              <p>{signed} of {needed} signatures so far. {replacing ? 'The keys that are left sign.' : 'Each owner signs on their own device.'}{expiresIn ? ` Expires in ${expiresIn}.` : ''}</p>
            ) : null}
            {declined ? <p>{declined}</p> : null}
          </div>
        ) : null}
      </section>

      {facts.kind === 'payment' && first ? (
        <dl className="divide-y jd-ap-card is-quiet jd-ap-facts">
          <Row label="Pays">
            {first.payeeName ? <span className="jd-ap-strong">{first.payeeName}</span> : null}
            {first.recipient ? <span className="jd-ap-addr">{first.recipient}</span> : <span className="jd-ap-small">A bank account, through the payout partner</span>}
            {first.kindLabel ? <span className="jd-ap-small">{first.kindLabel}</span> : null}
          </Row>
          <Row label="Amount"><Num>{first.amount} USDC</Num></Row>
          <Row label="Asset"><span className="jd-ap-strong">USDC</span><span className="jd-ap-small">A US dollar stablecoin on Sui</span></Row>
          <Row label="Splashz fee at most">{first.maxFee ? <Num>{first.maxFee} USDC</Num> : <span className="jd-ap-small">Not shown</span>}</Row>
          {first.rate ? (
            <Row label="Rate">
              <Num>{first.rate.text}</Num>
              <span className="jd-ap-small">About {first.rate.receiveApprox} before the payout partner&rsquo;s fee</span>
            </Row>
          ) : null}
        </dl>
      ) : null}

      {facts.kind === 'batch' ? (
        <ol className="space-y-3">
          {facts.payments.map((p, i) => (
            <li key={`${i}-${p.recipient}`} className="jd-ap-card is-quiet is-pad">
              <PaymentCard n={i + 1} p={p} />
            </li>
          ))}
        </ol>
      ) : null}

      {facts.steps.length > 0 ? (
        // A change to the wallet is the whole point, so it is open. A payment's own bookkeeping is every command the transaction has, one tap away.
        // ...and so is a payment's step that is not known bookkeeping: a send to another address is never one tap away.
        <details open={facts.kind === 'change' || facts.unexpected.length > 0} className="jd-ap-card is-quiet jd-ap-details">
          <summary>
            <span>{facts.kind === 'change' ? 'This will' : facts.unexpected.length > 0 ? `Also in this transaction (${facts.steps.length})` : `Everything else in this transaction (${facts.steps.length})`}</span>
            <ChevronDown className="h-5 w-5" aria-hidden="true" />
          </summary>
          <ul className="jd-ap-steps">
            {facts.steps.map((item, n) => (
              <li key={`${n}-${item.line}`} className={item.unknown || facts.unexpected.some((u) => u.line === item.line) ? 'jd-ap-step is-bad' : 'jd-ap-step'}>
                <span className="block">{item.line}</span>
                {item.fields.length > 0 ? (
                  <dl>
                    {item.fields.map((f) => (
                      <div key={`${f.label}-${f.value}`}>
                        <dt>{f.label}</dt>
                        <dd>{f.address ? groupAddress(normalizeSuiAddress(f.value)) : f.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <section aria-labelledby="approve-code" className="jd-ap-code">
        <h2 id="approve-code">Transaction code</h2>
        <p className="jd-ap-code-value">{facts.code}</p>
        <p>If your WhatsApp message shows a different code, do not sign. Opening this page from a link signs nothing; only your passkey does.</p>
      </section>

      {error ? (
        <p role="alert" className="jd-ap-alert">
          <TriangleAlert className="h-4 w-4" aria-hidden="true" />
          {error}
        </p>
      ) : null}

      <PhoneBar>
        <div className="space-y-1">
          <button
            type="button"
            disabled={busy || blocked}
            onClick={onSign}
            className="jd-ap-btn is-sign min-h-14"
          >
            {busy ? <Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" /> : <Fingerprint className="h-5 w-5" aria-hidden="true" />}
            {busy ? 'Waiting for your passkey…' : 'Sign with your passkey'}
          </button>
          <div className="flex items-center justify-between gap-3">
            <button type="button" onClick={onCancel} className="jd-ap-textbtn">
              Not now
            </button>
            {/* The code to compare with the WhatsApp message sits beside the button that signs. */}
            <span className="jd-ap-barcode">Code <b>{facts.code}</b></span>
          </div>
        </div>
      </PhoneBar>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="jd-ap-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Num({ children }: { children: React.ReactNode }) {
  return <span className="jd-ap-num">{children}</span>;
}

function PaymentCard({ n, p }: { n: number; p: ApprovePayment }) {
  return (
    <>
      <p className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="jd-ap-strong">{p.payeeName ? `${n}. ${p.payeeName}` : `Payment ${n}`}</span>
        <span className="jd-ap-num">{p.amount} USDC</span>
      </p>
      {p.recipient ? <p className="jd-ap-addr">{p.recipient}</p> : null}
      <p className="jd-ap-small">{p.maxFee ? `Splashz fee at most ${p.maxFee} USDC` : 'Fee not shown'}{p.rate ? `. ${p.rate.text}` : ''}</p>
    </>
  );
}
