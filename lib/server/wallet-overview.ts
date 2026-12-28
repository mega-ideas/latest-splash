/**
 * What the Wallet page reads first (v2 brief 5.5). Pure: the live wiring is
 * app/api/wallet/overview/route.ts, which takes the business from the session
 * and hands in functions that read only that business.
 *
 * Whatever cannot be read is said so, never guessed. A chain error is logged
 * where it happens and never leaves the server in a sentence a customer sees.
 */

import { SUI_HELD_STABLES, type SuiHeldStable } from '../funding/sui-stablecoins.ts';
import { isBackupSigner, ownersAsked } from '../wallet/key-plan.ts';

export type WalletState = 'ready' | 'none' | 'pending' | 'unavailable';

/**
 * Where the business's account on Sui stands, before any wallet:
 *   none            no account yet: the founder opens it (lib/server/business-account-opening.ts)
 *   pending_verify  open, and Splash has not marked it verified yet: no wallet is offered
 *   ready           open and verified: the business wallet can be created
 * Null when the chain could not be read.
 */
export type BusinessAccountStage = 'none' | 'pending_verify' | 'ready';

export type OverviewDeps = {
  userId: string;
  role: string;
  readAccount(): Promise<{ wallet: string | null; pendingWallet: string | null; nominatedWallet: string | null; verified?: boolean }>;
  readUsdc?(address: string): Promise<{ coinMinor: bigint; addressBalanceMinor: bigint }>;
  /** USDC a payment may not use: every held or blocked deposit of the business. */
  heldUsdc?(wallet: string, balanceMinor: bigint): Promise<bigint>;
  /**
   * The Sui-issued stablecoins the wallet keeps as they are (sui-stablecoins.ts):
   * each coin's balance on chain and what of it is held or blocked. Absent: no lines.
   */
  readHeldStables?(address: string): Promise<Array<{ asset: SuiHeldStable; totalMinor: bigint; heldMinor: bigint }>>;
  /** The current wallet's signers as Splash recorded them, or null if it has none on record. */
  signers(): Promise<{ threshold: number; singleSigner: boolean; members: Array<{ userId: string; weight: number }> } | null>;
  /** Display names for members of THIS business only. */
  namesOf(userIds: string[]): Promise<Map<string, string>>;
  /** Who keeps each backup key in the wallet, of THIS business only. */
  backupsOf?(ids: string[]): Promise<Array<{ kind: 'spare' | 'holder'; name: string | null; role: string }>>;
};

export type WalletOverview = {
  role: string;
  walletState: WalletState;
  businessAccount: BusinessAccountStage | null;
  wallet: string | null;
  balance: { usdcMinor: string; heldMinor: string; availableMinor: string; holdsUnknown: boolean } | null;
  balanceError: string | null;
  /** One line per other stablecoin the wallet holds, in its own units and decimals. Payments out use USDC only. */
  otherBalances?: Array<{ asset: SuiHeldStable; symbol: string; name: string; decimals: number; totalMinor: string; heldMinor: string; availableMinor: string; taken: boolean }>;
  otherBalancesError?: string | null;
  /**
   * Who signs. `members` are the owners; `backups` the keys other people or devices keep, which never sign a payment.
   * `needed` is how many owners sign, in people. `threshold` and `totalWeight` are the wallet's own numbers, backup keys
   * included (lib/wallet/key-plan.ts).
   */
  signers: {
    threshold: number;
    totalWeight: number;
    needed: number;
    singleSigner: boolean;
    members: Array<{ name: string; you: boolean; weight: number }>;
    backups: Array<{ kind: 'spare' | 'holder'; name: string | null; role: string }>;
  } | null;
  canManage: boolean;
};

const BALANCE_UNREADABLE = 'The balance could not be read from the chain right now. Try again shortly.';

