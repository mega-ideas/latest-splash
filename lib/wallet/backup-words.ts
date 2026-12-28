/** Who may keep a backup key, and how a key is named on screen, in an e-mail and in the record. Pure and client-safe. */
import type { BackupKind } from './key-plan.ts';

export const HOLDER_ROLES = [
  { code: 'lawyer', label: 'Our lawyer' },
  { code: 'cfo', label: 'Our CFO or finance lead' },
  { code: 'director', label: 'A director or shareholder' },
  { code: 'custodian', label: 'A custodian or trust company' },
  { code: 'other', label: 'Someone else we trust' },
] as const;
export type HolderRole = (typeof HOLDER_ROLES)[number]['code'];
export const isHolderRole = (v: unknown): v is HolderRole => HOLDER_ROLES.some((r) => r.code === v);

export const HOLDER_NAME_MAX = 60;

const SHORT: Record<HolderRole, string> = { lawyer: 'lawyer', cfo: 'CFO', director: 'director', custodian: 'custodian', other: 'keeps it for you' };
export const holderRoleWords = (role: string | null): string => (isHolderRole(role) ? SHORT[role] : 'keeps it for you');

export const backupKeyName = (key: { kind: BackupKind; holderName: string | null }): string => (key.kind === 'spare' ? 'Your spare key' : `Backup key with ${key.holderName ?? 'someone you trust'}`);
