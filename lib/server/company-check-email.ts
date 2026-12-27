/**
 * The company check's emails: to the business's owners, and one to the staff
 * address (ADMIN_EMAIL) for each case sent. A mail that cannot be sent is
 * logged and never undoes the decision. No document or ID detail is mailed.
 */
import { and, eq } from 'drizzle-orm';

import { resolveEmailTransport, type EmailTransport } from '../auth/email-transport.ts';
import { memberships, users } from '../db/schema.ts';
import type { CheckNotice } from './company-check.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export function companyCheckMessage(notice: CheckNotice, appUrl: string): { subject: string; text: string; link: string } {
  const base = appUrl.replace(/\/+$/, '');
  const link = notice.kind === 'staff_new_case' ? `${base}/admin/kyb` : `${base}/settings/kyb`;
  const name = notice.companyName || 'your company';
  const body: Record<CheckNotice['kind'], [string, string]> = {
    received: ['We received your company check', `We received the company check for ${name}. Splashz staff will look at it and email you. Money can move only after it is approved.`],
    approved: ['Your company is approved', `The company check for ${name} is approved. Sign in to finish setting up and move money.`],
    more_needed: ['We need more for your company check', `We need something more for ${name} before we can decide.`],
    rejected: ['Your company check was not approved', `The company check for ${name} was not approved.`],
    paused: ['Your business is paused', `Splashz has paused ${name}. Money cannot be added, sent or withdrawn while it is paused.`],
    staff_new_case: ['A company check is waiting', `${name} sent its company check.`],
  };
  const [subject, first] = body[notice.kind];
  const reason = 'reason' in notice ? `\n\nReason: ${notice.reason}` : '';
  return { subject, text: `${first}${reason}\n\n${link}`, link };
}

export function companyCheckNotifier(db: DrizzleDb, env: NodeJS.ProcessEnv = process.env, transport?: EmailTransport) {
  return async (notice: CheckNotice): Promise<void> => {
    try {
      const to =
        notice.kind === 'staff_new_case'
          ? [(env.ADMIN_EMAIL ?? '').trim()].filter(Boolean)
          : (
              await db
                .select({ email: users.email })
                .from(memberships)
                .innerJoin(users, eq(users.id, memberships.userId))
                .where(and(eq(memberships.orgId, notice.orgId), eq(memberships.role, 'admin')))
            ).map((r) => r.email);
      if (to.length === 0) return;
      const mail = transport ?? resolveEmailTransport(env);
      const message = companyCheckMessage(notice, env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000');
      for (const address of to) await mail.sendMessage({ to: address, ...message });
    } catch (error) {
      console.warn('[company-check] an email could not be sent', { kind: notice.kind, orgId: notice.orgId, reason: error instanceof Error ? error.name : 'unknown' });
    }
  };
}
