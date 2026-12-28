/** The one place a sign-in ends: with a session, with a question for a code, or, for an owner without codes, with setting them up (lib/server/sign-in-codes.ts). */
import 'server-only';

import { cookies } from 'next/headers';

import { CODE_RESET_OPEN_MS, CODE_RESET_WAIT_MS } from '@/lib/auth/code-reset-words';
import { deviceName } from '@/lib/auth/device-name';
import type { CustomerSession } from '@/lib/auth/customer-session';
import { resolveEmailTransport } from '@/lib/auth/email-transport';
import { relyingPartyId } from '@/lib/auth/passkey';
import type { HelpWire, ResetNews } from '@/lib/server/code-resets';
import { sessionForAccount, setCustomerSessionCookie } from '@/lib/server/customer-auth';
import { TRUST_MS, WAITING_MS, answerSignIn, askAtSignIn, beginSignIn, confirmAtSignIn, startAtSignIn, type CodeDeps, type Notice, type SecondThing, type SignedIn, type WaysToAnswer } from '@/lib/server/sign-in-codes';
import { tellOwners } from '@/lib/server/owners-notifier';
import type { PasskeyRefusal } from '@/lib/server/passkey-confirm';
import { tellStaff } from '@/lib/server/staff-notifier';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

const DEVICE_COOKIE = 'splash_device';
const WAITING_COOKIE = 'splash_sign_in';
const WAITING_PATH = '/api/auth/code';
/** A browser that asked for new codes: only it can set them. Kept past the wait, the seven days, and a week for staff to call. */
const HELP_COOKIE = 'splash_codes_help';
const HELP_PATH = '/api/auth';
const HELP_SECONDS = (CODE_RESET_WAIT_MS + CODE_RESET_OPEN_MS) / 1000 + 7 * 24 * 3600;
const secure = process.env.NODE_ENV === 'production';

export const codeDeps = (db: DrizzleDb): CodeDeps => ({ db, now: new Date(), rpId: relyingPartyId() });
export const deviceOf = (request: Request) => deviceName(request.headers.get('user-agent'));

export async function keepDevice(token: string): Promise<void> {
  (await cookies()).set(DEVICE_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: TRUST_MS / 1000 });
}

/** An e-mail that cannot be sent undoes nothing: the Security page says the same. */
export async function tellPerson(email: string, notice: Notice): Promise<void> {
  const link = `${(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')}/dashboard/settings/security#devices`;
  try {
    await resolveEmailTransport(process.env).sendMessage({ to: email, subject: notice.subject, text: `${notice.text}\n\n${link}`, link });
  } catch (error) {
    console.warn('[sign-in] the notice could not be sent', error instanceof Error ? error.name : 'unknown');
  }
}

/** A request for new sign-in codes is told to the person, and to the other owners of their business. */
export async function tellAboutReset(db: DrizzleDb, news: ResetNews): Promise<void> {
  await tellPerson(news.person.email, news.toPerson);
  if (!news.orgId || !news.toOwners) return;
  await tellOwners(db, news.orgId, { ...news.toOwners, path: '/dashboard/settings/security', emailLead: 'Open Security:', whatsappTail: 'Open Splashz, Settings, Security.', notTo: news.person.userId });
}

/** The password, or Google, was right. `session` is what the person gets when that is enough. */
export async function finishSignIn(
  request: Request,
  db: DrizzleDb,
  input: { userId: string; session: CustomerSession; remember?: boolean },
): Promise<{ session: CustomerSession } | { next: 'code'; ways: WaysToAnswer } | { next: 'set_codes'; again: boolean }> {
  const jar = await cookies();
  const { session } = input;
  const begun = await beginSignIn(codeDeps(db), {
    userId: input.userId,
    credentialVersion: session.credentialVersion as number,
    remember: input.remember === true,
    suiAddress: session.suiAddress,
    orgId: session.orgId,
    deviceToken: jar.get(DEVICE_COOKIE)?.value ?? null,
    helpToken: jar.get(HELP_COOKIE)?.value ?? null,
    device: deviceOf(request),
  });
  if (begun.open) return { session: await setCustomerSessionCookie({ ...session, ...(begun.deviceId ? { deviceId: begun.deviceId } : {}) }, { remember: input.remember }) };
  jar.set(WAITING_COOKIE, begun.token, { httpOnly: true, sameSite: 'strict', secure, path: WAITING_PATH, maxAge: WAITING_MS / 1000 });
  return 'setUp' in begun ? { next: 'set_codes', again: begun.again } : { next: 'code', ways: begun.ways };
}

const waitingToken = async () => (await cookies()).get(WAITING_COOKIE)?.value ?? null;

/** Nothing left to answer with: ask Splashz for new codes. The number is for this browser's screen, and staff ask for it on the call. */
export async function askForCodesAtSignIn(db: DrizzleDb, note: string): Promise<{ help: HelpWire } | PasskeyRefusal> {
  const jar = await cookies();
  const out = await askAtSignIn(codeDeps(db), { token: await waitingToken(), helpToken: jar.get(HELP_COOKIE)?.value ?? null, note });
  if (!out.ok) return out;
  jar.set(HELP_COOKIE, out.token, { httpOnly: true, sameSite: 'strict', secure, path: HELP_PATH, maxAge: HELP_SECONDS });
  if (out.news) {
    await Promise.all([tellAboutReset(db, out.news), tellStaff({ subject: 'Somebody asked for new sign-in codes', text: `${out.news.person.email} lost every way to give a code at sign-in. Call them on the number we already have, then decide in the console, Lost codes.`, path: '/admin/lost-codes' })]);
  }
  return { help: out.help };
}

/** The second thing was right: the session, the device, and an e-mail about it. */
async function openSession(out: SignedIn, trust: boolean): Promise<CustomerSession> {
  const session = await setCustomerSessionCookie(
    { ...sessionForAccount({ email: out.email, credentialVersion: out.credentialVersion }), deviceId: out.device.id, ...(out.suiAddress ? { suiAddress: out.suiAddress } : {}), ...(out.orgId ? { orgId: out.orgId } : {}) },
    { remember: out.remember },
  );
  if (trust) await keepDevice(out.device.token);
  (await cookies()).set(HELP_COOKIE, '', { httpOnly: true, sameSite: 'strict', secure, path: HELP_PATH, maxAge: 0 });
  (await cookies()).set(WAITING_COOKIE, '', { httpOnly: true, sameSite: 'strict', secure, path: WAITING_PATH, maxAge: 0 });
  await tellPerson(out.email, out.notice);
  return session;
}

/** An owner sets up codes on the way in. The secret goes to this browser only, and only while they have no codes. */
export async function startCodesAtSignIn(db: DrizzleDb) {
  return startAtSignIn(codeDeps(db), await waitingToken());
}

export async function confirmCodesAtSignIn(db: DrizzleDb, code: string): Promise<{ session: CustomerSession; recoveryCodes: string[] } | PasskeyRefusal> {
  const out = await confirmAtSignIn(codeDeps(db), { token: await waitingToken(), code });
  if (!out.ok) return out;
  return { session: await openSession(out, true), recoveryCodes: out.recoveryCodes };
}

/** The second thing, for the sign-in this browser is in the middle of. */
export async function finishWithSecondThing(db: DrizzleDb, input: { second: SecondThing; trust: boolean }): Promise<{ session: CustomerSession } | PasskeyRefusal> {
  const out = await answerSignIn(codeDeps(db), { token: await waitingToken(), ...input });
  return out.ok ? { session: await openSession(out, input.trust) } : out;
}
