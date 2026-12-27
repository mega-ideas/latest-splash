import { and, eq, isNull, sql } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { passkeyCredentials, users } from '../db/schema.ts';
import type * as schemaModule from '../db/schema.ts';
import {
  ensureUserForIdentity,
  findConnectedAccount,
  findIdentityOwners,
  listUserIdentities,
  upsertWalletIdentity,
} from '../db/wallet-identities.ts';
import { markEmailVerified, userIdFromEmail } from './accounts.ts';
import {
  PROVIDER_NAME,
  isGoogleMailDomain,
  isMicrosoftMailDomain,
  type SignInProvider,
} from './sign-in-providers.ts';
import { MICROSOFT_PERSONAL_TENANT, canonicalIssuer, type ZkLoginClaims } from './zklogin.ts';

/**
 * Which account a verified Google or Microsoft token signs in to.
 *
 * lib/auth/zklogin.ts has already proved the token is real and is for us. That
 * is not enough: accounts here are keyed by email, and a real token can carry
 * an email its holder does not own. The rules, in order:
 *
 *  1. The provider must prove the mailbox, on every sign-in. Google with
 *     `email_verified: true`. Microsoft with `xms_edov`, or a personal account.
 *  2. An account remembers who signed in to it (issuer + subject). Someone else
 *     with the same address, or the same person at the other provider, is
 *     refused, never quietly linked.
 *  3. The FIRST time a provider is used for an address, the provider must also
 *     run that mailbox. A Google or Microsoft account can be made with any
 *     company address and keeps it after the person has left the company, so a
 *     check done once, years ago, does not open an account today.
 *  4. An account with a password:
 *       - proven before: linked, and the password keeps working;
 *       - never proven: whoever set that password never showed they read this
 *         mailbox, and this person just did. The mailbox owner wins, exactly as
 *         when a delivered link is opened (lib/auth/email-verification.ts): the
 *         password and any passkey go, and every open session ends.
 *  5. A new account needs the terms accepted, and self sign-up open.
 *  6. A provider account its owner connected while signed in
 *     (lib/auth/linked-sign-in.ts) opens the account it was connected to,
 *     whatever its email address. It is found by issuer and subject, which the
 *     provider never reuses, so rules 2 to 5 have nothing left to decide.
 *
 * It grants nothing. Authority is a separate row, given on purpose.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DrizzleDb = PgDatabase<any, typeof schemaModule, any>;

export type ProviderSignInRefusal =
  | 'email_missing'
  | 'email_unproven'
  | 'mailbox_not_owned'
  | 'identity_conflict'
  | 'no_account'
  | 'signup_closed';

const STATUS: Record<ProviderSignInRefusal, number> = {
  email_missing: 403,
  email_unproven: 403,
  mailbox_not_owned: 403,
  identity_conflict: 409,
  no_account: 403,
  signup_closed: 403,
};

/** A refusal. Its message is shown to the person as it is. */
export class ProviderSignInError extends Error {
  readonly code: ProviderSignInRefusal;
  readonly status: number;

  constructor(code: ProviderSignInRefusal, message: string) {
    super(message);
    this.name = 'ProviderSignInError';
    this.code = code;
    this.status = STATUS[code];
  }
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Rule 1. The address this token proves, or a refusal. */
export function provenEmail(provider: SignInProvider, claims: ZkLoginClaims): string {
  const email = (claims.email ?? '').trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_SHAPE.test(email)) {
    throw new ProviderSignInError(
      'email_missing',
      provider === 'google'
        ? 'Google did not share your email address. Try again and allow it, or use email and password.'
        : 'Microsoft did not share a confirmed email address for this account. Use email and password, or ask your Microsoft 365 admin to verify your company domain.',
    );
  }
  if (provider === 'google') {
    if (claims.emailVerified === true) return email;
    throw new ProviderSignInError(
      'email_unproven',
      'Google has not confirmed this email address. Confirm it in your Google account, or use email and password.',
    );
  }
  if (claims.emailDomainVerified === true || claims.tenantId === MICROSOFT_PERSONAL_TENANT) return email;
  throw new ProviderSignInError(
    'email_unproven',
    'Microsoft could not confirm that your company owns this email address. Use email and password, or ask your Microsoft 365 admin to verify your company domain.',
  );
}

