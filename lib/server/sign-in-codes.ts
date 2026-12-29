/**
 * A 6-digit code when somebody signs in on a new device, and the devices they
 * trust (Sky, 28 Dec 2026: "like Apple").
 *
 * Owners always have it (Sky, 28 Dec 2026): one without codes gets no session until
 * they are set up, as a step of the sign-in. For everybody else it is their own choice.
 * While it is on, a right password, or Google, opens nothing on a device they do not
 * trust. It takes one more thing, any of:
 *
 *   the code app   a code from their phone (Passwords on an iPhone, Google or
 *                  Microsoft Authenticator)
 *   a device       a code a device they trust shows, good for five minutes
 *   the passkey    their own passkey, which their Google or Apple account
 *                  brings to a new device. Not one they told us is lost
 *   a recovery code  one of eight they wrote down, each good once
 *
 * With none of them left, they ask Splashz for new codes, and the old ones work until those are set (code-resets.ts).
 *
 * What it protects: the sign-in. A payment is signed with a passkey whatever
 * this says, and a code never approves one.
 *
 * Every session names its device while codes are on (`sessionStillGood`), so
 * removing a device signs it out at its next request, and turning codes on signs
 * out every session from before.
 */
import { createHash, createHmac, hkdfSync, randomBytes, randomInt, randomUUID } from 'node:crypto';

import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';

import { findCredential } from '../auth/passkey.ts';
import type { OwnPasskey } from '../auth/passkey-id.ts';
import { decodeBase32, matchTotpStep } from '../auth/totp.ts';
import { memberships, signInCodes, signInDevices, signInRecoveryCodes, signInWaiting, users, type DeviceKind } from '../db/schema.ts';
import { askForNewCodes, closeUsedReset, openResetOf, resetIsOpen, resetOfBrowser, stopCodeReset, type HelpWire, type ResetNews } from './code-resets.ts';
import { keyReportedLost } from './key-reported-lost.ts';
import { proveKey } from './key-proof.ts';
import { kybDocumentKey, open, seal } from './kyb-crypto.ts';
import type { PasskeyAnswer, PasskeyRefusal } from './passkey-confirm.ts';
import { RATE_LIMITS, deleteHit, reserveHit } from './rate-limit.ts';
import { stepUpKey } from './step-up.ts';
import { inTransaction } from './team-admin.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The time to find a phone and read a code. */
export const WAITING_MS = 10 * MINUTE;
export const WAITING_TRIES = 5;
export const SHOWN_CODE_MS = 5 * MINUTE;
/** A trusted device nobody used for this long is asked for a code again. */
export const TRUST_MS = 90 * DAY;
export const PENDING_MS = 15 * MINUTE;
/** Turning codes on needs a sign-in this recent: a session somebody else holds must not lock the person out. */
export const FRESH_MS = 15 * MINUTE;
export const RECOVERY_CODES = 8;

const refuse = (status: number, code: string, error: string): PasskeyRefusal => ({ ok: false, status, code, error });
const NO_CODES = () => refuse(409, 'codes_off', 'Codes are not on for your account.');
const NOT_AVAILABLE = () => refuse(503, 'not_available', 'Codes are not available on this site yet.');
const WRONG = () => refuse(400, 'wrong_code', 'That code is not right. Check it, then try again.');

export type Device = { name: string; kind: DeviceKind };
/** What somebody gives as the second thing: a code of any kind, or an answer from their passkey (null asks for the text to sign). */
export type SecondThing = { code: string } | { passkey: PasskeyAnswer };
export type Notice = { subject: string; text: string };
export type CodeDeps = { db: DrizzleDb; now: Date; rpId: string };

// ─── Secrets ────────────────────────────────────────────────────────────────

/** Its own key, made from the one that protects company documents: one less secret to lose. */
const sealKey = () => Buffer.from(hkdfSync('sha256', kybDocumentKey(), Buffer.alloc(0), 'splash sign-in codes v1', 32));
const label = (userId: string) => `sign-in-code:${userId}`;
const sealSecret = (userId: string, secret: string) => seal(Buffer.from(secret, 'utf8'), label(userId), sealKey()).toString('base64');
const openSecret = (userId: string, sealed: string) => decodeBase32(open(Buffer.from(sealed, 'base64'), label(userId), sealKey()).toString('utf8')) as Buffer;

