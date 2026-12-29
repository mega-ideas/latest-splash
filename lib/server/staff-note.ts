/** The line a staff route writes in the staff log, once its change went through (lib/server/staff-log.ts). */
import 'server-only';

import type { StaffAction } from '../staff/log.ts';
import { sendOperatorAlert } from './operator-alerts';
import { staffDid, type About, type Doer } from './staff-log';
import type { DrizzleDb } from './wallet-signing-store';

/**
 * The change is already made, so a line that cannot be written does not turn a yes into an error for the person who pressed.
 * It is tried twice, and then the operators are told that one line is missing and whose it is.
 */
export async function noteStaff(who: Doer, action: StaffAction, about: About = {}): Promise<void> {
  // A development machine without a database has no log. Production refuses staff sign-in without one.
  if (!process.env.DATABASE_URL) return;
  const { getDb } = await import('@/lib/db/client');
  const at = new Date();
  for (let tries = 1; ; tries += 1) {
    try {
      return await staffDid(getDb() as unknown as DrizzleDb, who, action, about, at);
    } catch (error) {
      if (tries < 2) continue;
      console.error('[staff-log] a line could not be written:', action, error instanceof Error ? error.message : error);
      await sendOperatorAlert({ kind: 'staff_log_missing', severity: 'warning', action, by: who.id, ref: about.ref ?? null }).catch(() => undefined);
      return;
    }
  }
}
