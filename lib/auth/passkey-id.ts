/**
 * The browser's own id for a passkey (WebAuthn's credential id), kept as text.
 *
 * With it a person is asked for exactly the passkey Splashz knows. Without it their phone lists every passkey it has for
 * this site, an old one or another account's too, and picking the wrong one is refused (Sky, 29 Dec 2026). The id is
 * public and opens nothing: only the device that holds the passkey can answer.
 *
 * Null for a passkey saved before the id was kept. Then any of them may be offered, and the server still takes only the
 * right one. Restoring the passkey on the Security page fills it in.
 */
export const PASSKEY_ID = /^[A-Za-z0-9_-]{8,1400}$/;

/** What the browser needs to ask for somebody's own passkey. All of it is public. */
export type OwnPasskey = { publicKey: string; rpId: string; browserId?: string | null };

export const toBase64Url = (bytes: Uint8Array | ArrayBuffer): string =>
  btoa(Array.from(new Uint8Array(bytes), (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** For navigator.credentials.get: this passkey and no other, when its id is known. */
export const onlyThisPasskey = (browserId: string | null | undefined): Pick<PublicKeyCredentialRequestOptions, 'allowCredentials'> =>
  browserId ? { allowCredentials: [{ type: 'public-key', id: fromBase64Url(browserId) }] } : {};
