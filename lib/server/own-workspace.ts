/**
 * A new customer's own business workspace (go-live item 7).
 *
 * After the mailbox is proven, a person who belongs to no business and is not
 * invited to one gets a NEW business of their own, as its owner, in the state
 * "not checked" (REGISTERED): they can look around and fill in the company
 * check, and no money moves until staff approve it.
 *
 * The business id is random. It is never derived from the email or its domain,
 * so this can never hand somebody a place in a business that already exists.
 * Joining an existing business still takes its invitation or a staff grant.
 *
 * An own workspace nobody has used (one person, nothing sent, no account) is
 * set aside when that person accepts an invitation or staff add them to a team.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';

import { ownKybOn } from '../compliance/own-kyb.ts';
import { companyChecks, memberships, organizations, teamInvitations, users } from '../db/schema.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export const OWN_WORKSPACE_PREFIX = 'org-own-';

/** Off only in a production deployment with no company check, where a new business would have nothing holding it back. */
export function ownWorkspaceOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return ownKybOn(env) || env.NODE_ENV !== 'production';
}

/** The new workspace's id, or null when none was made. */
export async function ensureOwnWorkspace(db: DrizzleDb, email: string, options: { env?: NodeJS.ProcessEnv; now?: Date } = {}): Promise<{ orgId: string } | null> {
  if (!ownWorkspaceOn(options.env)) return null;
  const normalized = email.trim().toLowerCase();
  const now = options.now ?? new Date();
  return db.transaction(async (raw) => {
    const tx = raw as unknown as DrizzleDb;
    const [user] = await tx.select({ id: users.id, verified: users.emailVerifiedAt }).from(users).where(eq(users.email, normalized)).limit(1);
    if (!user?.verified) return null;
    // Two sign-ins at once make one workspace.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`own-workspace:${user.id}`}))`);
    const held = await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.userId, user.id)).limit(1);
    if (held.length) return null;
    const invited = await tx
      .select({ id: teamInvitations.id })
      .from(teamInvitations)
      .where(and(eq(teamInvitations.email, normalized), eq(teamInvitations.status, 'pending'), gt(teamInvitations.expiresAt, now)))
      .limit(1);
    if (invited.length) return null;
    const orgId = `${OWN_WORKSPACE_PREFIX}${randomUUID()}`;
    await tx.insert(organizations).values({ id: orgId, name: `${normalized.split('@')[0]}'s business`, kybLifecycle: 'REGISTERED' });
    await tx.insert(memberships).values({ id: `mem_${user.id}_${orgId}`, userId: user.id, orgId, role: 'admin' });
    return { orgId };
  });
}

/** For a sign-in route: never turns a good sign-in into a failed one. */
export async function ensureOwnWorkspaceQuietly(db: DrizzleDb, email: string): Promise<{ orgId: string } | null> {
  try {
    return await ensureOwnWorkspace(db, email);
  } catch (error) {
    console.error('[own-workspace] could not be made', { reason: error instanceof Error ? error.name : 'unknown' });
    return null;
  }
}

/** The id of this person's own workspace when nothing has been done in it, else null. */
export async function unusedOwnWorkspace(tx: DrizzleDb, userId: string): Promise<string | null> {
  const held = await tx.select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, userId));
  if (held.length !== 1 || !held[0].orgId.startsWith(OWN_WORKSPACE_PREFIX)) return null;
  const orgId = held[0].orgId;
  const [org] = await tx
    .select({ lifecycle: organizations.kybLifecycle, account: organizations.suiBusinessAccountId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org || org.lifecycle !== 'REGISTERED' || org.account) return null;
  const members = await tx.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.orgId, orgId)).limit(2);
  if (members.length !== 1) return null;
  const started = await tx.select({ id: companyChecks.id }).from(companyChecks).where(eq(companyChecks.orgId, orgId)).limit(1);
  return started.length ? null : orgId;
}

/** Leave the unused own workspace, so another business can be joined. The empty business row stays. */
export async function releaseUnusedOwnWorkspace(tx: DrizzleDb, userId: string): Promise<boolean> {
  const orgId = await unusedOwnWorkspace(tx, userId);
  if (!orgId) return false;
  await tx.delete(memberships).where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId)));
  return true;
}
