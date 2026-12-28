import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';

import { BRAND } from '@/content/brand';
import { resolveEmailTransport } from '@/lib/auth/email-transport';
import { askEmail, parseAsk } from '@/lib/landing/ask';
import { readJsonBody } from '@/lib/server/http';
import { RATE_LIMITS, clientIp, enforceRateLimit } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HOUR = 3_600_000;

/**
 * A builder, a partner or a question from the landing, sent straight to the
 * team's inbox (Sky, 25 Dec 2026).
 *
 * Public, so it is checked (lib/landing/ask.ts), limited by network, and only
 * ever writes to our own address: the visitor gets no email, so nobody can use
 * it to send mail to someone else. Nothing is stored. A reply goes to the
 * visitor. When the email cannot be sent the answer says so, and the form
 * keeps what they wrote.
 */
export async function POST(request: Request) {
  const limited = await enforceRateLimit({ rule: RATE_LIMITS.askIp, key: clientIp(request), message: 'Too many messages from this network. Try again in an hour.' });
  if (limited) return limited;

  const parsed = parseAsk(await readJsonBody(request));
  if (!parsed.ok) return NextResponse.json({ error: 'Some details are missing.', errors: parsed.errors }, { status: 400 });

  if (!parsed.spam) {
    const mail = askEmail(parsed.kind, parsed.fields);
    try {
      await resolveEmailTransport().sendMessage({
        to: BRAND.supportEmail,
        replyTo: parsed.fields.email,
        subject: mail.subject,
        text: mail.text,
        // The same message pressed twice within the hour is one email.
        idempotencyKey: `ask-${createHash('sha256').update(`${mail.subject}\n${mail.text}\n${Math.floor(Date.now() / HOUR)}`).digest('hex').slice(0, 40)}`,
      });
    } catch (error) {
      // The kind of failure only: what the visitor wrote stays out of the log.
      console.error('[ask] the email was not sent:', error instanceof Error ? error.message : 'unknown error');
      return NextResponse.json({ error: 'It did not go through.' }, { status: 502 });
    }
  }
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
