/**
 * Connecting a second way to sign in (Sky, 28 Dec 2026): a person who signed up with Microsoft, or with a password,
 * connects their Google account as a spare, or the other way round.
 *
 * lib/auth/provider-sign-in.ts never links two accounts by itself, and still does not: an email that matches is not proof
 * that two accounts are one person. Here the person is already signed in and asks for it, so the proof is both at once:
 * their open session and a fresh token from the provider. That is also why this one may carry a different email address.
 *
 * The rules:
 *   1. The person signed in within the last 15 minutes (`freshEnough`). A session left open on a desk cannot be used to
 *      add a way in that outlives it.
 *   2. The provider proved the mailbox, as at every sign-in.
 *   3. The provider account is on no other Splashz account, and its email is not another Splashz account's.
 *   4. One account per provider. A second Google account is refused until the first is taken off.
 *   5. Taking one off never removes the last way in, and only one connected here can be taken off here.
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { users, walletIdentities } from '../db/schema.ts';
import type * as schemaModule from '../db/schema.ts';
import { findIdentityOwners, upsertWalletIdentity } from '../db/wallet-identities.ts';
import { ProviderSignInError, provenEmail } from './provider-sign-in.ts';
import { PROVIDER_NAME, type SignInProvider } from './sign-in-providers.ts';
import { canonicalIssuer, type ZkLoginClaims } from './zklogin.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DrizzleDb = PgDatabase<any, typeof schemaModule, any>;

/** How long after signing in a person may add a way to sign in. */
export const LINK_WITHIN_MS = 15 * 60 * 1000;

export function freshEnough(issuedAt: string, now = Date.now()): boolean {
  const at = Date.parse(issuedAt);
  return Number.isFinite(at) && at <= now + 60_000 && now - at <= LINK_WITHIN_MS;
}

export const providerOf = (iss: string): SignInProvider => (canonicalIssuer(iss) === 'https://accounts.google.com' ? 'google' : 'microsoft');

export type WaysIn = {
  password: boolean;
  accounts: Array<{ provider: SignInProvider; email: string | null; connectedAt: string | null; canRemove: boolean }>;
};

/** Every way this person can sign in. */
export async function waysIn(db: DrizzleDb, userId: string): Promise<WaysIn> {
  const [user] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
  const rows = await db
    .select({ iss: walletIdentities.oauthIss, email: walletIdentities.emailAtLogin, linkedAt: walletIdentities.linkedAt })
    .from(walletIdentities)
    .where(eq(walletIdentities.userId, userId));
  const password = Boolean(user?.hash);
  const byProvider = new Map<SignInProvider, (typeof rows)[number]>();
  for (const row of rows) if (!byProvider.has(providerOf(row.iss)) || row.linkedAt) byProvider.set(providerOf(row.iss), row);
  const total = byProvider.size + (password ? 1 : 0);
  return {
    password,
    accounts: [...byProvider.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([provider, row]) => ({
        provider,
        email: row.email,
        connectedAt: row.linkedAt?.toISOString() ?? null,
        canRemove: row.linkedAt !== null && total > 1,
      })),
  };
}

export type ConnectInput = {
  userId: string;
  orgId: string;
  provider: SignInProvider;
  claims: ZkLoginClaims;
  /** The Google account's Sui address, as sign-in derives it. Null for Microsoft. */
  suiAddress: string | null;
  now?: Date;
};

/** Connect it. Returns the email of the provider account, for the page and the notice. */
export async function connectSignIn(db: DrizzleDb, input: ConnectInput): Promise<{ email: string }> {
  const name = PROVIDER_NAME[input.provider];
  const email = provenEmail(input.provider, input.claims);
  const refuse = (message: string) => new ProviderSignInError('identity_conflict', message);

  return db.transaction(async (tx) => {
    // The account row is locked first, so two connects at once cannot both pass rule 4.
    const [me] = await tx.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1).for('update');
    if (!me) throw refuse('Your account was not found. Sign in again.');

    const owners = await findIdentityOwners(tx, { iss: input.claims.iss, sub: input.claims.sub });
    if (owners.some((owner) => owner !== me.id)) throw refuse(`That ${name} account already opens another Splashz account.`);
    if (owners.includes(me.id)) throw refuse(`That ${name} account already opens your Splashz account.`);

    const [other] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, me.id))).limit(1);
    if (other) throw refuse('There is already a Splashz account for that email address. Pick another one, or sign in with that one.');

    const mine = await tx.select({ iss: walletIdentities.oauthIss }).from(walletIdentities).where(eq(walletIdentities.userId, me.id));
    if (mine.some((row) => providerOf(row.iss) === input.provider)) throw refuse(`A ${name} account is already connected. Remove it first, then connect the other one.`);

    const { id } = await upsertWalletIdentity(tx, {
      userId: me.id,
      orgId: input.orgId,
      suiAddress: input.suiAddress,
      oauthIss: canonicalIssuer(input.claims.iss),
      oauthSub: input.claims.sub,
      oauthAud: input.claims.aud,
      emailAtLogin: email,
    });
    await tx.update(walletIdentities).set({ linkedAt: input.now ?? new Date() }).where(eq(walletIdentities.id, id));
    return { email };
  });
}

export type DisconnectResult = { ok: true } | { ok: false; status: number; error: string };

/** Take off an account that was connected here. */
export async function disconnectSignIn(db: DrizzleDb, input: { userId: string; provider: SignInProvider }): Promise<DisconnectResult> {
  const name = PROVIDER_NAME[input.provider];
  return db.transaction(async (tx) => {
    const [me] = await tx.select({ hash: users.passwordHash }).from(users).where(eq(users.id, input.userId)).limit(1).for('update');
    const rows = await tx.select({ id: walletIdentities.id, iss: walletIdentities.oauthIss, linkedAt: walletIdentities.linkedAt }).from(walletIdentities).where(eq(walletIdentities.userId, input.userId));
    const mine = rows.filter((row) => providerOf(row.iss) === input.provider);
    if (!me || mine.length === 0) return { ok: false as const, status: 404, error: `No ${name} account is connected.` };
    if (mine.some((row) => row.linkedAt === null)) {
      return { ok: false as const, status: 409, error: `You opened this account with ${name}, so it stays.` };
    }
    if (!me.hash && rows.length === mine.length) {
      return { ok: false as const, status: 409, error: 'This is your only way to sign in. Add another one first.' };
    }
    await tx.delete(walletIdentities).where(inArray(walletIdentities.id, mine.map((row) => row.id)));
    return { ok: true as const };
  });
}

/** The notice sent to the account's own address, so a person who did not do this finds out. */
export function signInChangedMessage(input: { provider: SignInProvider; change: 'connected' | 'removed'; appUrl: string }): { subject: string; text: string; link: string } {
  const name = PROVIDER_NAME[input.provider];
  const link = `${input.appUrl.replace(/\/+$/, '')}/dashboard/settings/security`;
  const [subject, first] =
    input.change === 'connected'
      ? [`A ${name} account can now open your Splashz account`, `A ${name} account was connected to your Splashz account. It can now sign in as you.`]
      : [`A ${name} account was removed from your Splashz account`, `A ${name} account was removed from your Splashz account. It can no longer sign in as you.`];
  return { subject, text: `${first}\n\nIf this was not you, change your password now and write to support@splashz.xyz.\n\n${link}`, link };
}
