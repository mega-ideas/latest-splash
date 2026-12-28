'use client';

/**
 * Keys that are not this person's own passkey, in the browser: a backup key on
 * somebody else's phone, a spare on a second device, and the new key that takes
 * the place of a lost one. Each is a passkey for this site. Only its public half
 * ever leaves the device it was made on.
 */
import { fromBase64, toBase64 } from '@mysten/sui/utils';

import { passkeyBackupFrom } from '@/lib/auth/passkey-backup';
import type { PasskeyBackup } from '@/lib/security/status';

/** What the browser needs to ask for one key by name. All of it is public. */
export type OtherKey = { publicKey: string; credentialId: string; rpId: string };
export type MadeKey = OtherKey & { backup: PasskeyBackup | null };

/** Fetching a phone and reading a QR code takes longer than a fingerprint. */
const WAIT_MS = 180_000;

const toBase64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (text: string) => fromBase64(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '='));

/** Made on the very device it should be a backup for. */
export class SameDeviceError extends Error {}

async function provider(rpId: string, on: 'this_device' | 'another_device', label: string) {
  const { BrowserPasskeyProvider } = await import('@mysten/sui/keypairs/passkey');
  return new BrowserPasskeyProvider(label, {
    rp: { name: 'Splashz', id: rpId },
    timeout: WAIT_MS,
    hints: on === 'this_device' ? ['client-device', 'hybrid'] : ['hybrid', 'security-key'],
    authenticatorSelection: {
      // Another phone by QR code, or a security key: a backup on the same device is lost with it.
      authenticatorAttachment: on === 'another_device' ? 'cross-platform' : undefined,
      userVerification: 'required',
      residentKey: 'required',
    },
  } as ConstructorParameters<typeof BrowserPasskeyProvider>[1]);
}

/** Make a key. `label` is the name the device lists it under, so whoever keeps it knows what it is. */
export async function makeKey(input: { rpId: string; on: 'this_device' | 'another_device'; label: string }): Promise<MadeKey> {
  const { PasskeyKeypair } = await import('@mysten/sui/keypairs/passkey');
  const device = await provider(input.rpId, input.on, input.label);
  let backup: PasskeyBackup | null = null;
  let sameDevice = false;
  const keypair = await PasskeyKeypair.getPasskeyInstance({
    create: async () => {
      const made = await device.create();
      backup = passkeyBackupFrom((made.response as AuthenticatorAttestationResponse).getAuthenticatorData?.());
      sameDevice = made.authenticatorAttachment === 'platform';
      return made;
    },
    get: (challenge, credentialId) => device.get(challenge, credentialId),
  });
  const id = keypair.getCredentialId();
  if (input.on === 'another_device' && sameDevice) throw new SameDeviceError('That key is on this device. It has to be on another one, or it is lost together with this device. Try again, and pick another phone or a security key.');
  if (!id) throw new Error('The device did not say which key it made. Try again.');
  return { publicKey: keypair.getPublicKey().toBase64(), credentialId: toBase64Url(id), rpId: input.rpId, backup };
}

async function keypairOf(key: OtherKey) {
  const { PasskeyKeypair } = await import('@mysten/sui/keypairs/passkey');
  // The key is asked for by its own id, so the browser offers that one and no other.
  return new PasskeyKeypair(fromBase64(key.publicKey), await provider(key.rpId, 'another_device', 'Splashz'), fromBase64Url(key.credentialId));
}

/** This key signs one text the server asked for. */
export async function signTextWith(key: OtherKey, message: string): Promise<string> {
  const { signature } = await (await keypairOf(key)).signPersonalMessage(new TextEncoder().encode(message));
  return signature;
}

/** This key signs the exact bytes that were reviewed on this screen. */
export async function signTransactionWith(key: OtherKey, transactionBytesB64: string): Promise<string> {
  const { signature } = await (await keypairOf(key)).signTransaction(fromBase64(transactionBytesB64));
  return signature;
}
