'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactElement } from 'react';

import {
  PROVIDER_FOR,
  PROVIDER_NAME,
  providerSignInUrl,
  type OfferedProvider,
  type PendingSignIn,
  type SignInProvider,
} from '@/lib/auth/sign-in-providers';

/**
 * "Continue with Google" and "Continue with Microsoft", on the sign-in and the
 * sign-up page.
 *
 * A button renders only when the server says that provider can complete here
 * (GET /api/auth/zklogin/params). A button that fails after a full round trip
 * to the provider is worse than no button, so with none ready this renders
 * nothing at all.
 *
 * What signing in this way gets you: identity. It does not get you authority.
 * The session carries no membership, so every financial route refuses it until
 * someone grants one, the same as a password account. That is asserted in
 * tests/zklogin-authority.test.mjs, not just intended.
 *
 * On the sign-up page the terms line sits under the buttons, and pressing one
 * there is what accepts them. The sign-in page never opens an account: an
 * address with none is sent to sign up (lib/auth/provider-sign-in.ts).
 */

type Params = { enabled: boolean; providers?: OfferedProvider[] };

const MARK: Record<SignInProvider, () => ReactElement> = { google: GoogleMark, microsoft: MicrosoftMark };

export default function ZkLoginButton({
  page = 'signin',
  onError,
}: {
  page?: 'signin' | 'signup';
  onError?: (message: string) => void;
}) {
  const [params, setParams] = useState<Params | null>(null);
  const [starting, setStarting] = useState<SignInProvider | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/auth/zklogin/params', { cache: 'no-store' });
        const body = (await res.json()) as Params;
        if (!cancelled) setParams(body);
      } catch {
        // A params failure means the buttons do not appear. It is not worth
        // an error message on a page whose own form works fine.
        if (!cancelled) setParams({ enabled: false });
      }
    })();
    // Back from the provider without finishing: the browser may restore this
    // page as it was left, with the button still waiting.
    const restored = (event: PageTransitionEvent) => { if (event.persisted) setStarting(null); };
    window.addEventListener('pageshow', restored);
    return () => {
      cancelled = true;
      window.removeEventListener('pageshow', restored);
    };
  }, []);

  const offered = params?.enabled ? params.providers ?? [] : [];
  if (offered.length === 0) return null;

  async function start({ provider, clientId, maxEpoch }: OfferedProvider) {
    setStarting(provider);
    onError?.('');
    try {
      const { Ed25519Keypair } = await import('@mysten/sui/keypairs/ed25519');
      const { generateNonce, generateRandomness } = await import('@mysten/sui/zklogin');

      // The nonce ties the token to THIS browser tab: the server recomputes it
      // from what this tab kept, so a token taken from somewhere else is
      // refused. Only the public half of the key is kept. Nothing signs with
      // it here, so the secret half is never written down.
      const ephemeral = Ed25519Keypair.generate().getPublicKey();
      const randomness = generateRandomness();
      const pending: PendingSignIn = {
        provider,
        maxEpoch,
        randomness,
        ephemeralPublicKey: ephemeral.toBase64(),
        accepted: page === 'signup',
      };
      sessionStorage.setItem('splash.zklogin.pending', JSON.stringify(pending));

      window.location.assign(providerSignInUrl({
        provider,
        clientId,
        origin: window.location.origin,
        nonce: generateNonce(ephemeral, maxEpoch, randomness),
      }));
    } catch {
      setStarting(null);
      onError?.(`${PROVIDER_NAME[provider]} sign-in could not be started. Reload the page and try again.`);
    }
  }

  return (
    <>
      <div className="iso-auth-divider" role="separator">
        <span>or</span>
      </div>
      <ul className="iso-auth-providers">
        {offered.map((entry) => {
          const Mark = MARK[entry.provider];
          const name = PROVIDER_NAME[entry.provider];
          return (
            <li key={entry.provider}>
              <button
                type="button"
                className="iso-auth-oauth"
                onClick={() => void start(entry)}
                disabled={starting !== null}
                aria-describedby={`sign-in-${entry.provider}-for`}
              >
                <Mark />
                {starting === entry.provider ? `Opening ${name}…` : `Continue with ${name}`}
              </button>
              <p id={`sign-in-${entry.provider}-for`} className="iso-auth-oauth-note">{PROVIDER_FOR[entry.provider]}</p>
            </li>
          );
        })}
      </ul>
      <p className="iso-auth-oauth-note">Any other company email uses the form above.</p>
      {page === 'signup' ? (
        <p className="iso-auth-oauth-terms">
          By continuing you agree to the Splashz{' '}
          <Link href="/terms-of-service" target="_blank" rel="noopener">terms</Link>{' '}
          and confirm you may register this business.
        </p>
      ) : (
        <p className="iso-auth-oauth-terms">
          Signing in proves who you are. An administrator grants what you can do.
        </p>
      )}
    </>
  );
}

/** Google's mark, inline so the button needs no network request to render. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true" width="18" height="18">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  );
}

/** Microsoft's mark: four squares, one pixel apart, from its branding guide. */
function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" aria-hidden="true" width="18" height="18">
      <path fill="#F25022" d="M1 1h9v9H1z" />
      <path fill="#7FBA00" d="M11 1h9v9h-9z" />
      <path fill="#00A4EF" d="M1 11h9v9H1z" />
      <path fill="#FFB900" d="M11 11h9v9h-9z" />
    </svg>
  );
}
