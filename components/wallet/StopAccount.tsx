'use client';

import { useState } from 'react';
import { CirclePause, Loader2, ShieldAlert } from 'lucide-react';

import { GuideMark } from '@/components/guide/Guide';
import { call, errorText, type SigningView } from '@/components/transfer/api';
import type { SignLabels } from '@/components/transfer/SignPanel';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import type { StopView } from '@/lib/server/account-stop';
import { Note, useLoad } from './parts';
import WalletSignPanel, { InlineRequest } from './WalletSignPanel';

type State = StopView & { owner: boolean; liftRequestId: string | null };

const STOP_LABELS: SignLabels = {
  working: 'Stopping the account',
  done: 'The account is stopped',
  doneNote: 'No payment through Splashz can go out. Your USDC is still in your wallet.',
  deadNote: 'Nothing was changed. The account is not stopped.',
  restart: 'Start again',
};
const LIFT_LABELS: SignLabels = {
  working: 'Lifting the stop',
  done: 'Payments can go out again',
  doneNote: 'The stop is lifted.',
  deadNote: 'Nothing was changed. The account is still stopped.',
  restart: 'Start again',
};

const NO_ACCOUNT = 'none';
const explain = (status: number, text: string) => (status === 409 ? NO_ACCOUNT : text);

/**
 * The owner's emergency stop (Settings, Security). One owner is enough to stop
 * the account; the wallet's signers lift it together. A business with no
 * account on Sui yet has nothing to stop, so the card is not shown.
 */
export default function StopAccount() {
  const stop = useLoad<State>('/api/wallet/business/stop', 'The business account could not be read.', explain);
  const [request, setRequest] = useState<{ view: SigningView; change: 'stop' | 'lift' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (stop.loading || (!stop.data && stop.error === NO_ACCOUNT)) return null;

  async function ask(change: 'stop' | 'lift') {
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView }>('/api/wallet/business/stop', { method: 'POST', body: { change } });
    setBusy(false);
    if (!answer.ok || !answer.body?.request) {
      setError(errorText(answer, 'That could not be prepared. Nothing was changed. Try again.'));
      return;
    }
    setRequest({ view: answer.body.request, change });
  }

  const s = stop.data;
  const stopped = s?.state === 'stopped' || s?.state === 'held';
  const again = () => {
    setRequest(null);
    stop.reload();
  };

  return (
    <section id="stop" className="dash-block jd-sec-card" aria-labelledby="stop-title">
      <div className="jd-sec-head">
        <span className="jd-sec-icon" aria-hidden="true">{stopped ? <ShieldAlert /> : <CirclePause />}</span>
        <div>
          <div className="flex items-center">
            <h2 id="stop-title">{stopped ? 'Your account is stopped' : 'Stop the account'}</h2>
            <GuideMark id="stop" />
          </div>
          <p className="jd-sec-lede">
            {s?.state === 'held'
              ? 'Splashz stopped payments from this account. Contact support. Your USDC is still in your wallet.'
              : stopped
                ? 'No payment through Splashz can go out, and spending rules are off. Your USDC is still in your wallet.'
                : 'If something looks wrong, any one owner can stop every payment through Splashz at once. Your USDC stays in your wallet.'}
          </p>
        </div>
        <span className="jd-sec-status">{s ? <span className={`jd-pill ${stopped ? 'jd-pill-off' : 'jd-pill-ok'}`}>{stopped ? 'Stopped' : 'Payments on'}</span> : null}</span>
      </div>

      <div className="mt-5 space-y-3">
        {!s ? (
          <>
            <Note tone="error">{stop.error}</Note>
            <QuietButton type="button" onClick={stop.reload}>Try again</QuietButton>
          </>
        ) : request ? (
          <WalletSignPanel key={request.view.id} initial={request.view} labels={request.change === 'stop' ? STOP_LABELS : LIFT_LABELS} onExecuted={stop.reload} onRestart={again} />
        ) : s.state === 'unknown' ? (
          <Note tone="warn">Sui did not say whether the account is stopped. Try again shortly.</Note>
        ) : s.state === 'open' ? (
          s.canStop ? (
            <>
              <PrimaryButton type="button" disabled={busy} aria-busy={busy} onClick={() => void ask('stop')}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <CirclePause className="h-4 w-4" aria-hidden="true" />}
                {busy ? 'Preparing…' : 'Stop the account'}
              </PrimaryButton>
              <p className="text-sm text-[var(--jd-text)]">
                You confirm with your passkey. {s.liftedBy === 'wallet' ? 'After that, only the signers of your wallet together can lift it.' : 'Any owner can lift it until your business wallet is set up.'}
              </p>
            </>
          ) : (
            <Note>{s.owner ? s.whyNot : 'Only an owner can stop the account.'}</Note>
          )
        ) : s.state === 'stopped' ? (
          s.liftRequestId ? (
            <InlineRequest id={s.liftRequestId} labels={LIFT_LABELS} onExecuted={stop.reload} onRestart={again} />
          ) : s.owner ? (
            <>
              <PrimaryButton type="button" disabled={busy} aria-busy={busy} onClick={() => void ask('lift')}>{busy ? 'Preparing…' : 'Lift the stop'}</PrimaryButton>
              <p className="text-sm text-[var(--jd-text)]">{s.liftedBy === 'wallet' ? 'The signers of your wallet confirm it together.' : 'You confirm with your passkey.'}</p>
            </>
          ) : (
            <Note>An owner can ask the signers of your wallet to lift it.</Note>
          )
        ) : null}
        <div aria-live="polite">{error ? <Note tone="error">{error}</Note> : null}</div>
      </div>
    </section>
  );
}