/** Whether this site can keep a code app's secret at all. */
export function codesAvailable(): boolean {
  try {
    sealKey();
    return true;
  } catch {
    return false;
  }
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const letters = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(32)]).join('');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** 80 random bits, so a plain hash is enough. */
const recoveryHash = (userId: string, code: string) => sha(`${userId}:${code}`);
/** Six digits are few: only this server can make the hash. */
const shownHash = (userId: string, code: string) => createHmac('sha256', stepUpKey()).update(`shown-code:${userId}:${code}`).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

// ─── Devices and sessions ───────────────────────────────────────────────────

export async function codesOn(db: DrizzleDb, userId: string): Promise<boolean> {
  const [row] = await db.select({ onAt: signInCodes.onAt }).from(signInCodes).where(eq(signInCodes.userId, userId)).limit(1);
  return Boolean(row?.onAt);
}

/**
 * Whether this person may not be without codes: an owner, on a site that can keep a code app's secret. The launch settings
 * refuse to start without that key (KYB_DOCUMENT_KEY, lib/env.ts), so on the real site this is every owner.
 */
export async function mustHaveCodes(db: DrizzleDb, userId: string): Promise<boolean> {
  if (!codesAvailable()) return false;
  const [row] = await db.select({ role: memberships.role }).from(memberships).where(eq(memberships.userId, userId)).limit(1);
  return row?.role === 'admin';
}

async function trustedDevice(db: DrizzleDb, userId: string, token: string | null, now: Date): Promise<string | null> {
  if (!token) return null;
  const [row] = await db
    .update(signInDevices)
    .set({ lastSeenAt: now })
    .where(and(eq(signInDevices.userId, userId), eq(signInDevices.tokenHash, sha(token)), eq(signInDevices.trusted, true), isNull(signInDevices.revokedAt), gt(signInDevices.lastSeenAt, new Date(now.getTime() - TRUST_MS))))
    .returning({ id: signInDevices.id });
  return row?.id ?? null;
}

async function addDevice(db: DrizzleDb, input: { userId: string; device: Device; trusted: boolean; now: Date }): Promise<{ id: string; token: string }> {
  const id = `dev_${randomUUID()}`;
  const token = newToken();
  await db.insert(signInDevices).values({ id, userId: input.userId, tokenHash: sha(token), name: input.device.name, kind: input.device.kind, trusted: input.trusted, lastSeenAt: input.now, createdAt: input.now });
  return { id, token };
}

/** The device list says when each was last used, to the hour. */
export async function seenOnDevice(db: DrizzleDb, deviceId: string, now: Date): Promise<void> {
  await db.update(signInDevices).set({ lastSeenAt: now }).where(and(eq(signInDevices.id, deviceId), lt(signInDevices.lastSeenAt, new Date(now.getTime() - 60 * MINUTE))));
}

// ─── Signing in ─────────────────────────────────────────────────────────────

export type WaysToAnswer = { devices: number; passkey: OwnPasskey | null; /** What this browser asked Splashz for, when it had no way to answer. */ help: HelpWire | null };

async function waysToAnswer(deps: CodeDeps, userId: string, help: HelpWire | null): Promise<WaysToAnswer> {
  const devices = await deps.db.select({ id: signInDevices.id }).from(signInDevices).where(and(eq(signInDevices.userId, userId), eq(signInDevices.trusted, true), isNull(signInDevices.revokedAt)));
  return { devices: devices.length, passkey: await usablePasskey(deps, userId), help };
}

async function usablePasskey(deps: CodeDeps, userId: string): Promise<OwnPasskey | null> {
  const mine = await findCredential(deps.db, { userId, rpId: deps.rpId });
  if (!mine || (await keyReportedLost(deps.db, userId))) return null;
  return { publicKey: mine.publicKey, rpId: mine.rpId, browserId: mine.browserId };
}

