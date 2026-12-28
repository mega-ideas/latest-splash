import { NextResponse } from 'next/server';
import { z } from 'zod';

import { resolveAuthorityForSession, UnauthorizedError } from '@/lib/auth/authority';
import type { CustomerSession } from '@/lib/auth/customer-session';
import { requireCustomerRequest, setCustomerSessionCookie } from '@/lib/server/customer-auth';
import { stopCodeReset } from '@/lib/server/code-resets';
import { readJsonBody } from '@/lib/server/http';
import { RATE_LIMITS, enforceRateLimit } from '@/lib/server/rate-limit';
import { codesCard, confirmCodeApp, newRecoveryCodes, removeDevice, showCode, startCodeApp, turnCodesOff, type Me, type SecondThing } from '@/lib/server/sign-in-codes';
import { codeDeps, deviceOf, keepDevice, tellPerson } from '@/lib/server/sign-in-finish';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const second = { code: z.string().min(6).max(40).optional(), passkey: z.object({ id: z.string().max(80), signature: z.string().max(20_000) }).nullable().optional() };
const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), ...second }).strict(),
  z.object({ action: z.literal('confirm'), code: z.string().min(6).max(12) }).strict(),
  z.object({ action: z.literal('show_code') }).strict(),
  z.object({ action: z.literal('remove'), id: z.string().max(80) }).strict(),
  z.object({ action: z.literal('stop_reset') }).strict(),
  z.object({ action: z.literal('new_recovery'), ...second }).strict(),
  z.object({ action: z.literal('off'), ...second }).strict(),
]);

async function person(request: Request): Promise<{ response: Response } | { response: null; db: DrizzleDb; me: Me; session: CustomerSession }> {
  const auth = await requireCustomerRequest(request);
  if (auth.response) return { response: auth.response };
  if (!process.env.DATABASE_URL) return { response: NextResponse.json({ error: 'Your devices need the database.' }, { status: 503, headers: NO_STORE }) };
  try {
    const { userId } = await resolveAuthorityForSession(auth.session);
    const { getDb } = await import('@/lib/db/client');
    return { response: null, db: getDb() as never, session: auth.session, me: { userId, email: auth.session.email, deviceId: auth.session.deviceId ?? null, signedInAt: new Date(auth.session.issuedAt) } };
  } catch (error) {
    if (error instanceof UnauthorizedError) return { response: NextResponse.json({ error: 'No workspace membership yet.' }, { status: 403, headers: NO_STORE }) };
    throw error;
  }
}

/** The signed-in person's own devices and codes (lib/server/sign-in-codes.ts). Nobody else's can be read or changed here. */
export async function GET(request: Request) {
  const who = await person(request);
  if (who.response) return who.response;
  return NextResponse.json(await codesCard(codeDeps(who.db), who.me), { headers: NO_STORE });
}

export async function POST(request: Request) {
  const who = await person(request);
  if (who.response) return who.response;
  const { db, me, session } = who;
  const limited = await enforceRateLimit({ rule: RATE_LIMITS.signInDevicesUser, key: me.userId });
  if (limited) return limited;
  const parsed = body.safeParse(await readJsonBody(request));
  if (!parsed.success) return NextResponse.json({ error: 'That request could not be read.', code: 'bad_request' }, { status: 400, headers: NO_STORE });
  const input = parsed.data;
  const deps = codeDeps(db);
  const given = (b: { code?: string; passkey?: { id: string; signature: string } | null }): SecondThing | null => (b.code !== undefined ? { code: b.code } : b.passkey !== undefined ? { passkey: b.passkey } : null);
  const refused = (r: { status: number }) => {
    const { status, ...rest } = r;
    return NextResponse.json(rest, { status, headers: NO_STORE });
  };
  const ok = (value: Record<string, unknown> = {}) => NextResponse.json({ ok: true, ...value }, { headers: NO_STORE });

  if (input.action === 'start') {
    const out = await startCodeApp(deps, me, given(input));
    return out.ok ? ok({ secret: out.secret, uri: out.uri }) : refused(out);
  }
  if (input.action === 'confirm') {
    const out = await confirmCodeApp(deps, me, { code: input.code, device: deviceOf(request) });
    if (!out.ok) return refused(out);
    if (out.device) {
      // This session is from before codes, so it would end with the others. It goes on as the first trusted device.
      await setCustomerSessionCookie({ ...session, deviceId: out.device.id }, { remember: Date.parse(session.expiresAt) - Date.parse(session.issuedAt) > 24 * 3_600_000 });
      await keepDevice(out.device.token);
    }
    await tellPerson(me.email, out.notice);
    return ok({ recoveryCodes: out.recoveryCodes });
  }
  if (input.action === 'show_code') {
    const out = await showCode(deps, me);
    return out.ok ? ok({ code: out.code, until: out.until }) : refused(out);
  }
  if (input.action === 'remove') {
    const out = await removeDevice(deps, me, input.id);
    if (!out.ok) return refused(out);
    await tellPerson(me.email, out.notice);
    return ok();
  }
  if (input.action === 'stop_reset') {
    if (await stopCodeReset(db, me.userId, deps.now)) await tellPerson(me.email, { subject: 'The request for new sign-in codes was stopped', text: 'You stopped it on the Security page, so your codes are as they were.\n\nIf you did not make that request, somebody can sign in as you. Set a new password now.' });
    return ok();
  }
  const thing = given(input);
  if (!thing) return refused({ ...{ code: 'code_needed', error: 'Give a code from your code app, or a recovery code, first.' }, status: 400 });
  if (input.action === 'new_recovery') {
    const out = await newRecoveryCodes(deps, me, thing);
    return out.ok ? ok({ recoveryCodes: out.recoveryCodes }) : refused(out);
  }
  const out = await turnCodesOff(deps, me, thing);
  if (!out.ok) return refused(out);
  await tellPerson(me.email, out.notice);
  return ok();
}