/** Rule 3. Whether this provider runs the mailbox itself. */
export function providerRunsMailbox(provider: SignInProvider, claims: ZkLoginClaims, email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (provider === 'google') return isGoogleMailDomain(domain) || Boolean(claims.hostedDomain);
  if (claims.tenantId === MICROSOFT_PERSONAL_TENANT) return isMicrosoftMailDomain(domain);
  return claims.emailDomainVerified === true;
}

export type ProviderSignInInput = {
  provider: SignInProvider;
  claims: ZkLoginClaims;
  /** The person was shown the terms line and pressed the button under it. */
  accepted: boolean;
  /** Whether anyone may open an account here, as for a password sign-up. */
  signupOpen: boolean;
};

type AccountRow = { id: string; hasPassword: boolean; provenAt: Date | null };

async function findAccountRow(db: DrizzleDb, email: string, lock: boolean): Promise<AccountRow | null> {
  const query = db
    .select({ id: users.id, passwordHash: users.passwordHash, provenAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  const [row] = await (lock ? query.for('update') : query);
  return row ? { id: row.id, hasPassword: row.passwordHash !== null, provenAt: row.provenAt } : null;
}

function notRun(provider: SignInProvider): ProviderSignInError {
  return new ProviderSignInError(
    'mailbox_not_owned',
    `${PROVIDER_NAME[provider]} does not run the mailbox for this email address, so it cannot open a Splashz account. Use email and password.`,
  );
}

/** Rules 2 and 3, for an account that exists. */
async function assertSamePerson(
  db: DrizzleDb,
  account: AccountRow,
  input: ProviderSignInInput,
  email: string,
): Promise<void> {
  const { provider, claims } = input;
  const iss = canonicalIssuer(claims.iss);
  const known = await listUserIdentities(db, account.id);

  if (known.length === 0) {
    if (!providerRunsMailbox(provider, claims, email)) throw notRun(provider);
    return;
  }
  if (known.some((identity) => identity.iss === iss && identity.sub === claims.sub)) return;

  const usual: SignInProvider = known[0].iss === 'https://accounts.google.com' ? 'google' : 'microsoft';
  throw new ProviderSignInError(
    'identity_conflict',
    usual === provider
      ? `This email is linked to a different ${PROVIDER_NAME[provider]} account. Use email and password, or contact support.`
      : `This email signs in with ${PROVIDER_NAME[usual]}. Use Continue with ${PROVIDER_NAME[usual]}, or email and password.`,
  );
}

/** Rule 2, from the other side: this identity is not already someone else's. */
async function assertNotElsewhere(db: DrizzleDb, accountId: string | null, input: ProviderSignInInput): Promise<void> {
  const owners = await findIdentityOwners(db, { iss: input.claims.iss, sub: input.claims.sub });
  if (owners.some((owner) => owner !== accountId)) {
    throw new ProviderSignInError(
      'identity_conflict',
      `This ${PROVIDER_NAME[input.provider]} account is linked to another email address on Splashz. Use email and password, or contact support.`,
    );
  }
}

/** Rules 3 and 5, for an address with no account. */
function assertMayOpenAccount(input: ProviderSignInInput, email: string): void {
  if (!providerRunsMailbox(input.provider, input.claims, email)) throw notRun(input.provider);
  if (!input.accepted) {
    throw new ProviderSignInError('no_account', 'There is no Splashz account for this email yet. Create a business account first.');
  }
  if (!input.signupOpen) {
    throw new ProviderSignInError('signup_closed', 'New business accounts are opened by the Splashz team. Contact us to open yours.');
  }
}

/**
 * Every rule, reading only. The route asks this first, so a sign-in that will
 * be refused leaves nothing behind, and a new account is counted against the
 * sign-up limit before it is made.
 */
export async function checkProviderSignIn(
  db: DrizzleDb,
  input: ProviderSignInInput,
): Promise<{ email: string; opensAccount: boolean }> {
  const connected = await findConnectedAccount(db, input.claims);
  if (connected) return { email: connected.email, opensAccount: false };
  const email = provenEmail(input.provider, input.claims);
  const account = await findAccountRow(db, email, false);
  await assertNotElsewhere(db, account?.id ?? null, input);
  if (account) await assertSamePerson(db, account, input, email);
  else assertMayOpenAccount(input, email);
  return { email, opensAccount: account === null };
}

export type ProviderSignInResult = {
  userId: string;
  email: string;
  credentialVersion: number;
  /** This sign-in opened the account. */
  created: boolean;
  /** Rule 4: a password nobody had proven was removed. The person is told. */
  passwordRemoved: boolean;
};

/**
 * Rule 6. The account row is locked before the connection is read, so one that
 * is being taken off at the same moment does not open a session after it.
 */
async function signInConnected(
  db: DrizzleDb,
  input: ProviderSignInInput & { orgId: string; suiAddress: string | null },
): Promise<ProviderSignInResult | null> {
  const found = await findConnectedAccount(db, input.claims);
  if (!found) return null;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ credentialVersion: users.credentialVersion })
      .from(users)
      .where(eq(users.id, found.userId))
      .limit(1)
      .for('update');
    const still = await findConnectedAccount(tx, input.claims);
    if (!row || still?.userId !== found.userId) return null;
    await upsertWalletIdentity(tx, {
      userId: found.userId,
      orgId: input.orgId,
      suiAddress: input.suiAddress,
      oauthIss: canonicalIssuer(input.claims.iss),
      oauthSub: input.claims.sub,
      oauthAud: input.claims.aud,
      emailAtLogin: input.claims.email?.trim().toLowerCase() || null,
    });
    return { userId: found.userId, email: found.email, credentialVersion: row.credentialVersion, created: false, passwordRemoved: false };
  });
}