/** The password, or Google, was right. Is that enough on this device? */
export async function beginSignIn(
  deps: CodeDeps,
  input: { userId: string; credentialVersion: number; remember: boolean; suiAddress?: string | null; orgId?: string | null; deviceToken: string | null; /** What a browser that asked for new codes holds. */ helpToken?: string | null; device: Device },
): Promise<{ open: true; deviceId: string | null } | { open: false; token: string; ways: WaysToAnswer } | { open: false; token: string; setUp: true; /** They have codes, and set new ones in their place. */ again: boolean }> {
  const { db, now } = deps;
  const on = await codesOn(db, input.userId);
  if (!on && !(await mustHaveCodes(db, input.userId))) return { open: true, deviceId: null };
  const known = on ? await trustedDevice(db, input.userId, input.deviceToken, now) : null;
  if (known) {
    // A device they trust: nothing is lost, whoever asked for new codes.
    await stopCodeReset(db, input.userId, now);
    return { open: true, deviceId: known };
  }
  const reset = on ? await resetOfBrowser(db, { userId: input.userId, credentialVersion: input.credentialVersion, token: input.helpToken ?? null, now }) : null;
  const token = newToken();
  await db.delete(signInWaiting).where(and(eq(signInWaiting.userId, input.userId), lt(signInWaiting.expiresAt, new Date(now.getTime() - DAY))));
  await db.insert(signInWaiting).values({
    id: `sic_${randomUUID()}`,
    userId: input.userId,
    tokenHash: sha(token),
    credentialVersion: input.credentialVersion,
    remember: input.remember,
    deviceName: input.device.name,
    deviceKind: input.device.kind,
    suiAddress: input.suiAddress ?? null,
    orgId: input.orgId ?? null,
    resetId: reset?.open ? reset.id : null,
    expiresAt: new Date(now.getTime() + WAITING_MS),
    createdAt: now,
  });
  if (!on || reset?.open) return { open: false, token, setUp: true, again: on };
  return { open: false, token, ways: await waysToAnswer(deps, input.userId, reset?.open === false ? reset.help : null) };
}

type Waiting = typeof signInWaiting.$inferSelect;

/** The sign-in this browser is in the middle of. None once it is used, too old, or the password was changed meanwhile. */
async function readWaiting(db: DrizzleDb, token: string | null, now: Date): Promise<(Waiting & { email: string }) | null> {
  if (!token) return null;
  const [row] = await db
    .select({ w: signInWaiting, email: users.email, version: users.credentialVersion })
    .from(signInWaiting)
    .innerJoin(users, eq(users.id, signInWaiting.userId))
    .where(and(eq(signInWaiting.tokenHash, sha(token)), isNull(signInWaiting.closedAt), gt(signInWaiting.expiresAt, now)))
    .limit(1);
  return row && row.version === row.w.credentialVersion ? { ...row.w, email: row.email } : null;
}

const OVER = () => refuse(410, 'start_again', 'This sign-in took too long. Start again.');

/** What a finished sign-in needs to become a session. */
export type SignedIn = { ok: true; userId: string; email: string; credentialVersion: number; remember: boolean; suiAddress: string | null; orgId: string | null; device: { id: string; token: string }; notice: Notice };
const signedIn = (w: Waiting & { email: string }, device: SignedIn['device'], notice: Notice): SignedIn => ({ ok: true, userId: w.userId, email: w.email, credentialVersion: w.credentialVersion, remember: w.remember, suiAddress: w.suiAddress, orgId: w.orgId, device, notice });

/** Counted before it is looked at, so tries sent together cannot all read the same count. */
async function countTry(db: DrizzleDb, id: string): Promise<boolean> {
  const counted = await db.update(signInWaiting).set({ tries: sql`${signInWaiting.tries} + 1` }).where(and(eq(signInWaiting.id, id), isNull(signInWaiting.closedAt), lt(signInWaiting.tries, WAITING_TRIES))).returning({ id: signInWaiting.id });
  return counted.length === 1;
}

