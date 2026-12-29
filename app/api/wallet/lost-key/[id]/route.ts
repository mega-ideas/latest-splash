import { NextResponse } from 'next/server';

import { readJsonBody } from '@/lib/server/http';
import { lostKeyDeps } from '@/lib/server/keys-deps';
import { approveLostKey, cancelLostKey, openKeyChange, saveNewKey } from '@/lib/server/lost-key';
import { passkeyAnswerFrom } from '@/lib/server/passkey-confirm';
import { asResponse, limitWalletRequests, NO_STORE, refusal, requireOwner, walletRoute } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * One step of a lost key request. POST { action }:
 *
 *   approve  another owner says yes with their passkey; or `backupKeyId`, the
 *            backup key says it on this computer
 *   new_key  the person who lost it saves the key they just made
 *   change   open the change of the wallet, or the step it stopped at
 *   cancel   take it back, or stop it
 *
 * All but `change` are signed: the first call answers 428 with the text, the
 * same call again carries the signature. Who may do what is the service's.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate;
  const notOwner = requireOwner(route, 'answer a lost key request');
  if (notOwner) return notOwner;
  const limited = await limitWalletRequests(route);
  if (limited) return limited;
  const { id } = await params;
  const body = await readJsonBody(request);
  const deps = lostKeyDeps(route);
  const who = { orgId: route.orgId, userId: route.authority.userId, id };
  const answer = passkeyAnswerFrom(body);
  const result =
    body.action === 'approve'
      ? await approveLostKey(deps, { ...who, answer, backupKeyId: typeof body.backupKeyId === 'string' ? body.backupKeyId : null })
      : body.action === 'new_key'
        ? await saveNewKey(deps, { ...who, answer, publicKey: body.publicKey, browserId: typeof body.browserId === 'string' ? body.browserId : null, backup: body.backup === 'synced' || body.backup === 'this_device' ? body.backup : null })
        : body.action === 'change'
          ? await openKeyChange(deps, who)
          : body.action === 'cancel'
            ? await cancelLostKey(deps, { ...who, answer })
            : null;
  if (!result) return refusal(400, 'Say what to do with this request.');
  if (!result.ok && 'approval' in result && result.approval) return NextResponse.json({ error: result.error, code: result.code, approval: result.approval }, { status: result.status, headers: NO_STORE });
  return asResponse(result);
}
