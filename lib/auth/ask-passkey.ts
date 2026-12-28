/**
 * Ask the person's passkey, in the browser, to sign a message Splash prepared.
 *
 * No passkey id is named to the browser. Splash does not hold one: enrolment
 * saves the passkey's Sui address in that column (components/auth/PasskeyEnrolment.tsx),
 * and a browser asked for an id it does not know offers nothing at all. The
 * browser offers the passkeys it has for this site, and the server takes only
 * the signature of the one it expects (readPasskeyAssertion).
 */
export type PasskeySignRequest = { payload: string; challenge: string; rpId: string };
export type SignedByPasskey = { clientDataJSON: string; authenticatorData: string; signature: string };

const b64u = (buf: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Null when the person closed the prompt, or the device had no passkey for this site. */
export async function askPasskey(sign: PasskeySignRequest): Promise<SignedByPasskey | null> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) throw new Error('This browser cannot use a passkey.');
  // The passkey signs only the message shown: the challenge must be this message's own hash, worked out here.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sign.payload));
  if (b64u(digest) !== sign.challenge) throw new Error('The message to sign did not match what was shown. Nothing was signed.');
  const credential = (await navigator.credentials
    .get({ publicKey: { challenge: digest, rpId: sign.rpId, userVerification: 'required', timeout: 120_000 } })
    .catch(() => null)) as PublicKeyCredential | null;
  if (!credential) return null;
  const r = credential.response as AuthenticatorAssertionResponse;
  return { clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature) };
}