/** Codes are set up at sign-in by a person who has none, and in place of the old ones only under a request that staff said yes to. */
async function maySetUp(db: DrizzleDb, w: Waiting, now: Date): Promise<boolean> {
  return w.resetId ? resetIsOpen(db, { id: w.resetId, userId: w.userId, credentialVersion: w.credentialVersion, now }) : !(await codesOn(db, w.userId));
}

/** An owner's first sign-in, step one: the secret for their code app. The codes somebody has stay as they are until step two. */
export async function startAtSignIn(deps: CodeDeps, token: string | null): Promise<{ ok: true; secret: string; uri: string } | PasskeyRefusal> {
  const waiting = await readWaiting(deps.db, token, deps.now);
  if (!waiting || !(await maySetUp(deps.db, waiting, deps.now))) return OVER();
  if (!codesAvailable()) return NOT_AVAILABLE();
  return newAppSecret(deps, waiting);
}

/** No device, no code app, no passkey, no recovery code: ask Splashz for new codes, from the sign-in this browser is in the middle of. */
export async function askAtSignIn(deps: CodeDeps, input: { token: string | null; helpToken: string | null; note: unknown }): Promise<{ ok: true; help: HelpWire; token: string; news: ResetNews | null } | PasskeyRefusal> {
  const waiting = await readWaiting(deps.db, input.token, deps.now);
  if (!waiting || !(await codesOn(deps.db, waiting.userId))) return OVER();
  return askForNewCodes(deps.db, { userId: waiting.userId, credentialVersion: waiting.credentialVersion, deviceName: waiting.deviceName, note: input.note, token: input.helpToken, now: deps.now });
}

/** Step two: a code from the app. Codes are on, this device is the first one trusted, and the sign-in is finished. */
export async function confirmAtSignIn(deps: CodeDeps, input: { token: string | null; code: string }): Promise<(SignedIn & { recoveryCodes: string[] }) | PasskeyRefusal> {
  const { db, now } = deps;
  const waiting = await readWaiting(db, input.token, now);
  if (!waiting || !(await maySetUp(db, waiting, now))) return OVER();
  if (!(await countTry(db, waiting.id))) return refuse(429, 'start_again', 'Too many wrong codes. Sign in again.');
  const done = await confirmCodeApp(deps, { userId: waiting.userId, email: waiting.email, deviceId: null, signedInAt: waiting.createdAt }, { code: input.code, device: { name: waiting.deviceName, kind: waiting.deviceKind } }, waiting.resetId ? { id: waiting.resetId, credentialVersion: waiting.credentialVersion } : null);
  if (!done.ok) return done;
  if (!done.device) return OVER();
  await db.update(signInWaiting).set({ closedAt: now }).where(eq(signInWaiting.id, waiting.id));
  return { ...signedIn(waiting, done.device, done.notice), recoveryCodes: done.recoveryCodes };
}

export async function answerSignIn(
  deps: CodeDeps,
  input: { token: string | null; second: SecondThing; trust: boolean },
): Promise<SignedIn | PasskeyRefusal> {
  const { db, now } = deps;
  const waiting = await readWaiting(db, input.token, now);
  if (!waiting) return OVER();
  // Asking for the text to sign is not a try.
  if (!('passkey' in input.second && input.second.passkey === null) && !(await countTry(db, waiting.id))) return refuse(429, 'start_again', 'Too many wrong codes. Sign in again.');
  const proof = await proveSecondThing(deps, { userId: waiting.userId, second: input.second, shownCounts: true, subject: { signIn: waiting.id }, summary: `Sign in to Splashz on ${waiting.deviceName}.` });
  if (!proof.ok) return proof;
  const device = await inTransaction(db, async (tx) => {
    const closed = await tx.update(signInWaiting).set({ closedAt: now }).where(and(eq(signInWaiting.id, waiting.id), isNull(signInWaiting.closedAt))).returning({ id: signInWaiting.id });
    return closed.length === 1 ? addDevice(tx, { userId: waiting.userId, device: { name: waiting.deviceName, kind: waiting.deviceKind }, trusted: input.trust, now }) : null;
  });
  if (!device) return OVER();
  // They could answer, so nothing is lost: a request for new codes ends here, whoever made it.
  const stopped = await stopCodeReset(db, waiting.userId, now);
  const left = proof.by === 'recovery' ? ` You used a recovery code, so ${await recoveryLeft(db, waiting.userId)} are left.` : '';
  return signedIn(waiting, device, {
    subject: `New sign-in: ${waiting.deviceName}`,
    text: `Somebody signed in to your Splashz account on a new device: ${waiting.deviceName}.${left}${stopped ? ' That ended the request for new sign-in codes.' : ''}\n\nIf it was you, there is nothing to do. If it was not, open Security, remove that device, and change your password now.`,
  });
}

