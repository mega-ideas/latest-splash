import { NextResponse } from 'next/server';
import { z } from 'zod';

import { clientIp } from '@/lib/auth/login-rate-limit';
import { customerRequestOriginAllowed } from '@/lib/auth/customer-request';
import { readJsonBody } from '@/lib/server/http';
import { RATE_LIMITS, enforceRateLimit } from '@/lib/server/rate-limit';
import { askForCodesAtSignIn, confirmCodesAtSignIn, finishWithSecondThing, startCodesAtSignIn } from '@/lib/server/sign-in-finish';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const passkey = z.object({ id: z.string().max(80), signature: z.string().max(20_000) }).nullable();
const body = z.union([
  z.object({ setUp: z.literal('start') }).strict(),
  z.object({ setUp: z.literal('confirm'), code: z.string().min(6).max(12) }).strict(),
  z.object({ help: z.string().max(1000) }).strict(),
  z.object({ code: z.string().min(6).max(40), trust: z.boolean() }).strict(),
  z.object({ passkey, trust: z.boolean() }).strict(),
]);

/**
 * The second thing at sign-in: a code, or the person's passkey (`passkey: null` answers 428 with the text to sign). The
 * sign-in it belongs to is in an httpOnly cookie, so nothing here says whose account it is. `setUp` is for an owner who has
 * no codes yet: `start` answers with the secret for their code app, `confirm` turns codes on and opens the session. `help`
 * is for somebody with no way left to answer: it asks Splashz for new codes, and opens nothing (lib/server/code-resets.ts).
 */
export async function POST(request: Request) {
  if (!customerRequestOriginAllowed(request)) return NextResponse.json({ error: 'This request did not come from Splashz.', code: 'bad_origin' }, { status: 403, headers: NO_STORE });
  const limited = await enforceRateLimit({ rule: RATE_LIMITS.signInCodeIp, key: clientIp(request) });
  if (limited) return limited;
  const parsed = body.safeParse(await readJsonBody(request));
  if (!parsed.success) return NextResponse.json({ error: 'Type the 6 digits, or a recovery code.', code: 'wrong_code' }, { status: 400, headers: NO_STORE });
  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as never;
  const input = parsed.data;
  if ('setUp' in input && input.setUp === 'start') {
    const app = await startCodesAtSignIn(db);
    if (app.ok) return NextResponse.json({ secret: app.secret, uri: app.uri }, { headers: NO_STORE });
    return refused(app);
  }
  if ('help' in input) {
    const asked = await askForCodesAtSignIn(db, input.help);
    return 'help' in asked ? NextResponse.json(asked, { headers: NO_STORE }) : refused(asked);
  }
  const out = 'setUp' in input ? await confirmCodesAtSignIn(db, input.code) : await finishWithSecondThing(db, { trust: input.trust, second: 'code' in input ? { code: input.code } : { passkey: input.passkey } });
  return 'session' in out ? NextResponse.json(out, { headers: NO_STORE }) : refused(out);
}

function refused(out: { status: number }) {
  const { status, ...rest } = out;
  return NextResponse.json(rest, { status, headers: NO_STORE });
}
