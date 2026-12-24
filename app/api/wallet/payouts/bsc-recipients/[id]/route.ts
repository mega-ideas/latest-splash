import { bscProofChallenge, confirmBscExchangeAddress, proveBscRecipient, removeBscRecipient } from '@/lib/server/bsc-payouts';
import { bscPayoutDepsFor } from '@/lib/server/bsc-payouts-deps';
import { readJsonBody } from '@/lib/server/http';
import { limitWalletRequests, requireOwner, requireWithdrawalRequester } from '@/lib/server/wallet-route';
import { withdrawalResponse, withdrawalRoute } from '@/lib/server/withdrawals-deps';

export const dynamic = 'force-dynamic';

/**
 * One supplier on BNB Chain.
 *
 *   GET     a fresh message for the supplier to sign with the address
 *           (EIP-191 personal_sign), valid for 30 minutes. It moves no money.
 *   POST    { signature }: the supplier's signature over that message; the
 *           address is proven when the signer recovered from it is the address.
 *           { confirmExchange: true }: an owner says this contract address is
 *           an exchange's deposit address, so it may be paid unproven.
 *   DELETE  an owner removes the supplier. Payouts already sent are unaffected.
 *
 * The supplier is read within the business from the session; another
 * business's id reads as absent.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const asker = requireWithdrawalRequester(gate.route);
  if (asker) return asker;
  const { id } = await params;
  return withdrawalResponse(await bscProofChallenge(await bscPayoutDepsFor(gate.route), id));
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const asker = requireWithdrawalRequester(gate.route);
  if (asker) return asker;
  const limited = await limitWalletRequests(gate.route);
  if (limited) return limited;
  const { id } = await params;
  const body = await readJsonBody(request);
  const deps = await bscPayoutDepsFor(gate.route);
  if (body.confirmExchange === true) {
    const owner = requireOwner(gate.route, 'confirm an exchange deposit address');
    if (owner) return owner;
    return withdrawalResponse(await confirmBscExchangeAddress(deps, gate.route.authority.userId, id));
  }
  return withdrawalResponse(await proveBscRecipient(deps, id, body.signature));
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const owner = requireOwner(gate.route, 'remove a supplier');
  if (owner) return owner;
  const { id } = await params;
  return withdrawalResponse(await removeBscRecipient(await bscPayoutDepsFor(gate.route), id));
}
