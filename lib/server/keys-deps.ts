/** What the backup key and lost key routes run on: the live wallet of the session's business, this site's passkeys, and its owners' e-mail. */
import 'server-only';

import { relyingPartyId } from '@/lib/auth/passkey';
import { resolveEmailTransport } from '@/lib/auth/email-transport';
import type { BackupKeyDeps } from '@/lib/server/backup-keys';
import type { LostKeyDeps } from '@/lib/server/lost-key';
import { tellOwners } from '@/lib/server/owners-notifier';
import { enrolledPasskeyVerifier } from '@/lib/server/step-up';
import type { WalletRoute } from '@/lib/server/wallet-route';

export function backupKeyDeps(route: WalletRoute): BackupKeyDeps {
  return { db: route.db, rpId: relyingPartyId(), now: () => new Date(), tellOwners: (message) => tellOwners(route.db, route.orgId, message) };
}

export function lostKeyDeps(route: WalletRoute): LostKeyDeps {
  return {
    ...backupKeyDeps(route),
    ctx: route.ctx,
    verifyPasskey: enrolledPasskeyVerifier(route.db),
    verifyFoundPasskey: enrolledPasskeyVerifier(route.db, { evenIfReportedLost: true }),
    tellStaff,
  };
}

/** The staff address, when there is one. An e-mail that cannot be sent undoes nothing: the console lists the request. */
async function tellStaff(message: { subject: string; text: string }): Promise<void> {
  const to = (process.env.ADMIN_EMAIL ?? '').trim();
  if (!to) return;
  const link = `${(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')}/admin/lost-keys`;
  try {
    await resolveEmailTransport(process.env).sendMessage({ to, subject: message.subject, text: `${message.text}\n\n${link}`, link });
  } catch (error) {
    console.warn('[lost-key] the staff e-mail could not be sent', error instanceof Error ? error.name : 'unknown');
  }
}
