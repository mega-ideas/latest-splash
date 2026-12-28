import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { readJsonBody } from '@/lib/server/http';
import { passkeyAnswerFrom } from '@/lib/server/passkey-confirm';
import { addSavedWallet, listSavedWallets } from '@/lib/server/saved-wallets';
import { savedWalletDepsFor } from '@/lib/server/transfer-out-deps';
import { addFundingSource, type AddSourceInput } from '@/lib/server/wallet-funding';
import { fundingResponse, fundingRoute, limitFunding, requireFundingOwner } from '@/lib/server/wallet-funding-route';
import { refusal } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * GET   this business's funding sources; a saved wallet also says where money
 *       out to it stands (lib/server/saved-wallets.ts).
 * POST  an owner adds one:
 *         { kind: 'bank_account', holderName, country, bankCode, accountNumber }
 *           must be in the company's name; only a fingerprint and the last
 *           four digits are kept. Checked once on its first deposit.
 *         { kind: 'card', provider, providerFingerprint, last4, holderName }
 *           the card as the funding partner identifies it; never its number.
 *         { kind: 'wallet', chain: 'SUI' | 'SOLANA' | 'EVM' | 'TRON', address }
 *           with the owner's passkey: without `approval` (its id and signature) it
 *           answers 428 with what to sign. Pending until the business signs
 *           Splash's message with it (POST /sources/:id/challenge, then
 *           /sources/:id/verify).
 */
export async function GET(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  return fundingResponse({ ok: true, sources: await listSavedWallets(gate.funding.deps, gate.funding.route.authority.userId) });
}

const s = (v: unknown) => (typeof v === 'string' ? v : '');

export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'add a funding source');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const body = await readJsonBody(request);
  let input: AddSourceInput;
  if (body.kind === 'bank_account') input = { kind: 'bank_account', holderName: s(body.holderName), country: s(body.country), bankCode: s(body.bankCode), accountNumber: s(body.accountNumber), label: s(body.label) };
  else if (body.kind === 'card') input = { kind: 'card', provider: s(body.provider), providerFingerprint: s(body.providerFingerprint), last4: s(body.last4), holderName: s(body.holderName), label: s(body.label) };
  else if (body.kind === 'wallet') {
    // Money comes in from a saved wallet and goes out to it, so a business that may not move money yet saves none.
    const unchecked = await refuseUnlessCompanyApproved(f.route.orgId);
    if (unchecked) return unchecked;
    const saved = await addSavedWallet(savedWalletDepsFor({ orgId: f.route.orgId, ctx: f.route.ctx, db: f.route.db }), { userId: f.route.authority.userId, chain: body.chain, address: body.address, label: s(body.label), answer: passkeyAnswerFrom(body) });
    return fundingResponse(saved, saved.ok && saved.created ? 201 : 200);
  } else return refusal(400, 'A funding source is a bank account, a card or a wallet.', 'bad_kind');
  const result = await addFundingSource(f.deps, f.route.authority.userId, input);
  return fundingResponse(result, result.ok && result.created ? 201 : 200);
}
