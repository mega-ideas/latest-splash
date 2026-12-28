'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import SplashLoading from '@/components/SplashLoading';
import CodeStep, { type CodeWays } from '@/components/auth/CodeStep';
import SetCodesStep from '@/components/auth/SetCodesStep';
import IsometricAuthShell from '@/components/auth/IsometricAuthShell';
import { PENDING_SIGN_IN_KEY } from '@/lib/auth/begin-sign-in';
import { PROVIDER_NAME, isSignInProvider, type PendingSignIn } from '@/lib/auth/sign-in-providers';

/**
 * Where Google and Microsoft return after a sign-in.
 *
 * Both send the id_token in the URL FRAGMENT, not the query string, so it
 * never reaches the server as part of the request line and never lands in an
 * access log or a Referer header. This page reads it client-side and POSTs it
 * to /api/auth/zklogin, which verifies it independently — the token is not
 * trusted because it arrived here, it is trusted because the server checked
 * its signature against the provider's keys and recomputed the nonce.
 *
 * Which provider it is comes from what this tab stored before leaving, never
 * from the address bar. That record is read once and cleared, whatever the
 * outcome. Text the provider puts in the address is never shown: anyone can
 * write a link to this page.
 */

type Failure = { message: string; code?: string; connect?: boolean };

const SECURITY = '/dashboard/settings/security#sign-in';

const RESTART = 'This sign-in link is incomplete. Start again from the sign-in page.';

function readPending(raw: string | null): PendingSignIn | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingSignIn>;
    return isSignInProvider(value.provider) ? (value as PendingSignIn) : null;
  } catch {
    return null;
  }
}

export default function ZkLoginCallbackPage() {
  const router = useRouter();
  const [failure, setFailure] = useState<Failure | null>(null);
  /** Google or Microsoft was right, and this device still needs a code. */
  const [ways, setWays] = useState<CodeWays | null>(null);
  /** An owner without codes: they are set up before anything opens. */
  const [setUp, setSetUp] = useState<null | 'first' | 'again'>(null);
  // The address and the stored record can be read once. In development React
  // runs an effect twice, and the second run would find both empty and report
  // a sign-in that was going through as incomplete.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    void (async () => {
      const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const jwt = fragment.get('id_token');
      const oauthError = fragment.get('error');

      // Whatever happens next, the fragment does not stay in history.
      window.history.replaceState(null, '', window.location.pathname);

      const pending = readPending(sessionStorage.getItem(PENDING_SIGN_IN_KEY));
      sessionStorage.removeItem(PENDING_SIGN_IN_KEY);

      if (oauthError) {
        const name = pending ? PROVIDER_NAME[pending.provider] : 'The';
        setFailure({
          connect: pending?.connect === true,
          message: oauthError === 'access_denied'
            ? `${name} sign-in was cancelled.`
            : `${name} sign-in did not go through. Try again, or use email and password. If your company blocks it, ask your admin.`,
        });
        return;
      }
      if (!jwt || !pending) {
        setFailure({ message: RESTART });
        return;
      }

      try {
        // From "Connect" on the Security page: the person is signed in, and this adds a second way in. No new session.
        if (pending.connect === true) {
          const res = await fetch('/api/auth/identities', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jwt,
              provider: pending.provider,
              ephemeralPublicKey: pending.ephemeralPublicKey,
              maxEpoch: pending.maxEpoch,
              randomness: pending.randomness,
            }),
          });
          const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          if (!res.ok) {
            setFailure({ message: body.error ?? `Your ${PROVIDER_NAME[pending.provider]} account was not connected.`, code: body.code, connect: true });
            return;
          }
          toast.success(`${PROVIDER_NAME[pending.provider]} is connected. You can sign in with it from now on.`);
          router.replace(SECURITY);
          return;
        }

        const res = await fetch('/api/auth/zklogin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jwt,
            provider: pending.provider,
            ephemeralPublicKey: pending.ephemeralPublicKey,
            maxEpoch: pending.maxEpoch,
            randomness: pending.randomness,
            accepted: pending.accepted === true,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string; passwordRemoved?: boolean; next?: string; again?: boolean; ways?: CodeWays };

        if (!res.ok) {
          setFailure({ message: body.error ?? 'Sign-in could not be verified.', code: body.code });
          return;
        }
        if (body.passwordRemoved) {
          // Someone had registered this address and never confirmed it.
          toast.info('This email was registered before but never confirmed, so its old password no longer works. Use Forgot password to set a new one.', { duration: 12_000 });
        }

        if (body.next === 'set_codes') {
          setSetUp(body.again ? 'again' : 'first');
          return;
        }
        if (body.next === 'code') {
          setWays(body.ways ?? { devices: 0, passkey: null });
          return;
        }

        // Identity is established. Authority is not — and neither is the
        // business verification that authority depends on.
        //
        // Home is the first screen after every sign-in (v2 D14). This used to
        // go straight to /settings/kyb, because a banner alone is not an
        // onboarding step. The step is on Home now: Account setup stays on the
        // rail, with its progress, until setup is complete, and the read-only
        // banner links to verification.
        router.replace('/welcome');
      } catch {
        setFailure({ message: 'Sign-in could not be completed. Check your connection and try again.' });
      }
    })();
  }, [router]);

  if (failure?.connect) {
    return (
      <IsometricAuthShell eyebrow="Security" title="Nothing was connected" description="You are still signed in. Nothing on your account changed.">
        <p className="iso-auth-error" role="alert">{failure.message}</p>
        <Link href={SECURITY} className="iso-auth-submit iso-auth-return">Back to Security</Link>
      </IsometricAuthShell>
    );
  }

  if (failure) {
    const needsAccount = failure.code === 'no_account';
    return (
      <IsometricAuthShell
        eyebrow="Business workspace"
        title={needsAccount ? 'Create your account first' : 'Sign-in did not complete'}
        description="You are not signed in yet."
      >
        <p className="iso-auth-error" role="alert">{failure.message}</p>
        <Link href={needsAccount ? '/signup' : '/login'} className="iso-auth-submit iso-auth-return">
          {needsAccount ? 'Create a business account' : 'Back to sign in'}
        </Link>
        {needsAccount ? (
          <p className="iso-auth-switch">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        ) : null}
      </IsometricAuthShell>
    );
  }

  if (setUp) return <SetCodesStep again={setUp === 'again'} onDone={() => router.replace('/welcome')} onRestart={() => router.replace('/login')} />;
  if (ways) return <CodeStep ways={ways} onDone={() => router.replace('/welcome')} onRestart={() => router.replace('/login')} />;

  return <SplashLoading label="Verifying your sign-in" />;
}
