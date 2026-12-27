/**
 * Leave for Google or Microsoft, from the browser. Used by the sign-in and sign-up buttons
 * (components/auth/ZkLoginButton.tsx) and by "Connect" on the Security page (components/security/WaysToSignIn.tsx).
 *
 * The nonce ties the token to THIS browser tab: the server recomputes it from what this tab kept, so a token taken from
 * somewhere else is refused. Only the public half of the key is kept. Nothing signs with it here, so the secret half is
 * never written down.
 */
import { providerSignInUrl, type OfferedProvider, type PendingSignIn } from './sign-in-providers.ts';

export const PENDING_SIGN_IN_KEY = 'splash.zklogin.pending';

export async function beginProviderSignIn({ provider, clientId, maxEpoch }: OfferedProvider, purpose: 'signin' | 'signup' | 'connect'): Promise<void> {
  const { Ed25519Keypair } = await import('@mysten/sui/keypairs/ed25519');
  const { generateNonce, generateRandomness } = await import('@mysten/sui/zklogin');
  const ephemeral = Ed25519Keypair.generate().getPublicKey();
  const randomness = generateRandomness();
  const pending: PendingSignIn = {
    provider,
    maxEpoch,
    randomness,
    ephemeralPublicKey: ephemeral.toBase64(),
    accepted: purpose === 'signup',
    ...(purpose === 'connect' ? { connect: true } : {}),
  };
  sessionStorage.setItem(PENDING_SIGN_IN_KEY, JSON.stringify(pending));
  window.location.assign(providerSignInUrl({ provider, clientId, origin: window.location.origin, nonce: generateNonce(ephemeral, maxEpoch, randomness) }));
}
