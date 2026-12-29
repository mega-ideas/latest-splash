import { onlyThisPasskey, toBase64Url as b64u } from './passkey-id.ts';

/**
 * Ask the person's passkey, in the browser, to sign a message Splash prepared.
 *
 * The browser is asked for the person's own passkey by its id. One saved before
 * the id was kept has none (lib/auth/passkey-id.ts): then the browser offers the
 * passkeys it has for this site. Either way the server takes only the signature
 * of the one it expects (readPasskeyAssertion).
 */
export type PasskeySignRequest = { payload: string; challenge: string; rpId: string; browserId?: string | null };
export type SignedByPasskey = { clientDataJSON: string; authenticatorData: string; signature: string };

/** Null when the person closed the prompt, or the device had no passkey for this site. */
export async function askPasskey(sign: PasskeySignRequest): Promise<SignedByPasskey | null> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) throw new Error('This browser cannot use a passkey.');
  // The passkey signs only the message shown: the challenge must be this message's own hash, worked out here.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sign.payload));
  if (b64u(digest) !== sign.challenge) throw new Error('The message to sign did not match what was shown. Nothing was signed.');
  const credential = (await navigator.credentials
    .get({ publicKey: { challenge: digest, rpId: sign.rpId, userVerification: 'required', timeout: 120_000, ...onlyThisPasskey(sign.browserId) } })
    .catch(() => null)) as PublicKeyCredential | null;
  if (!credential) return null;
  const r = credential.response as AuthenticatorAssertionResponse;
  return { clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature) };
}