// ─── The second thing ───────────────────────────────────────────────────────

async function proveSecondThing(
  deps: CodeDeps,
  input: { userId: string; second: SecondThing; /** A code a trusted device showed counts for signing in, and never for changing the codes themselves. */ shownCounts: boolean; subject: Record<string, unknown>; summary: string },
): Promise<{ ok: true; by: 'app' | 'device' | 'passkey' | 'recovery' } | PasskeyRefusal> {
  const { db, now } = deps;
  const { userId, second } = input;
  if ('passkey' in second) {
    const mine = await usablePasskey(deps, userId);
    if (!mine) return refuse(409, 'no_passkey', 'You have no passkey that can do this. Use a code.');
    const proof = await proveKey({ orgId: 'none', purpose: 'sign_in', subject: { ...input.subject, userId }, summary: input.summary, publicKey: mine.publicKey, answer: second.passkey, now });
    return proof.ok ? { ok: true, by: 'passkey' } : proof;
  }
  // The same limit whichever sign-in it is for: a new sign-in does not buy five more guesses for ever.
  const hit = await reserveHit(db, { ...RATE_LIMITS.signInCodeUser, key: userId, now });
  if (!hit.allowed) return refuse(429, 'too_many', 'Too many wrong codes. Wait an hour, or use your passkey.');
  const by = await takeCode(deps, userId, second.code, input.shownCounts);
  if (!by) return WRONG();
  await deleteHit(db, hit.hitId);
  return { ok: true, by };
}

/** Uses the code up. Each kind works once. */
async function takeCode({ db, now }: CodeDeps, userId: string, typed: string, shownCounts: boolean): Promise<'app' | 'device' | 'recovery' | null> {
  const code = typed.replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{6}$/.test(code)) {
    if (shownCounts) {
      const shown = await db.update(signInCodes).set({ shownCodeHash: null, shownUntil: null, updatedAt: now }).where(and(eq(signInCodes.userId, userId), eq(signInCodes.shownCodeHash, shownHash(userId, code)), gt(signInCodes.shownUntil, now))).returning({ id: signInCodes.userId });
      if (shown.length === 1) return 'device';
    }
    const [row] = await db.select({ secret: signInCodes.appSecret }).from(signInCodes).where(eq(signInCodes.userId, userId)).limit(1);
    const step = row?.secret ? matchTotpStep(openSecret(userId, row.secret), code, now.getTime()) : null;
    if (step === null) return null;
    const used = await db.update(signInCodes).set({ appLastStep: step, updatedAt: now }).where(and(eq(signInCodes.userId, userId), or(isNull(signInCodes.appLastStep), lt(signInCodes.appLastStep, step)))).returning({ id: signInCodes.userId });
    return used.length === 1 ? 'app' : null;
  }
  if (!/^[A-Z2-7]{16}$/.test(code)) return null;
  const used = await db.update(signInRecoveryCodes).set({ usedAt: now }).where(and(eq(signInRecoveryCodes.userId, userId), eq(signInRecoveryCodes.codeHash, recoveryHash(userId, code)), isNull(signInRecoveryCodes.usedAt))).returning({ id: signInRecoveryCodes.id });
  return used.length === 1 ? 'recovery' : null;
}

async function recoveryLeft(db: DrizzleDb, userId: string): Promise<number> {
  return (await db.select({ id: signInRecoveryCodes.id }).from(signInRecoveryCodes).where(and(eq(signInRecoveryCodes.userId, userId), isNull(signInRecoveryCodes.usedAt)))).length;
}