export async function buildWalletOverview(deps: OverviewDeps): Promise<WalletOverview> {
  const base = { role: deps.role, canManage: deps.role === 'OWNER' };
  let account;
  try {
    account = await deps.readAccount();
  } catch {
    return { ...base, walletState: 'unavailable', businessAccount: null, wallet: null, balance: null, balanceError: null, signers: null };
  }
  // Only an account the chain says is not verified is held back; one read without the flag is taken as it always was.
  const businessAccount: BusinessAccountStage = account.verified === false ? 'pending_verify' : 'ready';
  if (!account.wallet) {
    const pending = Boolean(account.pendingWallet || account.nominatedWallet);
    return { ...base, walletState: pending ? 'pending' : 'none', businessAccount, wallet: null, balance: null, balanceError: null, signers: null };
  }

  let balance: WalletOverview['balance'] = null;
  let balanceError: string | null = null;
  if (!deps.readUsdc) balanceError = BALANCE_UNREADABLE;
  else {
    try {
      const funds = await deps.readUsdc(account.wallet);
      const total = funds.coinMinor + funds.addressBalanceMinor;
      let held = 0n;
      let known = true;
      try {
        held = deps.heldUsdc ? await deps.heldUsdc(account.wallet, total) : 0n;
      } catch {
        // When holds cannot be read nothing is offered as available.
        known = false;
      }
      const available = known && total > held ? total - held : 0n;
      balance = { usdcMinor: total.toString(), heldMinor: (known ? held : total).toString(), availableMinor: available.toString(), holdsUnknown: !known };
    } catch {
      balanceError = BALANCE_UNREADABLE;
    }
  }

  let otherBalances: WalletOverview['otherBalances'] = [];
  let otherBalancesError: string | null = null;
  if (deps.readHeldStables) {
    try {
      const read = await deps.readHeldStables(account.wallet);
      otherBalances = read.filter((r) => r.totalMinor > 0n).flatMap((r) => {
        const def = SUI_HELD_STABLES.find((d) => d.asset === r.asset);
        if (!def) return [];
        // Held or blocked money is never offered as available; a coin not taken is held whole.
        const held = def.paused ? r.totalMinor : r.heldMinor > r.totalMinor ? r.totalMinor : r.heldMinor;
        return [{ asset: def.asset, symbol: def.symbol, name: def.name, decimals: def.decimals, totalMinor: r.totalMinor.toString(), heldMinor: held.toString(), availableMinor: (r.totalMinor - held).toString(), taken: def.paused === null }];
      });
    } catch {
      otherBalances = [];
      otherBalancesError = BALANCE_UNREADABLE;
    }
  }

  let signers: WalletOverview['signers'] = null;
  try {
    const recorded = await deps.signers();
    if (recorded) {
      const owners = recorded.members.filter((m) => !isBackupSigner(m.userId));
      const names = await deps.namesOf(owners.map((m) => m.userId));
      const backupIds = recorded.members.filter((m) => isBackupSigner(m.userId)).map((m) => m.userId);
      signers = {
        threshold: recorded.threshold,
        totalWeight: recorded.members.reduce((sum, m) => sum + m.weight, 0),
        needed: ownersAsked(recorded.members, recorded.threshold),
        singleSigner: recorded.singleSigner,
        backups: backupIds.length > 0 && deps.backupsOf ? await deps.backupsOf(backupIds) : [],
        members: owners.map((m) => ({ name: names.get(m.userId) ?? 'A signer', you: m.userId === deps.userId, weight: m.weight })),
      };
    }
  } catch {
    signers = null;
  }
  return { ...base, walletState: 'ready', businessAccount, wallet: account.wallet, balance, balanceError, otherBalances, otherBalancesError, signers };
}

/**
 * The overview of a business with no account on Sui yet (the wallet context
 * refused 409): no wallet, no balance, and the step that comes first.
 */
export function overviewWithoutAccount(role: string): WalletOverview {
  return { role, canManage: role === 'OWNER', walletState: 'none', businessAccount: 'none', wallet: null, balance: null, balanceError: null, signers: null };
}