/**
 * Sign in, all or nothing. The account row is locked first and every rule is
 * read again under the lock, so two people arriving together with the same
 * address cannot both be the first.
 */
export async function completeProviderSignIn(
  db: DrizzleDb,
  input: ProviderSignInInput & { orgId: string; suiAddress: string | null; now?: Date },
): Promise<ProviderSignInResult> {
  const now = input.now ?? new Date();
  const connected = await signInConnected(db, input);
  if (connected) return connected;
  const email = provenEmail(input.provider, input.claims);

  return db.transaction(async (tx) => {
    let account = await findAccountRow(tx, email, true);
    const created = account === null;
    if (!account) {
      assertMayOpenAccount(input, email);
      await ensureUserForIdentity(tx, { userId: userIdFromEmail(email), orgId: input.orgId, email });
      account = await findAccountRow(tx, email, true);
      if (!account) throw new Error('the account could not be opened');
    }

    await assertNotElsewhere(tx, account.id, input);
    await assertSamePerson(tx, account, input, email);

    const passwordRemoved = account.hasPassword && account.provenAt === null;
    if (passwordRemoved) {
      await tx
        .update(users)
        .set({ passwordHash: null, credentialVersion: sql`${users.credentialVersion} + 1`, updatedAt: now })
        .where(eq(users.id, account.id));
      await tx
        .update(passkeyCredentials)
        .set({ revokedAt: now })
        .where(and(eq(passkeyCredentials.userId, account.id), isNull(passkeyCredentials.revokedAt)));
    }
    await markEmailVerified(tx, email, now);

    await upsertWalletIdentity(tx, {
      userId: account.id,
      orgId: input.orgId,
      suiAddress: input.suiAddress,
      oauthIss: canonicalIssuer(input.claims.iss),
      oauthSub: input.claims.sub,
      oauthAud: input.claims.aud,
      emailAtLogin: email,
    });

    const [row] = await tx
      .select({ credentialVersion: users.credentialVersion })
      .from(users)
      .where(eq(users.id, account.id))
      .limit(1);
    return { userId: account.id, email, credentialVersion: row.credentialVersion, created, passwordRemoved };
  });
}