async function writeRecoveryCodes(db: DrizzleDb, userId: string, now: Date): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, () => letters(16));
  await db.delete(signInRecoveryCodes).where(eq(signInRecoveryCodes.userId, userId));
  await db.insert(signInRecoveryCodes).values(codes.map((c) => ({ id: `src_${randomUUID()}`, userId, codeHash: recoveryHash(userId, c), createdAt: now })));
  return codes.map((c) => (c.match(/.{4}/g) as string[]).join('-'));
}

// ─── The Security page ──────────────────────────────────────────────────────

/** The person, and the device this session is on (null while codes are off). */
export type Me = { userId: string; email: string; deviceId: string | null; signedInAt: Date };
export type DeviceWire = { id: string; name: string; kind: DeviceKind; trusted: boolean; lastSeenAt: string; here: boolean };
export type CodesCard = {
  available: boolean;
  on: boolean;
  /** An owner: codes stay on. */
  must: boolean;
  devices: DeviceWire[];
  recoveryLeft: number;
  passkey: OwnPasskey | null;
  /** Somebody gave the right password on a new device and has no code yet. */
  waiting: Array<{ name: string; at: string }>;
  /** Somebody asked Splashz for new codes in this person's name (lib/server/code-resets.ts). */
  reset: { device: string; at: string; opensAt: string | null } | null;
};

export async function codesCard(deps: CodeDeps, me: Me): Promise<CodesCard> {
  const { db, now } = deps;
  const on = await codesOn(db, me.userId);
  const passkey = await usablePasskey(deps, me.userId);
  const must = await mustHaveCodes(db, me.userId);
  if (!on) return { available: codesAvailable(), on, must, devices: [], recoveryLeft: 0, passkey, waiting: [], reset: null };
  const devices = await db
    .select()
    .from(signInDevices)
    .where(and(eq(signInDevices.userId, me.userId), isNull(signInDevices.revokedAt), gt(signInDevices.lastSeenAt, new Date(now.getTime() - TRUST_MS))))
    .orderBy(desc(signInDevices.lastSeenAt))
    .limit(30);
  const waiting = await db
    .select({ name: signInWaiting.deviceName, at: signInWaiting.createdAt })
    .from(signInWaiting)
    .where(and(eq(signInWaiting.userId, me.userId), isNull(signInWaiting.closedAt), gt(signInWaiting.expiresAt, now), lt(signInWaiting.tries, WAITING_TRIES)))
    .orderBy(desc(signInWaiting.createdAt))
    .limit(3);
  return {
    available: true,
    on,
    must,
    devices: devices.map((d) => ({ id: d.id, name: d.name, kind: d.kind, trusted: d.trusted, lastSeenAt: d.lastSeenAt.toISOString(), here: d.id === me.deviceId })).sort((a, b) => Number(b.here) - Number(a.here)),
    recoveryLeft: await recoveryLeft(db, me.userId),
    passkey,
    waiting: waiting.map((w) => ({ name: w.name, at: w.at.toISOString() })),
    reset: await openResetOf(db, me.userId, now),
  };
}

/** A new secret for the code app. Nothing changes until a code from it is typed in. */
export async function startCodeApp(deps: CodeDeps, me: Me, second: SecondThing | null): Promise<{ ok: true; secret: string; uri: string } | PasskeyRefusal> {
  const { db, now } = deps;
  if (!codesAvailable()) return NOT_AVAILABLE();
  if (await codesOn(db, me.userId)) {
    if (!second) return refuse(400, 'code_needed', 'Give a code from your code app, or a recovery code, first.');
    const proof = await proveSecondThing(deps, { userId: me.userId, second, shownCounts: false, subject: { change: 'app' }, summary: 'Move my codes to another code app.' });
    if (!proof.ok) return proof;
  } else if (now.getTime() - me.signedInAt.getTime() > FRESH_MS) {
    return refuse(403, 'sign_in_again', 'For your safety, sign in again first, then turn codes on within 15 minutes.');
  }
  return newAppSecret(deps, me);
}

