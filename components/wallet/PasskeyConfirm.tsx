'use client';

import { useId, useState, type ReactNode } from 'react';
import { Fingerprint } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import { call, errorText, type Answer } from '@/components/transfer/api';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import type { OwnPasskey } from '@/lib/auth/passkey-id';
import { describeSignError, isSignCancelled, signApprovalWithPasskey } from '@/lib/wallet/sui-signers';
import { Note } from './parts';

/** One change to the saved wallets: the route, and what the person asked for. */
type Change = { url: string; method?: 'POST' | 'DELETE'; body?: Record<string, unknown> };
type Approval = { id: string; message: string; summary: string; expiresAt: string };
export type ChangeError = { code: string | null; text: string };

/** Closing a passkey or wallet window is not an error, and nothing changed. */
export function signErrorText(error: unknown): string {
  return isSignCancelled(error) ? 'You closed the window without signing, so nothing changed.' : describeSignError(error);
}

/**
 * A change that needs the owner's passkey (lib/server/passkey-confirm.ts). The
 * first call makes nothing: the server answers 428 with what the passkey will
 * sign. The person reads it, confirms, and the very same call goes again with
 * the signature. The signature works once, for that one change.
 */
export function usePasskeyConfirm<T>({ failure, onDone, onRefused, sign }: { failure: string; onDone: (body: T) => void; onRefused?: () => void; /** Another key signs instead of this person's own passkey: a backup key, or a key that was just made. */ sign?: (message: string) => Promise<string> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ChangeError | null>(null);
  const [pending, setPending] = useState<{ change: Change; approval: Approval } | null>(null);

  const send = (change: Change) => call<T>(change.url, { method: change.method ?? 'POST', body: change.body ?? {} });

  function take(answer: Answer<T>, change: Change) {
    const body = answer.body as (T & { code?: string; approval?: Approval }) | null;
    if (answer.ok && body) {
      setPending(null);
      onDone(body);
      return;
    }
    if (answer.status === 428 && body?.approval) {
      setPending({ change, approval: body.approval });
      return;
    }
    setPending(null);
    setError({ code: body?.code ?? null, text: answer.status === 0 ? 'Could not reach Splashz, so this may or may not have been saved. Look at the list, then try again.' : errorText(answer, failure) });
    onRefused?.();
  }

  async function ask(change: Change) {
    setBusy(true);
    setError(null);
    setPending(null);
    const answer = await send(change);
    setBusy(false);
    take(answer, change);
  }

  async function confirm() {
    if (!pending) return;
    const { change, approval } = pending;
    setBusy(true);
    setError(null);
    let signature: string;
    try {
      if (sign) signature = await sign(approval.message);
      else {
        const key = await call<{ passkey?: OwnPasskey | null }>('/api/stablecoin/wallet');
        if (!key.body?.passkey) throw new Error('You have no passkey for Splashz yet. Set one up in Settings, Security, then try again.');
        signature = await signApprovalWithPasskey(key.body.passkey, approval.message);
      }
    } catch (e) {
      // Nothing was used up: the same change can be confirmed again.
      setBusy(false);
      setError({ code: null, text: signErrorText(e) });
      return;
    }
    const answer = await send({ ...change, body: { ...change.body, approval: { id: approval.id, signature } } });
    setBusy(false);
    take(answer, change);
  }

  function cancel() {
    setPending(null);
    setError(null);
  }

  return { busy, error, pending: pending?.approval ?? null, ask, confirm, cancel };
}

/** What the passkey is about to approve, said in full before the passkey window opens. */
export function PasskeyConfirm({ step, children, action = 'Confirm with your passkey', whose = 'Your passkey' }: { step: Pick<ReturnType<typeof usePasskeyConfirm>, 'busy' | 'error' | 'pending' | 'confirm' | 'cancel'>; children?: ReactNode; action?: string; /** Whose key signs, at the start of a sentence. */ whose?: string }) {
  const title = useId();
  if (!step.pending) return null;
  return (
    <div role="group" aria-labelledby={title} className="jw-quote space-y-3" aria-live="polite">
      <p id={title} className="jw-h">{step.pending.summary}</p>
      {children}
      <p className="jw-small">{whose} approves this one change only. Good until <LocalTime value={step.pending.expiresAt} format="time" options={{ timeStyle: 'short' }} />.</p>
      {step.error ? <Note tone="error">{step.error.text}</Note> : null}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="button" disabled={step.busy} onClick={() => void step.confirm()}><Fingerprint className="h-4 w-4" aria-hidden="true" />{step.busy ? 'Waiting for the key…' : action}</PrimaryButton>
        <QuietButton type="button" disabled={step.busy} onClick={step.cancel}>Cancel</QuietButton>
      </div>
    </div>
  );
}
