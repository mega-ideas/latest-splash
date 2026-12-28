/**
 * The live wiring for saved wallets (0106): adding and removing them, sending
 * the business's own money to one, and sending held money back. For ONE org,
 * the one the session or the signing request names.
 */
import 'server-only';

import { normalizeSuiAddress } from '@mysten/sui/utils';

import { formatUsdc } from '@/lib/fees/copy';
import { currentLimits } from '@/lib/server/business-limits';
import type { WalletContext } from '@/lib/server/business-wallet';
import { companyMayMoveMoney } from '@/lib/server/company-gate';
import { depositReturnBeforeSign, settleReturnedDeposits, type ReturnDeps } from '@/lib/server/deposit-returns';
import { screeningMaxAgeMs } from '@/lib/server/kyt-screenings';
import { sendOperatorAlert } from '@/lib/server/operator-alerts';
import { ownWithdrawalBeforeSign } from '@/lib/server/own-wallet-withdrawals';
import { tellOwners } from '@/lib/server/owners-notifier';
import type { SavedWalletDeps } from '@/lib/server/saved-wallets';
import { enrolledPasskeyVerifier } from '@/lib/server/step-up';
import { fundingDepsFor } from '@/lib/server/wallet-funding-deps';
import type { DrizzleDb, StoredRequest } from '@/lib/server/wallet-signing-store';

type One = { orgId: string; ctx: WalletContext; db: DrizzleDb };

export function savedWalletDepsFor(one: One, env: NodeJS.ProcessEnv = process.env): SavedWalletDeps {
  return {
    ...fundingDepsFor(one, env),
    verifyPasskey: enrolledPasskeyVerifier(one.db),
    notifyOwners: (notice) => tellOwners(one.db, one.orgId, notice, env),
  };
}

export function transferOutDepsFor(one: One, env: NodeJS.ProcessEnv = process.env): ReturnDeps {
  const { orgId, ctx, db } = one;
  const funding = fundingDepsFor(one, env);
  return {
    db,
    orgId,
    ctx,
    funding,
    now: () => new Date(),
    kyt: funding.kyt,
    maxAgeMs: screeningMaxAgeMs(env),
    company: () => companyMayMoveMoney(orgId),
    limits: () => currentLimits(db, orgId),
    splashAddresses: funding.splashAddresses,
  };
}

/** Before every signature on either request. Anything that cannot be read stops the signature. */
export async function transferOutBeforeSign(one: One, request: StoredRequest): Promise<{ code: string; error: string } | null> {
  try {
    const deps = transferOutDepsFor(one);
    return request.purpose === 'deposit_return' ? await depositReturnBeforeSign(deps, request) : await ownWithdrawalBeforeSign(deps, request);
  } catch (error) {
    console.error(`[saved-wallets] request ${request.id} (${request.purpose}) could not be checked: ${error instanceof Error ? error.message : String(error)}`);
    return { code: 'not_checked', error: 'This could not be checked just now, so it is not signed. Try again shortly.' };
  }
}

/** A return is on the chain: the deposit is marked, and the owners are told. Money that was blocked in between is a matter for staff. */
export async function depositReturnExecuted(db: DrizzleDb, orgId?: string): Promise<number> {
  return settleReturnedDeposits(db, {
    ...(orgId ? { orgId } : {}),
    now: new Date(),
    onReturned: async (row, before) => {
      if (before === 'blocked') {
        await sendOperatorAlert({ kind: 'blocked_deposit_returned', severity: 'critical', orgId: row.orgId, depositId: row.id, amountMinor: row.amountMinor.toString(), digest: row.returnedDigest }).catch(() => undefined);
      }
      const to = row.originAddress ? normalizeSuiAddress(row.originAddress) : '';
      await tellOwners(db, row.orgId, {
        subject: 'Held money was sent back',
        text: `${formatUsdc(row.amountMinor)} USDC that was on hold was sent back to ${to.slice(0, 8)}...${to.slice(-6)}, the wallet it came from. The transaction is ${row.returnedDigest}.`,
        path: '/dashboard/wallet',
        emailLead: 'Open your wallet:',
        whatsappTail: 'Open Splashz, Wallet.',
      });
    },
  });
}