/** Who may have one is settled by the caller. */
async function newAppSecret({ db, now }: CodeDeps, me: Pick<Me, 'userId' | 'email'>): Promise<{ ok: true; secret: string; uri: string }> {
  const secret = letters(32);
  const pending = { pendingSecret: sealSecret(me.userId, secret), pendingUntil: new Date(now.getTime() + PENDING_MS), updatedAt: now };
  await db.insert(signInCodes).values({ userId: me.userId, ...pending, createdAt: now }).onConflictDoUpdate({ target: signInCodes.userId, set: pending });
  const uri = `otpauth://totp/${encodeURIComponent(`Splashz:${me.email}`)}?secret=${secret}&issuer=Splashz`;
  return { ok: true, secret: (secret.match(/.{4}/g) as string[]).join(' '), uri };
}

/**
 * The first code from the app: it works. Codes are on from here, and this device is the first one trusted. Under a request
 * for new codes (`reset`) the old app, recovery codes and devices end in the same moment, and the request is used up.
 */
export async function confirmCodeApp(deps: CodeDeps, me: Me, input: { code: string; device: Device }, reset: { id: string; credentialVersion: number } | null = null): Promise<{ ok: true; first: boolean; recoveryCodes: string[]; device: { id: string; token: string } | null; notice: Notice } | PasskeyRefusal> {
  const { db, now } = deps;
  const [row] = await db.select().from(signInCodes).where(eq(signInCodes.userId, me.userId)).limit(1);
  if (!row?.pendingSecret || !row.pendingUntil || row.pendingUntil <= now) return refuse(410, 'start_again', 'That took longer than 15 minutes. Start again.');
  const hit = await reserveHit(db, { ...RATE_LIMITS.signInCodeUser, key: me.userId, now });
  if (!hit.allowed) return refuse(429, 'too_many', 'Too many wrong codes. Wait an hour, then try again.');
  const step = matchTotpStep(openSecret(me.userId, row.pendingSecret), input.code.replace(/\s/g, ''), now.getTime());
  if (step === null) return refuse(400, 'wrong_code', 'That code is not right. Use the newest one in the app, and check that your phone sets its clock by itself.');
  await deleteHit(db, hit.hitId);
  const first = !row.onAt || reset !== null;
  const done = await inTransaction(db, async (tx) => {
    if (reset && !(await resetIsOpen(tx, { ...reset, userId: me.userId, now, lock: true }))) return null;
    const out = await tx
      .update(signInCodes)
      .set({ appSecret: row.pendingSecret, appLastStep: step, pendingSecret: null, pendingUntil: null, onAt: reset ? now : (row.onAt ?? now), ...(reset ? { shownCodeHash: null, shownUntil: null } : {}), updatedAt: now })
      .where(and(eq(signInCodes.userId, me.userId), eq(signInCodes.pendingSecret, row.pendingSecret as string)))
      .returning({ id: signInCodes.userId });
    if (out.length !== 1) return null;
    if (!first) return { recoveryCodes: [], device: null };
    if (reset) {
      await tx.update(signInDevices).set({ revokedAt: now }).where(and(eq(signInDevices.userId, me.userId), isNull(signInDevices.revokedAt)));
      await closeUsedReset(tx, { id: reset.id, userId: me.userId, now });
    }
    return { recoveryCodes: await writeRecoveryCodes(tx, me.userId, now), device: await addDevice(tx, { userId: me.userId, device: input.device, trusted: true, now }) };
  });
  if (!done) return refuse(409, 'changed', 'This changed while you were looking at it. Look again.');
  return {
    ok: true,
    first,
    ...done,
    notice: reset
      ? { subject: 'You have new sign-in codes', text: `New codes were set up on ${input.device.name}, as you asked Splashz. The old code app, recovery codes and devices stopped working.\n\nIs the key you sign payments with lost too? Open Security and choose Lost or changed key.\n\nIf you did not do this, write to Support now.` }
      : first
      ? { subject: 'Codes are on for your sign-in', text: `From now on, signing in to Splashz on a new device takes a 6-digit code as well. ${input.device.name} is the first device you trust. Other devices were signed out.\n\nIf you did not do this, write to Support now.` }
      : { subject: 'Your codes moved to another app', text: 'The codes for your Splashz sign-in now come from another code app. The old one stopped.\n\nIf you did not do this, write to Support now.' },
  };
}

