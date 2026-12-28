import { validClientKey } from '@/lib/funding/wallet-funding';
import { nearBscPayoutEnabled } from '@/lib/payouts/near-bsc';
import { createBscPayout, listBscPayouts, listBscRecipients, requoteBscPayout } from '@/lib/server/bsc-payouts';
import { bscPayoutDepsFor } from '@/lib/server/bsc-payouts-deps';
import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { readJsonBody } from '@/lib/server/http';
import { createPartnerPayout, listPartnerPayouts, listPayoutBeneficiaries, SUPPLIER_PAYOUT_PARTNERS } from '@/lib/server/partner-payouts';
import { makePaymentRecorder } from '@/lib/server/payment-record';
import { sealAdapter } from '@/lib/server/seal';
import { keepSealedRecord } from '@/lib/server/sealed-records';
import { bigintField, limitWalletRequests, requirePayoutReader, requireWithdrawalRequester } from '@/lib/server/wallet-route';
import { storeEncryptedInvoice } from '@/lib/server/walrus';
import { withdrawalDepositAddress } from '@/lib/server/withdrawals';
import { withdrawalResponse, withdrawalRoute } from '@/lib/server/withdrawals-deps';
import { withdrawalByClientKey } from '@/lib/server/withdrawals-store';
import { refuseOutsideLaunchScope } from '@/lib/server/launch-scope';

export const dynamic = 'force-dynamic';

/**
 * Payouts to a supplier's bank through the payout partners (v2 §4.5).
 *
 * GET   this business's supplier payouts, its suppliers' accounts and its
 *       deposit address with each route's partner.
 * POST  an owner, or a staff member asking the owners to approve, pays:
 *       { beneficiaryId, amountMinor, acceptedReceiveMinor, maxFeeMinor,
 *       purposeCode, sourceOfFunds, remittanceInfo? } with an Idempotency-Key
 *       header (or `clientKey`). The sealed audit bundle behind the receipt
 *       (its content hash and blob id) is made here, by the server, and fails
 *       closed in production (lib/server/payment-record.ts): a bundle a client
 *       names is ignored. The partner is instructed first, then the owners are
 *       asked to sign; the answer carries the signing request.
 *
 * A supplier on BNB Chain (BSC build spec section 5), when PAYOUT_NEAR_BSC_ENABLED:
 * GET   also lists `bscPayouts` and `bscRecipients`.
 * POST  { destination: { type: 'near_intents_bsc', recipientId, token },
 *       amountMinor, acceptedMinOutUnits, maxFeeMinor } with an
 *       Idempotency-Key: a fresh screening, the caps, a real quote to Splash's
 *       deadline, then the owners' signing request for the Sui payment to the
 *       quote's deposit address. The payout's sealed receipt is made by the
 *       service, as for any wallet payment.
 *       { action: 'requote', payoutId }: a price that passed before it was sent
 *       is priced again, to a new deposit address, and signed again.
 */
export async function GET(request: Request) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const reader = requirePayoutReader(gate.route);
  if (reader) return reader;
  const [payouts, beneficiaries, ...addresses] = await Promise.all([
    listPartnerPayouts(gate.deps),
    listPayoutBeneficiaries(gate.deps),
    ...SUPPLIER_PAYOUT_PARTNERS.map((p) => withdrawalDepositAddress(gate.deps, p)),
  ]);
  const bsc = nearBscPayoutEnabled(process.env) ? await bscPayoutDepsFor(gate.route) : null;
  const [bscPayouts, bscRecipients] = bsc ? await Promise.all([listBscPayouts(bsc), listBscRecipients(bsc)]) : [[], []];
  return withdrawalResponse({ ok: true, payouts, beneficiaries, depositAddresses: addresses.filter(Boolean), bscPayouts, bscRecipients, bscLane: Boolean(bsc) });
}

export async function POST(request: Request) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const asker = requireWithdrawalRequester(gate.route);
  if (asker) return asker;
  const unchecked = await refuseUnlessCompanyApproved(gate.route.orgId);
  if (unchecked) return unchecked;
  const closed = refuseOutsideLaunchScope();
  if (closed) return closed;
  const limited = await limitWalletRequests(gate.route);
  if (limited) return limited;
  const body = await readJsonBody(request);
  const destination = body.destination && typeof body.destination === 'object' ? (body.destination as Record<string, unknown>) : null;
  if (destination?.type === 'near_intents_bsc' || body.action === 'requote') {
    const deps = await bscPayoutDepsFor(gate.route);
    if (body.action === 'requote') return withdrawalResponse(await requoteBscPayout(deps, gate.route.authority.userId, String(body.payoutId ?? '')));
    const result = await createBscPayout(deps, gate.route.authority.userId, {
      clientKey: String(request.headers.get('idempotency-key') ?? body.clientKey ?? ''),
      recipientId: destination?.recipientId,
      token: destination?.token,
      amountMinor: body.amountMinor,
      acceptedMinOutUnits: body.acceptedMinOutUnits,
      maxFeeMinor: body.maxFeeMinor,
    });
    return withdrawalResponse(result, result.ok && result.created ? 201 : 200);
  }
  const clientKey = validClientKey(request.headers.get('idempotency-key') ?? body.clientKey);
  // The bundle is the server's to make. A retry of a payout already made is
  // answered before any bundle is used, so it seals nothing a second time.
  let contentHash = '00'.repeat(32);
  let walrusBlobId = '00';
  const prior = clientKey ? await withdrawalByClientKey(gate.route.db, gate.route.orgId, clientKey) : null;
  // The cheap checks come first: nothing is sealed or stored for a request that is about to be refused (no key, a
  // beneficiary that is not this business's, an amount or fee that is not a number). The payout service then gives
  // the proper refusal. What is sealed is the parsed payment, not the strings the client sent.
  if (!prior && clientKey) {
    const amount = bigintField(body.amountMinor);
    const maxFee = bigintField(body.maxFeeMinor);
    const holder = (await listPayoutBeneficiaries(gate.deps)).find((b) => b.id === String(body.beneficiaryId ?? ''))?.holderName ?? null;
    if (holder && amount !== null && amount > 0n && maxFee !== null) {
      const remittance = typeof body.remittanceInfo === 'string' && body.remittanceInfo.trim() ? body.remittanceInfo.trim().slice(0, 60) : null;
      const record = await makePaymentRecorder({ seal: sealAdapter, store: storeEncryptedInvoice, keep: keepSealedRecord(gate.route.db) })({
        orgId: gate.route.orgId,
        transferId: clientKey,
        payer: (await gate.deps.companyName()) ?? gate.route.orgId,
        payee: holder,
        amountMinor: amount.toString(),
        maxFeeMinor: maxFee.toString(),
        reference: remittance,
      });
      if (!record.ok) return withdrawalResponse(record);
      contentHash = Buffer.from(record.contentHash).toString('hex');
      walrusBlobId = Buffer.from(record.walrusBlobId).toString('hex');
    }
  }
  const result = await createPartnerPayout(gate.deps, gate.route.authority.userId, {
    clientKey: request.headers.get('idempotency-key') ?? body.clientKey,
    beneficiaryId: body.beneficiaryId,
    amountMinor: body.amountMinor,
    acceptedReceiveMinor: body.acceptedReceiveMinor,
    maxFeeMinor: body.maxFeeMinor,
    purposeCode: body.purposeCode,
    sourceOfFunds: body.sourceOfFunds,
    remittanceInfo: body.remittanceInfo,
    contentHash,
    walrusBlobId,
  });
  return withdrawalResponse(result, result.ok && result.created ? 201 : 200);
}
