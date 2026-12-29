import { NextResponse } from 'next/server';
import { z } from 'zod';

import { eq } from 'drizzle-orm';

import { users } from '@/lib/db/schema';
import {
  PasskeyError,
  enrolPasskey,
  findCredential,
  notePasskeyBackup,
  relyingPartyId,
  revokePasskey,
} from '@/lib/auth/passkey';
import { requireCustomerSession } from '@/lib/server/customer-auth';
import { walletSignsWithOther } from '@/lib/server/wallet-passkey';
import { readJsonBody } from '@/lib/server/http';

/**
 * Passkey enrolment.
 *
 * GET  — what this account has on this origin, the rpId to enrol against, and
 *        the email a new passkey is named with.
 * POST — record a newly created credential's public key.
 * PATCH — what the device now says about where the passkey is kept.
 * DELETE — retire it.
 *
 * A passkey that signs for a business wallet is not swapped here: a new one in
 * its place goes through the lost key request (lib/server/lost-key.ts), where
 * somebody else has to say yes. The same passkey can always be restored.
 *
 * The POST body carries a public key the browser has just been given by the
 * authenticator. That is the one moment it exists outside the device: WebAuthn
 * returns it in the attestation at creation and never again. Storing it here
 * is what lets a later signature be attributed without asking the user to sign
 * twice so the key can be recovered by intersection.
 *
 * Enrolment requires an authenticated session, so a credential is always bound
 * to a known identity. It grants nothing on its own — a passkey is how an
 * approval is signed, not permission to approve. Authority is still a
 * membership row, read per request.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const enrolSchema = z.object({
  /** The passkey's own name here: its Sui address, as the enrolment screen sends it. Not the browser's passkey id. */
  credentialId: z.string().trim().min(1).max(512),
  /** 33-byte compressed secp256r1 point, base64. Validated in lib/auth/passkey. */
  publicKey: z.string().trim().min(1).max(256),
  /** What the device says about where the passkey is kept (lib/auth/passkey-backup.ts). */
  backup: z.enum(['synced', 'this_device']).nullish(),
  /** The browser's own id for it, so it can be asked for by name next time (lib/auth/passkey-id.ts). */
  browserId: z.string().nullish(),
});
const backupSchema = z.object({ backup: z.enum(['synced', 'this_device']) });

async function db() {
  const { getDb } = await import('@/lib/db/client');
  return getDb() as never;
}

/**
 * The signed-in person's user id, from the users table. It was derived from
 * the email (userIdFromEmail), which matches accounts made by signup but not
 * ones seeded with their own ids — for those, enrolment failed on the foreign
 * key and a lookup found nothing. Every other reader of passkeys
 * (step-up approvals, the Splash wallet) uses the database id, so this must.
 */
async function sessionUserId(email: string): Promise<string | null> {
  const { getDb } = await import('@/lib/db/client');
  const [row] = await getDb()
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .limit(1);
  return row?.id ?? null;
}

const signsForWallet = () =>
  NextResponse.json({ error: 'This passkey signs for your business wallet, so it cannot be swapped here. Open Lost or changed key, in Settings, Security.', code: 'signs_for_wallet' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  const auth = await requireCustomerSession();
  if (auth.response) return auth.response;

  const rpId = relyingPartyId();
  const { email } = auth.session;
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ rpId, email, credential: null, storage: false }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const userId = await sessionUserId(email);
  const credential = userId ? await findCredential(await db(), { userId, rpId }) : null;
  const signsWallet = userId ? await walletSignsWithOther(await db(), userId, null) : false;

  return NextResponse.json(
    {
      rpId,
      email,
      storage: true,
      /** Their key is in a business wallet: it is replaced with a request, not here. */
      signsWallet,
      credential: credential
        ? {
            id: credential.id,
            suiAddress: credential.suiAddress,
            backup: credential.backup ?? null,
            browserId: credential.browserId ?? null,
            // The public key is not returned. Nothing client-side needs it —
            // verification happens here — and it is the value the design
            // depends on retaining.
          }
        : null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  const auth = await requireCustomerSession();
  if (auth.response) return auth.response;

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: 'Passkey storage is not configured on this deployment' }, { status: 503 });
  }

  const parsed = enrolSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json({ error: 'A credential id and public key are required' }, { status: 400 });
  }

  const userId = await sessionUserId(auth.session.email);
  if (!userId) return NextResponse.json({ error: 'No account found for this session.' }, { status: 404 });

  if (await walletSignsWithOther(await db(), userId, parsed.data.publicKey)) return signsForWallet();
  try {
    const credential = await enrolPasskey(await db(), {
      userId,
      credentialId: parsed.data.credentialId,
      publicKey: parsed.data.publicKey,
      rpId: relyingPartyId(),
      backup: parsed.data.backup,
      browserId: parsed.data.browserId,
    });
    return NextResponse.json(
      { enrolled: true, suiAddress: credential.suiAddress, rpId: credential.rpId },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof PasskeyError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
    }
    throw error;
  }
}

export async function PATCH(request: Request) {
  const auth = await requireCustomerSession();
  if (auth.response) return auth.response;
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: 'Passkey storage is not configured on this deployment' }, { status: 503 });
  }
  const parsed = backupSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) return NextResponse.json({ error: 'Say where the passkey is kept' }, { status: 400 });
  const database = await db();
  const userId = await sessionUserId(auth.session.email);
  const credential = userId ? await findCredential(database, { userId, rpId: relyingPartyId() }) : null;
  if (!credential) return NextResponse.json({ error: 'No passkey is set up.' }, { status: 404 });
  await notePasskeyBackup(database, credential.id, parsed.data.backup);
  return NextResponse.json({ backup: parsed.data.backup }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE() {
  const auth = await requireCustomerSession();
  if (auth.response) return auth.response;
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: 'Passkey storage is not configured on this deployment' }, { status: 503 });
  }

  const database = await db();
  const rpId = relyingPartyId();
  const userId = await sessionUserId(auth.session.email);
  const credential = userId ? await findCredential(database, { userId, rpId }) : null;
  if (!credential) return NextResponse.json({ revoked: false }, { status: 404 });

  if (await walletSignsWithOther(database, credential.userId, null)) return signsForWallet();
  await revokePasskey(database, credential.id);
  return NextResponse.json({ revoked: true });
}
