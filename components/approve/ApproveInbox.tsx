'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Clock3, Fingerprint, RefreshCw, TriangleAlert } from 'lucide-react';

import WaitingForOthers from '@/components/approve/WaitingForOthers';
import type { SigningView } from '@/components/transfer/api';
import { call, errorText } from '@/components/transfer/api';
import { cardSummary, reviewRequest } from '@/lib/approve/facts';
import { declinedByAllLabel } from '@/lib/team/declined-by';
import { requestTitle } from '@/lib/wallet-page/labels';
import '@/styles/jade-approve.css';

type Waiting = SigningView & { purpose: string };

const hours = (iso: string, now: number) => {
  const left = new Date(iso).getTime() - now;
  if (!Number.isFinite(left) || left <= 0) return 'expires now';
  const h = Math.floor(left / 3_600_000);
  return h >= 1 ? `expires in ${h} ${h === 1 ? 'hour' : 'hours'}` : `expires in ${Math.max(1, Math.round(left / 60_000))} minutes`;
};

/**
 * Approve (v2 brief 5.10): the wallet requests that wait for this person's
 * signature, each decoded on this device so the card says what it pays. The
 * list is their own inbox in their own business (the server takes both from
 * the session). A request whose bytes cannot be checked is listed too, with
 * that said, so it is never silently missing; opening it explains why it must
 * not be signed.
 *
 * Drawn in Jade (styles/jade-approve.css), the look of /queue.
 */
export default function ApproveInbox() {
  const [state, setState] = useState<{ loading: boolean; requests: Waiting[] | null; error: string | null }>({ loading: true, requests: null, error: null });
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    const answer = await call<{ requests?: Waiting[] }>('/api/wallet/signing-requests');
    setNow(Date.now());
    if (!answer.ok || !answer.body) setState({ loading: false, requests: null, error: errorText(answer, 'Your requests could not be loaded. Nothing was signed.') });
    else setState({ loading: false, requests: answer.body.requests ?? [], error: null });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when it answers
    void load();
  }, [load]);

  const waiting = (state.requests ?? []).filter((r) => r.status === 'collecting' && r.you.mustSign && !r.you.signed && !r.you.declined);
  const signed = (state.requests ?? []).filter((r) => r.status === 'collecting' && r.you.signed);

  return (
    <div className="jd-ap mx-auto w-full max-w-3xl space-y-6">
      <header className="jd-ap-head">
        <p className="dash-kicker">Your passkey</p>
        <h1 className="jd-ap-title">Approve</h1>
        <p className="jd-ap-desc">
          Payments and changes your owners sign together. Each is checked on this device before you sign, and Splashz has no key to your wallet.
        </p>
      </header>

      {state.loading && !state.requests ? (
        <div role="status" aria-label="Looking for requests…" className="jd-ap-card is-quiet p-4">
          <span className="sr-only">Looking for requests…</span>
          <div className="space-y-3" aria-hidden="true">
            <div className="jd-ap-skel" />
            <div className="jd-ap-skel" />
          </div>
        </div>
      ) : state.error ? (
        <div className="space-y-3">
          <p role="alert" className="jd-ap-alert"><TriangleAlert className="h-4 w-4" aria-hidden="true" />{state.error}</p>
          <button type="button" onClick={() => void load()} className="jd-ap-btn">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />Try again
          </button>
        </div>
      ) : (
        <>
          <section aria-labelledby="approve-waiting" className="jd-ap-card">
            <div className="jd-ap-card-head">
              <h2 id="approve-waiting" className="jd-ap-h2">Needs your signature</h2>
              <span className={waiting.length === 0 ? 'jd-ap-count is-zero' : 'jd-ap-count'} aria-label={`${waiting.length} waiting`}>{waiting.length}</span>
            </div>
            {waiting.length === 0 ? (
              <div className="jd-ap-empty">
                <span className="jd-ap-empty-icon" aria-hidden="true"><Fingerprint className="h-6 w-6" /></span>
                <p className="jd-ap-empty-title">Nothing is waiting for your signature</p>
                <p className="jd-ap-empty-text">When your owners ask for a payment or a change, it shows here and you are told by e-mail, and on WhatsApp where you use it. If nobody answers, you are reminded after 10 minutes, 1 hour and 4 hours.</p>
              </div>
            ) : (
              <ul className="jd-ap-list">
                {waiting.map((r) => (
                  <li key={r.id}><RequestCard request={r} now={now} /></li>
                ))}
              </ul>
            )}
          </section>

          <WaitingForOthers />

          {signed.length > 0 ? (
            <section aria-labelledby="approve-signed" className="jd-ap-card is-quiet">
              <div className="jd-ap-card-head">
                <h2 id="approve-signed" className="jd-ap-h2">You have signed</h2>
                <span className="jd-ap-count is-zero" aria-label={`${signed.length} signed`}>{signed.length}</span>
              </div>
              <ul className="jd-ap-list">
                {signed.map((r) => (
                  <li key={r.id}><RequestCard request={r} now={now} signed /></li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function RequestCard({ request, now, signed = false }: { request: Waiting; now: number; signed?: boolean }) {
  // Decoded on this device: what the card says it pays is what the bytes say.
  const reviewed = reviewRequest(request);
  // The same facts the screen shows, worded once: a request that is not to be signed says so on its card too.
  const summary = reviewed.ok ? cardSummary(reviewed.facts) : null;
  const warn = !summary || summary.warn;
  const marks = Math.max(0, Math.min(request.threshold, 8));
  return (
    <Link href={`/dashboard/approve/${encodeURIComponent(request.id)}`} className="jd-ap-row min-h-[72px]">
      <span className={warn ? 'jd-ap-avatar is-warn' : 'jd-ap-avatar'} aria-hidden="true">
        {warn ? <TriangleAlert className="h-5 w-5" /> : <Fingerprint className="h-5 w-5" />}
      </span>
      <span className="jd-ap-row-main">
        <span className="jd-ap-row-title">{requestTitle(request.purpose)}</span>
        {summary?.warn ? (
          <span className="jd-ap-warn"><TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />{summary.text}</span>
        ) : summary ? (
          <span className="jd-ap-row-text">{summary.text}</span>
        ) : (
          <span className="jd-ap-warn"><TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />This request could not be checked on your device. Do not sign it.</span>
        )}
        <span className="jd-ap-meta">
          {marks > 0 ? (
            <span className="jd-ap-marks" aria-hidden="true">
              {Array.from({ length: marks }, (_, index) => (
                <span key={index} className={index < request.signedWeight ? 'jd-ap-mark is-on' : 'jd-ap-mark'} />
              ))}
            </span>
          ) : null}
          <span>{request.signedWeight} of {request.threshold} signed</span>
          <span className="jd-ap-pill is-time"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />{hours(request.expiresAt, now)}</span>
        </span>
        {request.declinedBy ? <span className="jd-ap-meta break-words">{declinedByAllLabel(request.declinedBy)}</span> : null}
      </span>
      <span className="jd-ap-go">
        {signed ? 'View' : 'Review'}
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </span>
    </Link>
  );
}
