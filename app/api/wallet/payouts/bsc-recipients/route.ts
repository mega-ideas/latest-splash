import { nearBscPayoutEnabled } from '@/lib/payouts/near-bsc';
import { addBscRecipient, listBscPayouts, listBscRecipients } from '@/lib/server/bsc-payouts';
import { bscPayoutDepsFor } from '@/lib/server/bsc-payouts-deps';
import { readJsonBody } from '@/lib/server/http';
import { limitWalletRequests, requirePayoutReader, requireWithdrawalRequester } from '@/lib/server/wallet-route';
import { withdrawalResponse, withdrawalRoute } from '@/lib/server/withdrawals-deps';
import { refuseOutsideLaunchScope } from '@/lib/server/launch-scope';

export const dynamic = 'force-dynamic';

/**
 * Suppliers paid on BNB Chain (BSC build spec 5.1 step 1).
 *
 * GET   this business's suppliers on BNB Chain (each address with its EIP-55
 *       checksum, whether the supplier proved it, and whether it can be paid),
 *       its payouts to them, and whether the lane is switched on (`lane`).
 * POST  an owner, or a staff member who pays, adds one: { supplierAddress, holderName,
 *       label?, country? }. The address must be a BNB Chain address (a
 *       mixed-case one must match its checksum). It is screened first (OFAC
 *       and KYT); a refused or unclear address is not kept. BNB Chain is asked
 *       whether it is a contract.
 */
export async function GET(request: Request) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const reader = requirePayoutReader(gate.route);
  if (reader) return reader;
  const deps = await bscPayoutDepsFor(gate.route);
  const [recipients, payouts] = await Promise.all([listBscRecipients(deps), listBscPayouts(deps)]);
  return withdrawalResponse({ ok: true, lane: nearBscPayoutEnabled(process.env), recipients, payouts });
}

export async function POST(request: Request) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const asker = requireWithdrawalRequester(gate.route);
  if (asker) return asker;
  const closed = refuseOutsideLaunchScope();
  if (closed) return closed;
  const limited = await limitWalletRequests(gate.route);
  if (limited) return limited;
  const body = await readJsonBody(request);
  const deps = await bscPayoutDepsFor(gate.route);
  const result = await addBscRecipient(deps, gate.route.authority.userId, { address: body.supplierAddress, holderName: body.holderName, label: body.label, country: body.country });
  return withdrawalResponse(result, result.ok && result.created ? 201 : 200);
}
