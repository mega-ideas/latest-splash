import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { findCredential, relyingPartyId } from '@/lib/auth/passkey';
import { organizations } from '@/lib/db/schema';
import { currentWalletMembers } from '@/lib/server/business-wallet';
import { listBackupKeys, makeBackupKey } from '@/lib/server/backup-keys';
import { readJsonBody } from '@/lib/server/http';
import { backupKeyDeps } from '@/lib/server/keys-deps';
import { orgMembers } from '@/lib/server/org-member-names';
import { passkeyAnswerFrom } from '@/lib/server/passkey-confirm';
import { asResponse, limitWalletReads, limitWalletRequests, NO_STORE, refusal, requireOwner, walletRoute } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * The backup keys of the business wallet, for its owners (lib/server/backup-keys.ts).
 *
 * GET   the live ones and any the wallet still holds, whether each is in the
 *       wallet, and what the browser needs to ask for that key by name. Only
 *       public halves: no route has anything else to give.
 * POST  save one that was just made on another device. The first call answers
 *       428 with what the new key signs; the same call again, signed, saves it.
 */
export async function GET(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate;
  const notOwner = requireOwner(route, 'see the keys of the wallet');
  if (notOwner) return notOwner;
  const limited = await limitWalletReads(route.authority.userId);
  if (limited) return limited;
  let account;
  try {
    account = await route.ctx.readAccount();
  } catch {
    return refusal(502, 'The business account could not be read from the chain.');
  }
  const current = account.wallet ? await currentWalletMembers(route.ctx, route.db, route.orgId) : null;
  const inWallet = new Set(current?.ok ? current.members.members.map((m) => m.userId) : []);
  const [rows, people] = [await listBackupKeys(route.db, route.orgId), await orgMembers(route.db, route.orgId)];
  const rpId = relyingPartyId();
  const mine = await findCredential(route.db, { userId: route.authority.userId, rpId });
  const [org] = await route.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, route.orgId)).limit(1);
  return NextResponse.json(
    {
      // The contract on this network knows backup keys.
      supported: account.backupSigners !== undefined,
      hasWallet: account.wallet !== null,
      changing: account.pendingWallet !== null,
      soleOwner: people.filter((p) => p.role === 'admin').length === 1,
      company: org?.name ?? '',
      rpId,
      // The reader's own passkey: made, and in the wallet.
      own: { made: Boolean(mine), inWallet: inWallet.has(route.authority.userId) },
      keys: rows
        .filter((k) => k.retiredAt === null || inWallet.has(k.id))
        .map((k) => ({
          id: k.id,
          kind: k.kind,
          holderName: k.holderName,
          holderRole: k.holderRole,
          live: k.retiredAt === null,
          inWallet: inWallet.has(k.id),
          checkedAt: k.checkedAt.toISOString(),
          createdAt: k.createdAt.toISOString(),
          sign: { publicKey: k.publicKey, credentialId: k.credentialId, rpId: k.rpId },
        })),
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate;
  const notOwner = requireOwner(route, 'make a backup key');
  if (notOwner) return notOwner;
  const limited = await limitWalletRequests(route);
  if (limited) return limited;
  let account;
  try {
    account = await route.ctx.readAccount();
  } catch {
    return refusal(502, 'The business account could not be read from the chain.');
  }
  if (!account.backupSigners) return refusal(409, 'Backup keys are not open on this network yet.', 'backup_not_ready');
  const body = await readJsonBody(request);
  const you = (await orgMembers(route.db, route.orgId)).find((p) => p.userId === route.authority.userId);
  return asOneResponse(
    await makeBackupKey(backupKeyDeps(route), {
      orgId: route.orgId,
      userId: route.authority.userId,
      userName: you?.name ?? 'An owner',
      key: { kind: body.kind, holderName: body.holderName, holderRole: body.holderRole, publicKey: body.publicKey, credentialId: body.credentialId },
      answer: passkeyAnswerFrom(body),
    }),
  );
}

/** A result, or a refusal with what has to be signed first. */
function asOneResponse(result: Parameters<typeof asResponse>[0] & { approval?: unknown }): Response {
  if (!result.ok && result.approval) return NextResponse.json({ error: result.error, code: result.code, approval: result.approval }, { status: result.status, headers: NO_STORE });
  return asResponse(result);
}
