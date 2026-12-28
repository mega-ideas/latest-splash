/**
 * Whether a passkey is kept in the person's Google, Apple or password manager account, or on one device only.
 *
 * The device says so itself, in the flags byte of the authenticator data it returns every time (WebAuthn Level 3, 6.1.3):
 * bit 3, BE, "this passkey may be copied to the person's other devices"; bit 4, BS, "it has been". A passkey with BS set
 * comes back on a new phone. One without is gone with the device.
 *
 * It is what the browser reports, so it only ever words a reminder. Nothing is allowed or refused because of it.
 */
import type { PasskeyBackup } from '../security/status.ts';

const FLAGS_AT = 32; // after the 32-byte SHA-256 of the site
const BACKED_UP = 0x10;

export function passkeyBackupFrom(authenticatorData: ArrayBuffer | Uint8Array | null | undefined): PasskeyBackup | null {
  if (!authenticatorData) return null;
  const bytes = authenticatorData instanceof Uint8Array ? authenticatorData : new Uint8Array(authenticatorData);
  // 32 bytes of site hash, 1 of flags, 4 of counter: anything shorter is not authenticator data.
  if (bytes.length < 37) return null;
  return (bytes[FLAGS_AT] & BACKED_UP) !== 0 ? 'synced' : 'this_device';
}

export function isPasskeyBackup(value: unknown): value is PasskeyBackup {
  return value === 'synced' || value === 'this_device';
}
