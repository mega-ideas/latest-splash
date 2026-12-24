/**
 * The live wiring for opening a business's account on Sui
 * (lib/server/business-account-opening.ts), for ONE org: Postgres, the chain
 * (SUI_NETWORK's fullnode), the gas sponsor, and the operator's AdminCap for
 * `verify_business`. It needs no BusinessAccount, which is the point: it is
 * what a business uses before it has one.
 *
 * Fails closed like the wallet's own context (lib/server/wallet-deps.ts): no
 * database, the network gate, or the v2 ids answer a refusal with the reason.
 * A missing sponsor is not a refusal here (the state can still be read); the
 * open itself is then refused (503).
 *
 * The signing deps name NO_ACCOUNT_ID as the account: no object has that id,
 * so the only command a request opened or signed through them can carry that
 * the describer accepts and the founder can sign is `submit_application`.
 */
import 'server-only';

import { relyingPartyId } from '@/lib/auth/passkey';
import { kybGateEnabled, readOrgKybState, setOrgKybState } from '@/lib/compliance/org-kyb';
import { corePackageOriginalIdFor } from '@/lib/payouts/withdrawal-rules';
import { finishAccountOpening, NO_ACCOUNT_ID, type OpeningDeps } from '@/lib/server/business-account-opening';
import { v2ObjectIdsFromEnv } from '@/lib/server/sui-v2-builders';
import { liveChain, readBusinessAccount, walletUsdcType, type WalletDepsRefusal } from '@/lib/server/wallet-deps';
import { walletNetworkGate } from '@/lib/server/wallet-network-gate';
import type { SigningDeps } from '@/lib/server/wallet-signing';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';
import { walletSponsorFromEnv } from '@/lib/server/wallet-sponsor';

/** An executed transaction's events, from the fullnode. Null when it has not seen the digest. */
async function readEvents(digest: string): Promise<Array<{ eventType: string; json: unknown }> | null> {
  const { suiClient } = await import('@/lib/sui');
  let result;
  try {
    result = await suiClient.core.getTransaction({ digest, include: { events: true } });
  } catch (error) {
    if (/not ?found|does not exist|unknown/i.test(error instanceof Error ? error.message : '')) return null;
    throw error;
  }
  const t = (result.$kind === 'Transaction' ? result.Transaction : result.FailedTransaction) as unknown as {
    status: { success: boolean };
    events?: Array<{ eventType: string; json: Record<string, unknown> | null }>;
  };
  if (!t.status.success) return [];
  return (t.events ?? []).map((e) => ({ eventType: e.eventType, json: e.json }));
}

/**
 * Everything opening an account needs, or why it cannot run. Nothing in it
 * names an org: every function it serves takes the org from the caller's
 * session (or, in the cron, from the request's own row).
 */
export async function liveAccountOpening(): Promise<{ ok: true; deps: OpeningDeps } | WalletDepsRefusal> {
  if (!process.env.DATABASE_URL) return { ok: false, status: 503, error: 'the business wallet needs the database, and DATABASE_URL is not set' };
  const gate = walletNetworkGate();
  if (!gate.ok) return { ok: false, status: 503, error: gate.reason };
  const ids = v2ObjectIdsFromEnv();
  if (!ids.ok) return { ok: false, status: 503, error: ids.reason };
  const corePackageOriginalId = corePackageOriginalIdFor(process.env);
  if (!corePackageOriginalId) return { ok: false, status: 503, error: 'opening a business account needs SPLASH_CORE_ORIGINAL_PACKAGE_ID in production, to read the account it created' };

  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as unknown as DrizzleDb;
  const sponsor = await walletSponsorFromEnv();
  const signing: SigningDeps = {
    db,
    chain: liveChain(),
    sponsor: sponsor.ok ? sponsor.sponsor : null,
    expect: {
      corePackageId: ids.ids.corePackageId,
      accountId: NO_ACCOUNT_ID,
      complianceConfigId: ids.ids.complianceConfigId,
      feeConfigId: ids.ids.feeConfigId,
      registryId: ids.ids.registryId,
      usdcType: walletUsdcType(),
    },
  };
  const deps: OpeningDeps = {
    db,
    signing,
    corePackageId: ids.ids.corePackageId,
    corePackageOriginalId,
    rpId: relyingPartyId(),
    kybState: async (id) => (kybGateEnabled() ? readOrgKybState(id) : 'ACTIVE'),
    // The step the staff approval could not finish without an account: KYB_ADMIN_APPROVED → ACTIVE, as approveOrgKybOnChain records it.
    activateKyb: async (id) => {
      await setOrgKybState(id, 'ACTIVE', 'ADMIN');
    },
    readEvents,
    readAccount: readBusinessAccount,
    verifyOnChain: async (input) => {
      const { verifyBusinessOnSui } = await import('@/lib/server/sui-settlement');
      const done = await verifyBusinessOnSui(input);
      return { digest: done.digest };
    },
    log: (line) => console.warn(line),
  };
  // When the founder's signature lands: record the account, then verify it.
  signing.onExecuted = async (request) => {
    if (request.purpose === 'open_business_account') await finishAccountOpening(deps, request);
  };
  return { ok: true, deps };
}
