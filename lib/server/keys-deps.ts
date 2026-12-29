/** What the backup key and lost key routes run on: the live wallet of the session's business, this site's passkeys, and its owners' e-mail. */
import 'server-only';

import { relyingPartyId } from '@/lib/auth/passkey';
import type { BackupKeyDeps } from '@/lib/server/backup-keys';
import type { LostKeyDeps } from '@/lib/server/lost-key';
import { tellOwners } from '@/lib/server/owners-notifier';
import { tellStaff } from '@/lib/server/staff-notifier';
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
    tellStaff: (message) => tellStaff({ ...message, path: '/admin/lost-keys' }),
  };
}
