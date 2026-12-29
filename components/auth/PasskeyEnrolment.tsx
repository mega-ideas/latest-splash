'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { KeyRound, Smartphone } from 'lucide-react';

import ComesBack from '@/components/auth/ComesBack';
import { GuideMark } from '@/components/guide/Guide';
import { onPhone } from '@/lib/auth/this-device';

import { passkeyBackupFrom } from '@/lib/auth/passkey-backup';
import { onlyThisPasskey, toBase64Url } from '@/lib/auth/passkey-id';
import type { PasskeyBackup } from '@/lib/security/status';
import { securityChanged } from '@/lib/security/use-security';

/**
 * Enrol a passkey as this account's approval signer.
 *
 * The person chooses where the key is kept: this device, their Google or
 * Apple account, a password manager, or their phone (28 Dec 2026). It used to
 * be this device only (`authenticatorAttachment: 'platform'`), and then a lost
 * laptop was a lost key. The device says afterwards which of the two it is
 * (lib/auth/passkey-backup.ts), and the page says so in plain words.
 *
 * The public key is sent to the server the instant it exists. WebAuthn hands
 * it over once, in the attestation, and never again — a later signature comes
 * back with a credential id and no key. Losing it here means the only way to
 * identify a signer later is to make them sign twice and intersect the
 * recovered candidates, which is two extra biometric prompts on the approval
 * path to rebuild something we already had.
 *
 * This screen enrols a signer. It does not approve anything: the queue stays
 * as it is until the Move `approve` entry point exists.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'unsupported' }
  /** The device can hold a passkey, but Splash could not be asked whether one is set up. */
  | { kind: 'unreachable' }
  /** `email`: what the device lists the passkey under, so two accounts on one phone can be told apart. */
  | { kind: 'none'; rpId: string; email: string }
  /** `signsWallet`: the business wallet holds this key, so it is replaced with a request and not removed here. */
  | { kind: 'enrolled'; rpId: string; suiAddress: string; backup: PasskeyBackup | null; browserId: string | null; signsWallet: boolean };

/**
 * Used in two places: the Security page (Settings › Security, where a passkey
 * is managed), and the passkey dialog a step opens when it needs one
 * (PasskeyDialog). The set-up and restore are the same in both; the dialog
 * passes `onEnrolled`, which runs once the passkey is saved, and leaves out
 * the heading (the dialog has its own) and the Remove control.
 */
