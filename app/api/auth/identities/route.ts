import { NextResponse } from 'next/server';
import { z } from 'zod';

import { customerRequestOriginAllowed } from '@/lib/auth/customer-request';
import { resolveEmailTransport } from '@/lib/auth/email-transport';
import { isKilledEntityEmail } from '@/lib/auth/killed-entities';
import { connectSignIn, disconnectSignIn, freshEnough, signInChangedMessage, waysIn } from '@/lib/auth/linked-sign-in';
import { ProviderSignInError } from '@/lib/auth/provider-sign-in';
import { PROVIDER_NAME, type SignInProvider } from '@/lib/auth/sign-in-providers';
import { ZkLoginVerificationError, deriveZkLoginAddress, expectedNonce, providerSetup, verifyZkLoginJwt, zkLoginEnabled } from '@/lib/auth/zklogin';
import { requireCustomerSession } from '@/lib/server/customer-auth';
import { readJsonBody } from '@/lib/server/http';
import { RATE_LIMITS, enforceRateLimit } from '@/lib/server/rate-limit';
import { NO_STORE, teamRoute } from '@/lib/server/team-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The ways this person signs in (lib/auth/linked-sign-in.ts holds the rules).
 *
 * GET    what they have now.
 * POST   connect a Google or Microsoft account: the open session and a fresh token from the provider, both.
 * DELETE take off one that was connected here.
 *
 * The person is the session's, never the request's. Every change is told to the account's own email address.
 */
const connectSchema = z.object({
  jwt: z.string().trim().min(1).max(8192),
  provider: z.enum(['google', 'microsoft']),
  ephemeralPublicKey: z.string().trim().min(1).max(512),
  maxEpoch: z.number().int().nonnegative(),
  randomness: z.string().trim().min(1).max(256),
});
const removeSchema = z.object({ provider: z.enum(['google', 'microsoft']) });

const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
const TOO_MANY = 'Too many changes to your sign-in. Try again shortly.';
const SIGN_IN_AGAIN = 'Sign out and sign in again first. For your safety, this only works just after you sign in.';

async function tell(to: string, provider: SignInProvider, change: 'connected' | 'removed') {
  try {
    await resolveEmailTransport().sendMessage({ to, ...signInChangedMessage({ provider, change, appUrl: process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000' }) });
  } catch (error) {
    // The change stands. No address is logged.
    console.warn('[sign-in] the notice could not be sent', { change, reason: error instanceof Error ? error.name : 'unknown' });
  }
}

export async function GET(request: Request) {
  const gate = await teamRoute(request);
  if (gate.response) return gate.response;
  return reply(await waysIn(gate.route.db as never, gate.route.authority.userId));
}

export async function POST(request: Request) {
  if (!zkLoginEnabled()) return reply({ error: 'Sign-in with Google or Microsoft is not switched on here.', code: 'zklogin_disabled' }, 404);
  if (!customerRequestOriginAllowed(request)) return reply({ error: 'This request did not come from Splashz.', code: 'bad_origin' }, 403);
  const gate = await teamRoute(request);
  if (gate.response) return gate.response;
  const auth = await requireCustomerSession();
  if (auth.response) return auth.response;
  if (!freshEnough(auth.session.issuedAt)) return reply({ error: SIGN_IN_AGAIN, code: 'sign_in_again' }, 403);

  const parsed = connectSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) return reply({ error: 'This did not finish. Start again from Security.', code: 'incomplete' }, 400);
  const { jwt, provider, ephemeralPublicKey, maxEpoch, randomness } = parsed.data;
  const name = PROVIDER_NAME[provider];
  if (!providerSetup(provider).ready) return reply({ error: `${name} is not available right now.`, code: 'not_configured' }, 503);

  const { db, orgId, authority } = gate.route;
  const limited = await enforceRateLimit({ rule: RATE_LIMITS.signInChangeUser, key: authority.userId, message: TOO_MANY });
  if (limited) return limited;

  try {
    const nonce = await expectedNonce({ ephemeralPublicKeyB64: ephemeralPublicKey, maxEpoch, randomness }).catch(() => {
      throw new ZkLoginVerificationError('bad_nonce', 'the nonce material could not be read');
    });
    const claims = await verifyZkLoginJwt({ jwt, provider, expectedNonce: nonce });
    // Sign-in refuses these addresses, so one is not connected either.
    if (isKilledEntityEmail((claims.email ?? '').trim().toLowerCase())) return reply({ error: 'That email address cannot be used here.', code: 'not_available' }, 403);
    const suiAddress = provider === 'google' ? await deriveZkLoginAddress(jwt, (process.env.ZKLOGIN_USER_SALT ?? '').trim()) : null;
    const { email } = await connectSignIn(db as never, { userId: authority.userId, orgId, provider, claims, suiAddress });
    await tell(auth.session.email, provider, 'connected');
    return reply({ connected: true, provider, email }, 201);
  } catch (error) {
    if (error instanceof ProviderSignInError) return reply({ error: error.message, code: error.code }, error.status);
    if (error instanceof ZkLoginVerificationError) {
      console.warn('[sign-in] connect: verification rejected', { provider, code: error.code });
      return reply({ error: `${name} could not be checked. Start again from Security.`, code: error.code }, error.code === 'jwks_unavailable' ? 503 : 401);
    }
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    console.error('[sign-in] connect could not be recorded', { provider, reason: cause instanceof Error ? cause.message : 'unknown' });
    return reply({ error: `Your ${name} account was not connected. Try again.`, code: 'not_recorded' }, 503);
  }
}

export async function DELETE(request: Request) {
  if (!customerRequestOriginAllowed(request)) return reply({ error: 'This request did not come from Splashz.', code: 'bad_origin' }, 403);
  const gate = await teamRoute(request);
  if (gate.response) return gate.response;
  const auth = await requireCustomerSession();
  if (auth.response) return auth.response;
  if (!freshEnough(auth.session.issuedAt)) return reply({ error: SIGN_IN_AGAIN, code: 'sign_in_again' }, 403);
  const parsed = removeSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) return reply({ error: 'Say which account to remove.' }, 400);
  const limited = await enforceRateLimit({ rule: RATE_LIMITS.signInChangeUser, key: gate.route.authority.userId, message: TOO_MANY });
  if (limited) return limited;
  const result = await disconnectSignIn(gate.route.db as never, { userId: gate.route.authority.userId, provider: parsed.data.provider });
  if (!result.ok) return reply({ error: result.error }, result.status);
  await tell(auth.session.email, parsed.data.provider, 'removed');
  return reply({ removed: true });
}
