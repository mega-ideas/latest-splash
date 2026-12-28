import { NextResponse } from 'next/server';
import { z } from 'zod';

import { customerRequestOriginAllowed } from '@/lib/auth/customer-request';
import { createCustomerSessionFromIdentity } from '@/lib/auth/customer-session';
import { isKilledEntityEmail } from '@/lib/auth/killed-entities';
import { clientIp } from '@/lib/auth/login-rate-limit';
import { ProviderSignInError, checkProviderSignIn, completeProviderSignIn } from '@/lib/auth/provider-sign-in';
import { PROVIDER_NAME } from '@/lib/auth/sign-in-providers';
import { ensureWorkspaceForEmail } from '@/lib/auth/signup-org';
import {
  ZkLoginVerificationError,
  deriveZkLoginAddress,
  expectedNonce,
  hashSubjectForLog,
  providerSetup,
  verifyZkLoginJwt,
  zkLoginEnabled,
} from '@/lib/auth/zklogin';
import { readJsonBody } from '@/lib/server/http';
import { ensureOwnWorkspaceQuietly } from '@/lib/server/own-workspace';
import { finishSignIn } from '@/lib/server/sign-in-finish';
import { RATE_LIMITS, deleteHit, rateLimited, reserveHit } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sign in with Google or Microsoft (wallet spec §4).
 *
 * The browser brings back a token from the provider; this route independently
 * verifies it and, only then, mints the SAME HMAC session cookie the password
 * path uses. Authority is still resolved per-request by lib/auth/authority.ts:
 * this route changes how identity is *proved*, not how authority is *derived*
 * (Invariant #8). Which account the token opens, and when it is refused, is
 * lib/auth/provider-sign-in.ts.
 *
 * Off unless FEATURE_ZKLOGIN is 'true' and the provider's client id is set.
 * The password path is untouched either way.
 *
 * Google people also get a Sui address, as before. Microsoft people get none:
 * Sui's zkLogin accepts Microsoft on devnet only, so an address made from a
 * Microsoft token could never sign on mainnet. Nothing here needs one. A
 * wallet is approved by a passkey, whoever the person signed in with.
 *
 * The token is never logged, and neither is the provider's user id.
 */
const zkLoginSchema = z.object({
  jwt: z.string().trim().min(1).max(8192),
  provider: z.enum(['google', 'microsoft']),
  /** Ephemeral key material, so the server can recompute the expected nonce.
   *  Required: without it the token is a bearer credential that works for
   *  whoever holds it, so there is no session without it. */
  ephemeralPublicKey: z.string().trim().min(1).max(512),
  maxEpoch: z.number().int().nonnegative(),
  randomness: z.string().trim().min(1).max(256),
  /** Sent by the sign-up page only, where the terms line is under the buttons. */
  accepted: z.boolean().optional(),
  remember: z.boolean().optional(),
});

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** The same switch the password sign-up reads (app/api/auth/signup/route.ts). */
const signupOpen = () => process.env.NODE_ENV !== 'production' || process.env.CUSTOMER_SELF_SIGNUP_ENABLED === 'true';

export async function POST(request: Request) {
  if (!zkLoginEnabled()) {
    return reply(
      { error: 'Sign-in with Google or Microsoft is not switched on here. Use email and password.', code: 'zklogin_disabled' },
      404,
    );
  }
  // Another site must not be able to sign someone in here as somebody else.
  if (!customerRequestOriginAllowed(request)) {
    return reply({ error: 'This request did not come from Splashz.', code: 'bad_origin' }, 403);
  }

  const parsed = zkLoginSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) {
    return reply({ error: 'This sign-in is incomplete. Start again from the sign-in page.', code: 'incomplete' }, 400);
  }
  const { jwt, provider, ephemeralPublicKey, maxEpoch, randomness, remember } = parsed.data;
  const accepted = parsed.data.accepted === true;

  const setup = providerSetup(provider);
  if (!setup.ready) {
    console.error('[zklogin] refused: not set up', { provider, reason: setup.reason });
    return reply(
      { error: `Sign-in with ${PROVIDER_NAME[provider]} is not available right now. Use email and password.`, code: 'not_configured' },
      503,
    );
  }

  try {
    const { getDb } = await import('@/lib/db/client');
    const db = getDb() as never;

    // Counted before any work is done, and taken back when it goes through, as
    // the password path does (lib/auth/login-rate-limit.ts).
    const ip = clientIp(request);
    const attempt = await reserveHit(db, { ...RATE_LIMITS.providerSignInIp, key: ip });
    if (!attempt.allowed) {
      return rateLimited('Too many sign-in attempts from this network. Try again shortly.', attempt.retryAfterSeconds);
    }

    // Recompute the nonce from the ephemeral key the client presented, so the
    // token is bound to the browser that asked for it (IACR mitigation ii).
    const nonce = await expectedNonce({ ephemeralPublicKeyB64: ephemeralPublicKey, maxEpoch, randomness })
      .catch(() => { throw new ZkLoginVerificationError('bad_nonce', 'the nonce material could not be read'); });
    const claims = await verifyZkLoginJwt({ jwt, provider, expectedNonce: nonce });

    // Wallet spec §2.4 — killed entities must not bind in through auth.
    if (isKilledEntityEmail((claims.email ?? '').trim().toLowerCase())) {
      return reply({ error: 'Onboarding is not available for this domain.' }, 403);
    }

    const signIn = { provider, claims, accepted, signupOpen: signupOpen() };
    const { email, opensAccount } = await checkProviderSignIn(db, signIn);

    if (opensAccount) {
      const signup = await reserveHit(db, { ...RATE_LIMITS.signupIp, key: ip });
      if (!signup.allowed) {
        return rateLimited('Too many sign-ups from this network. Try again shortly.', signup.retryAfterSeconds);
      }
    }

    // Their OWN workspace, not a shared one. Signing in grants no role in it,
    // and authority is re-read from its own row, so a new person can authorise
    // nothing until someone deliberately lets them.
    const workspace = await ensureWorkspaceForEmail(email);

    // Google only. providerSetup has already refused Google without a salt.
    const suiAddress = provider === 'google'
      ? await deriveZkLoginAddress(jwt, (process.env.ZKLOGIN_USER_SALT ?? '').trim())
      : null;

    const account = await completeProviderSignIn(db, { ...signIn, orgId: workspace.orgId, suiAddress });
    // In no business yet: their own new one, never the one their email domain names.
    const own = await ensureOwnWorkspaceQuietly(db, email);
    if (own) workspace.orgId = own.orgId;

    // The session's org is the signer's own workspace. The cookie is
    // display-only by contract, but a cookie naming another org would show the
    // wrong workspace name on every screen. The credential version ties it to
    // the account row, so a later reset ends it from the server side.
    const session = createCustomerSessionFromIdentity({
      email,
      suiAddress: suiAddress ?? undefined,
      orgId: workspace.orgId,
      credentialVersion: account.credentialVersion,
      fallbackOrganization: process.env.CUSTOMER_ORGANIZATION,
    });
    const signedIn = await finishSignIn(request, db, { userId: account.userId, session, remember });
    await deleteHit(db, attempt.hitId);

    console.info('next' in signedIn ? '[zklogin] waits for a code' : '[zklogin] session minted', {
      provider,
      subject: hashSubjectForLog(claims.iss, claims.sub, claims.aud),
      created: account.created,
      passwordRemoved: account.passwordRemoved,
    });

    return reply({ ...signedIn, created: account.created, passwordRemoved: account.passwordRemoved });
  } catch (error) {
    if (error instanceof ProviderSignInError) {
      console.warn('[zklogin] refused', { provider, code: error.code });
      return reply({ error: error.message, code: error.code }, error.status);
    }
    if (error instanceof ZkLoginVerificationError) {
      // Log the precise reason; tell the client only that it failed.
      console.warn('[zklogin] verification rejected', { provider, code: error.code, message: error.message });
      if (error.code === 'jwks_unavailable') {
        return reply({ error: `${PROVIDER_NAME[provider]} could not be reached to check this sign-in. Try again in a minute.`, code: error.code }, 503);
      }
      return reply({ error: 'Sign-in could not be verified. Start again from the sign-in page.', code: error.code }, 401);
    }
    // Includes a stored address that no longer matches (the salt changed):
    // no session, and nothing is written. A database error carries the values
    // it was given, the provider's user id among them, so only its cause is
    // logged.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    console.error('[zklogin] sign-in could not be recorded', {
      provider,
      reason: cause instanceof Error ? cause.message : 'unknown',
    });
    return reply(
      { error: 'Your sign-in could not be recorded. Try again, or use email and password. If it keeps happening, contact support.', code: 'not_recorded' },
      503,
    );
  }
}