/** The code this device shows, for signing in on another one. Only a device they trust shows one. */
export async function showCode({ db, now }: CodeDeps, me: Me): Promise<{ ok: true; code: string; until: string } | PasskeyRefusal> {
  if (!(await codesOn(db, me.userId))) return NO_CODES();
  const [here] = me.deviceId ? await db.select({ id: signInDevices.id }).from(signInDevices).where(and(eq(signInDevices.id, me.deviceId), eq(signInDevices.userId, me.userId), eq(signInDevices.trusted, true), isNull(signInDevices.revokedAt))).limit(1) : [];
  if (!here) return refuse(403, 'not_trusted', 'This device is not one you trust, so it cannot show a code.');
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const until = new Date(now.getTime() + SHOWN_CODE_MS);
  await db.update(signInCodes).set({ shownCodeHash: shownHash(me.userId, code), shownUntil: until, updatedAt: now }).where(eq(signInCodes.userId, me.userId));
  return { ok: true, code, until: until.toISOString() };
}

/** It is signed out at its next request, and asked for a code the next time. */
export async function removeDevice({ db, now }: CodeDeps, me: Me, id: string): Promise<{ ok: true; notice: Notice } | PasskeyRefusal> {
  if (id === me.deviceId) return refuse(409, 'this_device', 'This is the device you are on. Sign out instead.');
  const [gone] = await db.update(signInDevices).set({ revokedAt: now }).where(and(eq(signInDevices.id, id), eq(signInDevices.userId, me.userId), isNull(signInDevices.revokedAt))).returning({ name: signInDevices.name });
  if (!gone) return refuse(404, 'not_found', 'That device is not on your list any more.');
  return { ok: true, notice: { subject: `A device was removed: ${gone.name}`, text: `${gone.name} was removed from your Splashz devices and is signed out.\n\nIf you did not do this, change your password now.` } };
}

export async function newRecoveryCodes(deps: CodeDeps, me: Me, second: SecondThing): Promise<{ ok: true; recoveryCodes: string[] } | PasskeyRefusal> {
  if (!(await codesOn(deps.db, me.userId))) return NO_CODES();
  const proof = await proveSecondThing(deps, { userId: me.userId, second, shownCounts: false, subject: { change: 'recovery' }, summary: 'Make new recovery codes.' });
  if (!proof.ok) return proof;
  return { ok: true, recoveryCodes: await inTransaction(deps.db, (tx) => writeRecoveryCodes(tx, me.userId, deps.now)) };
}

export async function turnCodesOff(deps: CodeDeps, me: Me, second: SecondThing): Promise<{ ok: true; notice: Notice } | PasskeyRefusal> {
  const { db, now } = deps;
  if (!(await codesOn(db, me.userId))) return NO_CODES();
  if (await mustHaveCodes(db, me.userId)) return refuse(403, 'owner_codes', 'An owner always signs in with codes. You can move them to another app instead.');
  const proof = await proveSecondThing(deps, { userId: me.userId, second, shownCounts: false, subject: { change: 'off' }, summary: 'Turn codes off for my sign-in.' });
  if (!proof.ok) return proof;
  await inTransaction(db, async (tx) => {
    await tx.delete(signInCodes).where(eq(signInCodes.userId, me.userId));
    await tx.delete(signInRecoveryCodes).where(eq(signInRecoveryCodes.userId, me.userId));
    // Trust given before does not come back when codes are turned on again.
    await tx.update(signInDevices).set({ revokedAt: now }).where(and(eq(signInDevices.userId, me.userId), isNull(signInDevices.revokedAt)));
  });
  return { ok: true, notice: { subject: 'Codes are off for your sign-in', text: 'Signing in to Splashz no longer asks for a code on a new device.\n\nIf you did not do this, write to Support now.' } };
}