export default function PasskeyEnrolment({ onEnrolled, inDialog = false }: { onEnrolled?: () => void; inDialog?: boolean } = {}) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  // Which action is waiting on the device, so only its button says so.
  const [busy, setBusy] = useState<null | 'enrol' | 'phone' | 'restore' | 'revoke' | 'check'>(null);
  const [error, setError] = useState('');

  /** Reads the current state. Pure: it does not touch React state, so the
   *  effect below can decide whether the component is still mounted. */
  const readPasskeyState = useCallback(async (): Promise<State> => {
    try {
      if (typeof window === 'undefined' || !window.PublicKeyCredential) {
        return { kind: 'unsupported' };
      }
    } catch {
      return { kind: 'unsupported' };
    }
    // A failed read is not a device that cannot hold a passkey: it says Splash could not be reached, and offers a retry.
    try {
      const res = await fetch('/api/auth/passkey', { cache: 'no-store' });
      if (!res.ok) return { kind: 'unreachable' };
      const body = (await res.json()) as { rpId: string; email: string; signsWallet?: boolean; credential: { suiAddress: string; backup: PasskeyBackup | null; browserId: string | null } | null };
      return body.credential
        ? { kind: 'enrolled', rpId: body.rpId, suiAddress: body.credential.suiAddress, backup: body.credential.backup, browserId: body.credential.browserId, signsWallet: body.signsWallet === true }
        : { kind: 'none', rpId: body.rpId, email: body.email };
    } catch {
      return { kind: 'unreachable' };
    }
  }, []);

  const load = useCallback(async () => {
    setState(await readPasskeyState());
  }, [readPasskeyState]);

  function handleRetry() {
    setState({ kind: 'loading' });
    void load();
  }

  useEffect(() => {
    // An inline async IIFE, not a call to the useCallback above: the effect
    // lint rule reads the callee's body and cannot see that every setState in
    // it is already behind an await. `cancelled` is the real reason for the
    // shape anyway — a component unmounted mid-fetch must not set state.
    let cancelled = false;
    void (async () => {
      const next = await readPasskeyState();
      if (!cancelled) setState(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [readPasskeyState]);

  async function provider(rpId: string, email: string, on: 'here' | 'phone' = 'here') {
    const { BrowserPasskeyProvider } = await import('@mysten/sui/keypairs/passkey');
    return new BrowserPasskeyProvider(email, {
      rp: { name: 'Splashz', id: rpId },
      // This device first, then the person's phone; or their phone only, by a code it scans.
      hints: on === 'phone' ? ['hybrid'] : ['client-device', 'hybrid'],
      ...(on === 'phone' ? { timeout: 180_000 } : {}),
      authenticatorSelection: {
        // Left open: the SDK would otherwise ask for a separate security key,
        // and 'platform' would leave out the person's phone.
        authenticatorAttachment: on === 'phone' ? 'cross-platform' : undefined,
        // A biometric or PIN per approval is the point: possession of an
        // unlocked laptop must not be sufficient to release a payment.
        userVerification: 'required',
        residentKey: 'required',
      },
    } as ConstructorParameters<typeof BrowserPasskeyProvider>[1]);
  }

  async function save(publicKey: { toSuiAddress(): string; toBase64(): string }, backup: PasskeyBackup | null, browserId: string | null) {
    const res = await fetch('/api/auth/passkey', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        credentialId: publicKey.toSuiAddress(),
        publicKey: publicKey.toBase64(),
        backup,
        browserId,
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? 'The signer could not be saved.');
    }
  }

  function failure(err: unknown, action: 'Set-up' | 'Restore') {
    // A user who dismisses the biometric prompt gets NotAllowedError; that is
    // a cancellation, not a fault worth an alarming message.
    const name = (err as { name?: string })?.name;
    if (name === 'NotAllowedError') return `${action} was cancelled.`;
    return err instanceof Error ? err.message : `${action} failed.`;
  }

  async function enrol(on: 'here' | 'phone') {
    if (state.kind !== 'none') return;
    setBusy(on === 'phone' ? 'phone' : 'enrol');
    setError('');
    try {
      const { PasskeyKeypair } = await import('@mysten/sui/keypairs/passkey');
      // Creation returns the public key. This is the only time it exists
      // outside the authenticator.
      const device = await provider(state.rpId, state.email, on);
      let backup: PasskeyBackup | null = null;
      let browserId: string | null = null;
      const keypair = await PasskeyKeypair.getPasskeyInstance({
        create: async () => {
          const made = await device.create();
          backup = passkeyBackupFrom((made.response as AuthenticatorAttestationResponse).getAuthenticatorData?.());
          browserId = toBase64Url(made.rawId);
          return made;
        },
        get: (challenge, credentialId) => device.get(challenge, credentialId),
      });
      await save(keypair.getPublicKey(), backup, browserId);
      await load();
      securityChanged();
      onEnrolled?.();
    } catch (err) {
      setError(failure(err, 'Set-up'));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Re-attach a passkey this device already holds for this site — after the
   * signer was removed, or the local database was reset. WebAuthn will not
   * hand the public key over again, so it is recovered from signatures: each
   * P-256 signature fits up to four keys, and two signatures over different
   * random challenges share exactly one. Both prompts must pick the same
   * passkey, and the key found is the one signing will use (same provider,
   * same site), so a restored signer is one that can actually sign.
   */
  async function restore() {
    if (state.kind !== 'none') return;
    setBusy('restore');
    setError('');
    try {
      const { PasskeyKeypair, findCommonPublicKey } = await import('@mysten/sui/keypairs/passkey');
      const real = await provider(state.rpId, state.email);
      let backup: PasskeyBackup | null = null;
      let browserId: string | null = null;
      const device = {
        create: () => real.create(),
        get: async (challenge: Uint8Array, credentialId?: Uint8Array) => {
          const answer = await real.get(challenge, credentialId);
          backup = passkeyBackupFrom((answer.response as AuthenticatorAssertionResponse).authenticatorData);
          browserId = toBase64Url(answer.rawId);
          return answer;
        },
      };
      const challenge = () => crypto.getRandomValues(new Uint8Array(32));
      const first = await PasskeyKeypair.signAndRecover(device, challenge());
      const second = await PasskeyKeypair.signAndRecover(device, challenge());
      const publicKey = (() => {
        try {
          return findCommonPublicKey(first, second);
        } catch {
          throw new Error('The two prompts used different passkeys. Try again and pick the same one both times.');
        }
      })();
      await save(publicKey, backup, browserId);
      await load();
      securityChanged();
      onEnrolled?.();
    } catch (err) {
      setError(failure(err, 'Restore'));
    } finally {
      setBusy(null);
    }
  }

  /** Ask the device once where the passkey is kept. It signs nothing: the challenge is random and is thrown away. */
  async function handleCheckBackup() {
    if (state.kind !== 'enrolled') return;
    setBusy('check');
    setError('');
    try {
      const answer = (await navigator.credentials.get({
        publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: state.rpId, userVerification: 'required', timeout: 120_000, ...onlyThisPasskey(state.browserId) },
      })) as PublicKeyCredential | null;
      const backup = answer ? passkeyBackupFrom((answer.response as AuthenticatorAssertionResponse).authenticatorData) : null;
      if (!backup) {
        setError('Your device did not say where the passkey is kept. Try again.');
        return;
      }
      const res = await fetch('/api/auth/passkey', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backup }) });
      if (!res.ok) {
        setError('That did not save. Try again.');
        return;
      }
      setState({ ...state, backup });
      securityChanged();
    } catch (err) {
      setError((err as { name?: string })?.name === 'NotAllowedError' ? 'The check was cancelled.' : 'The check did not finish. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove() {
    setBusy('revoke');
    setError('');
    try {
      const res = await fetch('/api/auth/passkey', { method: 'DELETE' });
      if (!res.ok) {
        setError('Your passkey was not removed. Nothing changed. Try again in a moment.');
        return;
      }
      await load();
      securityChanged();
    } catch {
      setError('Splashz could not be reached, so your passkey was not removed. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  }

  const busyNow = busy !== null;
  const phone = onPhone();
  const problem = error ? (
    <p className="jd-sec-error" role="alert">
      {error}
    </p>
  ) : null;

  if (state.kind === 'loading') {
    return (
      <div className="jd-sec-passkey" aria-busy="true">
        <PasskeyHead inDialog={inDialog} pill={<span className="jd-pill jd-pill-off">Checking</span>} />
        <p className="jd-sec-text" role="status">Checking this device…</p>
      </div>
    );
  }

  if (state.kind === 'unsupported') {
    return (
      <div className="jd-sec-passkey">
        <PasskeyHead inDialog={inDialog} pill={<span className="jd-pill jd-pill-off">Not available here</span>} />
        <p className="jd-sec-text">
          This browser cannot hold a passkey. Open Splashz on a phone, or on a laptop with Touch ID or Windows Hello,
          and set it up there.
        </p>
      </div>
    );
  }

  if (state.kind === 'enrolled' && inDialog) {
    // Already set up on this account: nothing to do here but go on with the step that asked.
    return (
      <div className="jd-sec-passkey">
        <PasskeyHead inDialog pill={<span className="jd-pill jd-pill-ok">Set up</span>} />
        <p className="jd-sec-text">Your passkey is set up. You can go on.</p>
        <div className="jd-sec-actions">
          <button type="button" className="dash-btn jd-sec-btn" onClick={() => onEnrolled?.()}>
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (state.kind === 'unreachable') {
    return (
      <div className="jd-sec-passkey">
        <PasskeyHead inDialog={inDialog} pill={<span className="jd-pill jd-pill-off">Not checked</span>} />
        <p className="jd-sec-error" role="alert">
          Splashz could not check your passkey just now. Nothing was changed. Check your connection, then try again.
        </p>
        <div className="jd-sec-actions">
          <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={handleRetry}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (state.kind === 'enrolled') {
    return (
      <div className="jd-sec-passkey">
        <PasskeyHead pill={<span className="jd-pill jd-pill-ok">Set up</span>} />
        <dl className="jd-sec-facts">
          <div>
            <dt>Works on</dt>
            <dd>{state.rpId}</dd>
          </div>
          <div>
            <dt>Your signing address</dt>
            <dd className="jd-sec-address" title="The wallet address made from your passkey">
              {state.suiAddress}
            </dd>
          </div>
        </dl>
        <BackupState backup={state.backup} signsWallet={state.signsWallet} busy={busy === 'check'} disabled={busyNow} onCheck={() => void handleCheckBackup()} />
        <p className="jd-sec-text">
          Every approval you sign carries this address. The passkey works only on <strong>{state.rpId}</strong>.
        </p>
        {state.signsWallet ? (
          <p className="jd-sec-text jd-sec-quiet">
            It signs for your business wallet, so nobody can swap it here, not even you. Lost it, or moving to another one? Open{' '}
            <Link href="/dashboard/settings/security/lost-key" className="font-bold text-[var(--jd-ink)] underline underline-offset-2">Lost or changed key</Link>.
          </p>
        ) : (
          <>
            <p className="jd-sec-text jd-sec-quiet">
              Removing it here does not delete it from your device. Restore it later and the same address, with anything
              sent to it, comes back.
            </p>
            <div className="jd-sec-actions">
              <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={() => void handleRemove()} disabled={busyNow}>
                {busy === 'revoke' ? 'Removing…' : 'Remove this passkey'}
              </button>
            </div>
          </>
        )}
        {problem}
      </div>
    );
  }

  return (
    <div className="jd-sec-passkey">
      <PasskeyHead inDialog={inDialog} pill={<span className="jd-pill jd-pill-wait">Not set up</span>} />
      <p className="jd-sec-text">
        Your device keeps the private key and never lets it go. Splashz stores only the public half, so it can check
        that an approval is yours but can never make one for you.
      </p>
      <p className="jd-sec-tip">
        <strong>When your device asks where to keep it,</strong> pick your work account: the Google, Apple or Microsoft
        account your company gave you. Then it comes back if you lose this device. No work account? Your own account or your
        password manager is fine too.
      </p>
      <p className="jd-sec-tip">
        <strong>One account for each person.</strong> If two owners share an account, one of them could approve as both.
      </p>
      <div className="jd-sec-actions">
        <button type="button" className="dash-btn jd-sec-btn" onClick={() => void enrol('here')} disabled={busyNow}>
          {busy === 'enrol' ? 'Waiting for your device…' : phone ? 'Set up on this phone' : 'Set up on this device'}
        </button>
        {phone ? null : (
          <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={() => void enrol('phone')} disabled={busyNow}>
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            {busy === 'phone' ? 'Waiting for your phone…' : 'Set up on my phone'}
          </button>
        )}
      </div>
      {phone ? null : (
        <p className="jd-sec-text jd-sec-quiet">
          On your phone: scan the code your browser shows, with Bluetooth on. The phone then approves for this computer too.
        </p>
      )}
      <ComesBack />
      {problem}

      <div className="jd-sec-restore">
        <h3>Made one on this device before?</h3>
        <p className="jd-sec-text">
          Restore it instead, because a new passkey means a new signing address. Your device asks twice: pick the
          same passkey both times.
        </p>
        <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={() => void restore()} disabled={busyNow}>
          {busy === 'restore' ? 'Waiting for your device…' : 'Restore my passkey'}
        </button>
      </div>
    </div>
  );
}

/** Whether the passkey survives losing this device, and what to do when it does not. */
function BackupState({ backup, signsWallet, busy, disabled, onCheck }: { backup: PasskeyBackup | null; signsWallet: boolean; busy: boolean; disabled: boolean; onCheck: () => void }) {
  return (
    <div id="backup" className="jd-sec-backup" data-state={backup ?? 'unknown'}>
      <h3>
        {backup === 'synced' ? 'Saved to your account' : backup === 'this_device' ? 'Kept on this device only' : 'Is it saved to your account?'}
      </h3>
      {backup === 'synced' ? (
        <p className="jd-sec-text">It is in your Google, Apple, Microsoft or password manager account. Sign in to that account on a new device and the passkey is there.</p>
      ) : backup === 'this_device' && signsWallet ? (
        <p className="jd-sec-text">
          If this device is lost or broken, this passkey is gone. Move to one that comes back while you still have it: open{' '}
          <Link href="/dashboard/settings/security/lost-key">Lost or changed key</Link>, and make the new one on your phone, or in your work
          Google, Apple or Microsoft account.
        </p>
      ) : backup === 'this_device' ? (
        <>
          <p className="jd-sec-text">If this device is lost or broken, this passkey is gone. To make one that comes back:</p>
          <ol className="jd-sec-list">
            <li>Remove this passkey below.</li>
            <li>Set up a new one on your phone, or pick your work Google, Apple or Microsoft account when this device asks.</li>
          </ol>
          <p className="jd-sec-text jd-sec-quiet">
            Do this before you open your business wallet. After that, a new passkey has to be signed into the wallet.
          </p>
        </>
      ) : (
        <p className="jd-sec-text">Your device can tell us. It asks for your face, fingerprint or PIN once, and signs nothing.</p>
      )}
      <div className="jd-sec-actions">
        <button type="button" className={`dash-btn jd-sec-btn ${backup ? 'dash-btn-ghost' : ''}`} onClick={onCheck} disabled={disabled}>
          {busy ? 'Waiting for your device…' : backup ? 'Check again' : 'Check now'}
        </button>
      </div>
    </div>
  );
}

/** The section's title, what it protects in one sentence, and where it stands. */
function PasskeyHead({ pill, inDialog = false }: { pill: ReactNode; inDialog?: boolean }) {
  // In the dialog its title is the heading, so this says only what the passkey protects and where it stands.
  if (inDialog) {
    return (
      <div className="jd-sec-head">
        <span className="jd-sec-icon" aria-hidden="true">
          <KeyRound />
        </span>
        <p className="jd-sec-lede">It protects your approvals: only your own device can sign one in your name.</p>
        <div className="jd-sec-status" aria-live="polite">
          {pill}
        </div>
      </div>
    );
  }
  return (
    <div className="jd-sec-head">
      <span className="jd-sec-icon" aria-hidden="true">
        <KeyRound />
      </span>
      <div className="jd-sec-head-text">
        <div className="flex items-center">
          <h2 id="passkey-title">Your passkey</h2>
          <GuideMark id="passkey" />
        </div>
        <p className="jd-sec-lede">It protects your payment approvals: only your own device can sign one in your name.</p>
      </div>
      <div className="jd-sec-status" aria-live="polite">
        {pill}
      </div>
    </div>
  );
}
