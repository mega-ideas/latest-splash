'use client';

import { useLoad } from '@/components/wallet/parts';
import type { OtherKey } from '@/lib/wallet/other-key';
import type { BackupKind } from '@/lib/wallet/key-plan';

/** One backup key as GET /api/wallet/keys answers it. */
export type KeyWire = {
  id: string;
  kind: BackupKind;
  holderName: string | null;
  holderRole: string | null;
  /** The one in use: a retired key is listed only while the wallet still holds it. */
  live: boolean;
  inWallet: boolean;
  checkedAt: string;
  createdAt: string;
  sign: OtherKey;
};

export type KeysWire = {
  supported: boolean;
  hasWallet: boolean;
  /** A change of the wallet is already open. */
  changing: boolean;
  soleOwner: boolean;
  company: string;
  rpId: string;
  own: { made: boolean; inWallet: boolean };
  keys: KeyWire[];
};

export function useKeys(enabled = true) {
  return useLoad<KeysWire>(enabled ? '/api/wallet/keys' : null, 'Your keys could not be read just now.');
}
