'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, Building2, Fingerprint, RefreshCw } from 'lucide-react';

import { usePasskeyDialog } from '@/components/auth/PasskeyDialog';
import { call, errorText, type SigningView } from '@/components/transfer/api';
import type { SignLabels } from '@/components/transfer/SignPanel';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import { Card, Loading, Note, useLoad } from './parts';
import WalletSignPanel, { InlineRequest } from './WalletSignPanel';

/** GET /api/wallet/business-account (lib/server/business-account-opening.ts accountOpeningView). */
type Opening = {
  stage: 'none' | 'opening' | 'pending_verify' | 'ready' | 'unavailable';
  founder: { name: string; you: boolean; hasPasskey: boolean } | null;
  you: { owner: boolean };
  hasRegistrationNumber: boolean;
  locked: string | null;
  requestId: string | null;
};

const SERVER_FAULT = 'Something went wrong on our side. Nothing was changed. Try again.';

/**
 * What the owner reads when a request fails: the server's own sentence when it
 * sent one; for a fault of ours with no sentence (a crash, a proxy's page),
 * that it was ours and nothing changed; otherwise the step's own words.
 */
function failure(answer: Parameters<typeof errorText>[0], fallback: string): string {
  const body = answer.body as { error?: unknown } | null;
  if (answer.status >= 500 && !(typeof body?.error === 'string' && body.error)) return SERVER_FAULT;
  return errorText(answer, fallback);
}

const OPEN_LABELS: SignLabels = {
  working: 'Opening your account on Sui',
  done: 'Your account is open',
  doneNote: 'Splashz now marks it verified. Your next step, creating the business wallet, opens here.',
  deadNote: 'Nothing was opened. You can start again.',
  restart: 'Start again',
};

/**
 * Step zero of the business wallet (v2 §4.1): the business's account on Sui.
 * The founder opens it with their own passkey, so the account's owner is the
 * founder and never Splash; Splash only pays the network fee. It holds no
 * money. Other owners and members see who opens it, and nothing to press.
 *
 * All of it happens on this card (Sky, 20 Dec 2026): a founder with no
 * passkey yet sets one up in a dialog here, and the account opens straight
 * after; the founder then signs it here with their own tap.
 */
