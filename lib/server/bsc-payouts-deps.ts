/**
 * The live wiring for paying a supplier on BNB Chain (lib/server/bsc-payouts.ts),
 * for ONE org behind the wallet route's gate (session, own membership, the
 * live wallet context), and the org-less wiring the poll and the signing
 * hooks use. Nothing here reads an org, a wallet, an address or a fee from a
 * request.
 */
import 'server-only';

import { eq } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { organizations } from '@/lib/db/schema';
import { LEAVES_SUI_KIND } from '@/lib/fees/destination';
import { bscReaderFromEnv } from '@/lib/payouts/bsc-delivery';
import { nearBscPayoutPartner } from '@/lib/payouts/registry';
import { corePackageOriginalIdFor, withdrawalIntentId } from '@/lib/payouts/withdrawal-rules';
import type { BscPayoutDeps, BscPollDeps, BscSigningHookDeps } from '@/lib/server/bsc-payouts';
import { currentWalletMembers, requestWalletPayment, type WalletMembers } from '@/lib/server/business-wallet';
import { currentLimits } from '@/lib/server/business-limits';
import { confirmedLanes, nearRouteFromEnv } from '@/lib/server/funding-near';
import { sendOperatorAlert } from '@/lib/server/operator-alerts';
import { makePaymentRecorder } from '@/lib/server/payment-record';
import { sealAdapter } from '@/lib/server/seal';
import { keepSealedRecord } from '@/lib/server/sealed-records';
import { walletUsdcType } from '@/lib/server/wallet-deps';
import { multisigFromBase64 } from '@/lib/wallet/business-multisig';
import type { WalletRoute } from '@/lib/server/wallet-route';
import { closeSigningRequest, type DrizzleDb } from '@/lib/server/wallet-signing-store';
import { storeEncryptedInvoice } from '@/lib/server/walrus';
import { readWithdrawalTransaction } from '@/lib/server/withdrawals-deps';
import { verifiedLegalName } from '@/lib/server/withdrawals';
import { isAnotherBusinessWallet, partnerDepositAddressesOf } from '@/lib/server/withdrawals-store';

/** Funding's route, asked with funding's switch on: the payout lane has its own (PAYOUT_NEAR_BSC_ENABLED). */
function payoutRouteEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, FUNDING_NEAR_INTENTS_ENABLED: 'true', FUNDING_NEAR_BSC_ENABLED: 'true' };
}

export function liveNearBscPartner(env: NodeJS.ProcessEnv = process.env) {
  return nearBscPayoutPartner(env, nearRouteFromEnv(payoutRouteEnv(env)));
}

async function screeningFor(db: DrizzleDb, env: NodeJS.ProcessEnv) {
  const [{ kytProviderFromEnv }, { screeningMaxAgeMs }, { sanctionsListLookup }] = await Promise.all([import('@/lib/compliance/kyt'), import('@/lib/server/kyt-screenings'), import('@/lib/server/sanctions-list')]);
  return { kyt: kytProviderFromEnv(env, { sanctionsList: sanctionsListLookup(db) }), maxAgeMs: screeningMaxAgeMs(env) };
}

export async function bscPayoutDepsFor(route: WalletRoute, env: NodeJS.ProcessEnv = process.env): Promise<BscPayoutDeps> {
  const { orgId, ctx, db } = route;
  const { kyt, maxAgeMs } = await screeningFor(db, env);
  const routeEnv = payoutRouteEnv(env);
  return {
    db,
    orgId,
    env,
    now: () => new Date(),
    partner: () => liveNearBscPartner(env),
    laneConfirmed: async () => (await confirmedLanes(nearRouteFromEnv(routeEnv), routeEnv)).has('BSC'),
    reader: bscReaderFromEnv(env),
    kyt,
    maxAgeMs,
    walletMembers: async () => {
      const current = await currentWalletMembers(ctx, db, orgId);
      if (!current.ok) return { ok: false, status: current.status, code: current.code, error: current.error };
      // Read from the wallet's own multisig key: one key whose weight meets the threshold signs alone.
      const ms = multisigFromBase64(current.members.multisigPublicKey);
      const singleSigner = ms.getPublicKeys().some((k) => k.weight >= ms.getThreshold());
      return { ok: true, address: current.address, members: current.members, singleSigner };
    },
    // Read live each time: FeeConfig's price for money that leaves Sui, the one fee source (decision A).
    payoutFee: async (principalMinor) => {
      const { currentSplashFee } = await import('@/lib/fees/fee-config');
      const fee = await currentSplashFee({ businessId: normalizeSuiAddress(ctx.account.objectId), kind: LEAVES_SUI_KIND, principalMinor });
      return { feeMinor: fee.feeMinor, feesOn: fee.feesOn };
    },
    registry: async (address) => {
      const a = normalizeSuiAddress(address);
      const partners = new Set((await partnerDepositAddressesOf(db, orgId)).map((x) => normalizeSuiAddress(x)));
      return { isBusinessWallet: await isAnotherBusinessWallet(db, orgId, a), isPartnerAddress: partners.has(a) };
    },
    limits: () => currentLimits(db, orgId),
    originator: async () => {
      const [org] = await db
        .select({ legalName: organizations.legalName, kybStatus: organizations.kybStatus, registrationNumber: organizations.registrationNumber, addressLine1: organizations.addressLine1, addressCity: organizations.addressCity, addressCountry: organizations.addressCountry })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      if (!org) return {};
      return { legalName: verifiedLegalName(org), registrationNumber: org.registrationNumber, addressLine1: org.addressLine1, addressCity: org.addressCity, addressCountry: org.addressCountry };
    },
    paymentRecord: makePaymentRecorder({ seal: sealAdapter, store: storeEncryptedInvoice, keep: keepSealedRecord(db), env }),
    intentIdOf: (paymentRef) => {
      const original = corePackageOriginalIdFor(env);
      if (!original) throw new Error("splash_core's original package id is not configured");
      return withdrawalIntentId({ accountId: ctx.account.objectId, corePackageId: original, paymentRef });
    },
    openPayment: async (input) => {
      const opened = await requestWalletPayment(ctx, { orgId, requestedBy: input.requestedBy, wallet: input.members as WalletMembers, payment: input.payment, nearBsc: { depositAddress: input.depositAddress, summaryText: input.summaryText } });
      return opened.ok ? { ok: true, request: opened.request } : { ok: false, status: opened.status, code: opened.code, error: opened.error };
    },
    closeRequest: (id) => closeSigningRequest(db, { orgId, id, status: 'cancelled', from: ['collecting'], now: new Date() }),
    alert: sendOperatorAlert,
  };
}

/** What the signing hooks need (lib/server/wallet-deps.ts): no org, each request acts within its own. */
export async function bscSigningHookDeps(db: DrizzleDb, env: NodeJS.ProcessEnv = process.env): Promise<BscSigningHookDeps> {
  const { kyt, maxAgeMs } = await screeningFor(db, env);
  return { db, env, now: () => new Date(), kyt, maxAgeMs, alert: sendOperatorAlert };
}

/** What the poll needs (app/api/cron/bsc-payouts). */
export function bscPollDeps(db: DrizzleDb, env: NodeJS.ProcessEnv = process.env): BscPollDeps {
  return {
    db,
    env,
    now: () => new Date(),
    partner: () => liveNearBscPartner(env),
    reader: bscReaderFromEnv(env),
    readSuiTransaction: readWithdrawalTransaction,
    usdcType: walletUsdcType(env),
    alert: sendOperatorAlert,
  };
}
