import { NextResponse } from 'next/server';

import { checkBackupKey } from '@/lib/server/backup-keys';
import { readJsonBody } from '@/lib/server/http';
import { backupKeyDeps } from '@/lib/server/keys-deps';
import { passkeyAnswerFrom } from '@/lib/server/passkey-confirm';
import { asResponse, limitWalletRequests, NO_STORE, requireOwner, walletRoute } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/** "Does this backup key still work?" It signs one line of text, and the day is written down. Nothing else happens. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate;
  const notOwner = requireOwner(route, 'check a backup key');
  if (notOwner) return notOwner;
  const limited = await limitWalletRequests(route);
  if (limited) return limited;
  const { id } = await params;
  const result = await checkBackupKey(backupKeyDeps(route), { orgId: route.orgId, userId: route.authority.userId, id, answer: passkeyAnswerFrom(await readJsonBody(request)) });
  if (!result.ok && result.approval) return NextResponse.json({ error: result.error, code: result.code, approval: result.approval }, { status: result.status, headers: NO_STORE });
  return asResponse(result);
}