export default function OpenBusinessAccount({ onChanged }: { onChanged: () => void }) {
  const state = useLoad<Opening>('/api/wallet/business-account', 'Your business account could not be read.');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  const passkey = usePasskeyDialog();

  const title = 'Open your business account on Sui';
  if (state.loading) return <Card id="open-account" title={title} unfolded><Loading label="Reading your business account…" /></Card>;
  if (!state.data) {
    return (
      <Card id="open-account" title={title} unfolded>
        <div className="space-y-3">
          <Note tone="error">{state.error}</Note>
          <QuietButton type="button" onClick={state.reload}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton>
        </div>
      </Card>
    );
  }
  const s = state.data;

  async function handleOpen() {
    setIsBusy(true);
    setError(null);
    const answer = await call<{ stage?: string; request?: SigningView }>('/api/wallet/business-account', { method: 'POST', body: {} });
    setIsBusy(false);
    if (!answer.ok) {
      setError(failure(answer, 'Your business account could not be opened. Nothing was changed. Try again in a moment.'));
      return;
    }
    if (answer.body?.request) setRequest(answer.body.request);
    else onChanged();
  }

  if (request) {
    return (
      <Card id="open-account" title={title} unfolded>
        <WalletSignPanel initial={request} labels={OPEN_LABELS} onExecuted={onChanged} onRestart={() => setRequest(null)} />
      </Card>
    );
  }

  const founderName = s.founder?.name ?? 'The person who started this business on Splashz';
  const iOpen = Boolean(s.founder?.you && s.you.owner);
  const hasPasskey = Boolean(s.founder?.hasPasskey);

  // The request already waits for the founder's passkey (after a reload, say): it is signed here.
  if (s.stage === 'opening' && iOpen && s.requestId) {
    return (
      <Card id="open-account" title={title} unfolded>
        <InlineRequest id={s.requestId} labels={OPEN_LABELS} onExecuted={onChanged} onRestart={state.reload} />
      </Card>
    );
  }

  /** With no passkey yet, the passkey is set up first, in a dialog here; the account opens as soon as it is saved. */
  function handleStart() {
    if (hasPasskey) {
      void handleOpen();
      return;
    }
    passkey.ask(() => void handleOpen());
  }
  return (
    <Card id="open-account" title={title} unfolded>
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--ink-outline)] bg-[var(--warn-bg)]">
              <Building2 className="h-5 w-5 text-[var(--ink-outline)]" aria-hidden="true" />
            </span>
            <p className="text-sm leading-6 text-[var(--ink-body)]">
              Before your business wallet, your business gets its own account on Sui. It records who owns the business and that its check is done. It holds no money and moves none. Your passkey becomes its owner, so Splashz never holds a key to it.
            </p>
          </div>
          {s.locked ? (
            <Note tone="warn">{`Your business account opens after your business check. ${s.locked}`}</Note>
          ) : null}
        </div>
        <aside className="space-y-3 rounded-xl border border-[var(--ink-outline)] bg-white p-4 text-sm text-[var(--ink-body)]">
          <h3 className="text-sm font-extrabold text-[var(--ink-outline)]">What happens next</h3>
          <ol className="list-decimal space-y-2 pl-4 leading-5">
            <li>{iOpen ? (hasPasskey ? 'You confirm with your passkey.' : 'You set up your passkey here, then confirm with it.') : `${founderName} confirms with their passkey.`} Splashz pays the network fee.</li>
            <li>Splashz marks the account verified.</li>
            <li>You create your business wallet on this page.</li>
          </ol>
          <div aria-live="polite">{error ? <Note tone="error">{error}</Note> : null}</div>
          {s.locked ? (
            <Link href="/dashboard/setup" className="dash-btn dash-btn-gold inline-flex min-h-11 items-center !px-5 !py-2 !text-[14px]">Continue your business check</Link>
          ) : s.stage === 'opening' ? (
            iOpen ? (
              <div className="space-y-3">
                <Note>Your signature was sent to Sui, and Splashz is waiting for the network to confirm it. If it did not go through, checking again lets you open the account again. Nothing moved.</Note>
                <QuietButton type="button" disabled={isBusy} aria-busy={isBusy} onClick={() => void handleOpen()}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {isBusy ? 'Checking…' : 'Check again'}
                </QuietButton>
              </div>
            ) : (
              <Note>{`Your account is being opened. ${founderName} confirms it with their passkey.`}</Note>
            )
          ) : !s.you.owner ? (
            <Note>{`${founderName} opens the business account. You will see the wallet here when it exists.`}</Note>
          ) : !iOpen ? (
            <Note tone="warn">{`Only ${founderName}, who started this business on Splashz, can open its account. Ask them to open this page.`}</Note>
          ) : !s.hasRegistrationNumber ? (
            <Note tone="warn">Splashz has no registration number for your business yet. Add it to your business details, then open the account.</Note>
          ) : (
            <div className="space-y-2">
              <PrimaryButton type="button" disabled={isBusy} aria-busy={isBusy} onClick={handleStart}>
                <Fingerprint className="h-4 w-4" aria-hidden="true" />
                {isBusy ? 'Preparing…' : hasPasskey ? 'Open the account' : 'Set up your passkey and open'}
              </PrimaryButton>
              {hasPasskey ? null : <Note>Your passkey becomes the owner of your business account. It takes a minute, on this device.</Note>}
            </div>
          )}
        </aside>
      </div>
      {passkey.dialog}
    </Card>
  );
}

/**
 * The account is open on Sui and Splash has not marked it verified yet. No
 * wallet is offered until it is. An owner may ask Splash to try again; it
 * sends nothing when the account is verified already.
 */
export function VerifyBusinessAccount({ owner, onChanged }: { owner: boolean; onChanged: () => void }) {
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleRetry() {
    setIsBusy(true);
    setMessage(null);
    const answer = await call('/api/wallet/business-account/verify', { method: 'POST', body: {} });
    setIsBusy(false);
    if (answer.ok) {
      onChanged();
      return;
    }
    setMessage(failure(answer, 'Your account is open on Sui. Splashz still has to mark it verified; try again shortly.'));
  }

  return (
    <Card id="verify-account" title="Your business account is open" unfolded>
      <div className="space-y-4">
        <div role="status" className="flex items-start gap-3 text-sm leading-6 text-[var(--ink-body)]">
          <BadgeCheck className="mt-1 h-5 w-5 shrink-0 text-[var(--ink-outline)]" aria-hidden="true" />
          <p>Your account is open on Sui. Splashz still has to mark it verified; try again shortly. Your business wallet is offered here as soon as it is.</p>
        </div>
        <div aria-live="polite">{message ? <Note tone="warn">{message}</Note> : null}</div>
        {owner ? (
          <QuietButton type="button" disabled={isBusy} aria-busy={isBusy} onClick={() => void handleRetry()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {isBusy ? 'Checking…' : 'Check again'}
          </QuietButton>
        ) : null}
      </div>
    </Card>
  );
}
