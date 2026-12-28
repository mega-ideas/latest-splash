/**
 * The owner's stop (business_account::freeze_account / unfreeze_account).
 *
 * Any one owner stops the account alone, with their own passkey: it is the
 * emergency brake, so nobody else has to agree. While it is stopped the
 * contracts refuse every payment and spending rule that goes through Splash.
 * It never locks the wallet itself: the owners hold those keys. Lifting the
 * stop takes the wallet's own signers, so one owner cannot undo another's
 * stop; before there is a wallet, any owner may.
 *
 * Neither moves money. Splash's separate compliance stop is only shown here;
 * no owner can lift it.
 */
import { accountFreezeTx } from '@/lib/server/sui-v2-builders';
import { currentWalletMembers, passkeySuiKey, walletRegistration, type AccountState, type WalletCandidate, type WalletContext } from '@/lib/server/business-wallet';
import { openSigningRequest, type RequestView, type SigningFailure } from '@/lib/server/wallet-signing';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export type StopView = {
  /** open: payments can go out. stopped: an owner stopped it. held: Splash's compliance stop. unknown: the chain did not say. */
  state: 'open' | 'stopped' | 'held' | 'unknown';
  /** This person can stop it now: an owner on Sui with a passkey here. */
  canStop: boolean;
  /** Why not, when they are an owner of the business and still cannot. */
  whyNot: string | null;
  /** Who lifts a stop: the wallet's signers together, or any one owner before there is a wallet. */
  liftedBy: 'wallet' | 'owner';
};

type Owner = WalletCandidate & { onChainOwner?: boolean };
type Result = { ok: true; request: RequestView } | SigningFailure;
const refuse = (status: number, code: string, error: string): SigningFailure => ({ ok: false, status, code, error });

const NO_PASSKEY = 'Add a passkey in Settings first. You sign the stop with it.';
const NOT_ON_SUI = 'Your passkey is not an owner of the business account on Sui yet, so it cannot stop it. Ask an owner to add you.';

export function stopView(account: AccountState, me: Owner | undefined, isOwner: boolean): StopView {
  const state = account.adminFrozen ? 'held' : account.frozen === undefined ? 'unknown' : account.frozen ? 'stopped' : 'open';
  const onSui = Boolean(me && account.owners.includes(me.address));
  return {
    state,
    canStop: isOwner && state === 'open' && onSui,
    whyNot: !isOwner ? null : !me ? NO_PASSKEY : !onSui ? NOT_ON_SUI : null,
    liftedBy: account.wallet ? 'wallet' : 'owner',
  };
}

/** One owner's stop, signed by that owner alone. A second owner's request is their own, so an unsigned one never blocks it. */
export async function askToStop(ctx: WalletContext, input: { orgId: string; userId: string; account: AccountState; me: Owner | undefined }): Promise<Result> {
  const view = stopView(input.account, input.me, true);
  if (view.state === 'stopped') return refuse(409, 'already_stopped', 'The business account is stopped already.');
  if (view.state === 'held') return refuse(409, 'held_by_splashz', 'Splashz has stopped this account already, so no payment can go out. Contact support.');
  if (!input.me || view.whyNot) return refuse(409, 'cannot_stop', view.whyNot ?? NO_PASSKEY);
  const sponsor = ctx.signing.sponsor;
  if (!sponsor) return refuse(503, 'no_sponsor', 'Splashz cannot pay the network fee right now, so the stop could not be prepared. Contact support.');
  const key = passkeySuiKey(input.me.publicKey);
  return openSigningRequest(ctx.signing, {
    orgId: input.orgId,
    requestedBy: input.userId,
    purpose: 'freeze_account',
    dedupeKey: `account:stop:${input.userId}`,
    transactionBytes: await accountFreezeTx(ctx.chain, { sender: key.address, account: ctx.account, change: 'freeze_account', gas: await sponsor.gasFor() }),
    signer: { kind: 'single', userId: input.userId, publicKey: key.suiKey },
    gasMode: 'sponsored',
  });
}

/** Lifting it: the wallet's signers together, or any one owner before there is a wallet. */
export async function askToLift(ctx: WalletContext, db: DrizzleDb, input: { orgId: string; userId: string; account: AccountState; me: Owner | undefined }): Promise<Result> {
  const { account, me } = input;
  if (account.adminFrozen) return refuse(409, 'held_by_splashz', 'Splashz stopped this account. Your owners cannot lift that. Contact support.');
  if (!account.frozen) return refuse(409, 'not_stopped', 'The business account is not stopped.');
  const sponsor = ctx.signing.sponsor;
  if (!sponsor) return refuse(503, 'no_sponsor', 'Splashz cannot pay the network fee right now. Nothing was changed. Contact support.');
  if (account.wallet) {
    const current = await currentWalletMembers(ctx, db, input.orgId);
    if (!current.ok) return current;
    return openSigningRequest(ctx.signing, {
      orgId: input.orgId,
      requestedBy: input.userId,
      purpose: 'unfreeze_account',
      dedupeKey: 'account:lift',
      transactionBytes: await accountFreezeTx(ctx.chain, { sender: walletRegistration(current.members).address, account: ctx.account, change: 'unfreeze_account', gas: await sponsor.gasFor() }),
      signer: { kind: 'multisig', ...current.members },
      gasMode: 'sponsored',
    });
  }
  if (!me) return refuse(409, 'cannot_lift', NO_PASSKEY);
  if (!account.owners.includes(me.address)) return refuse(409, 'cannot_lift', NOT_ON_SUI);
  const key = passkeySuiKey(me.publicKey);
  return openSigningRequest(ctx.signing, {
    orgId: input.orgId,
    requestedBy: input.userId,
    purpose: 'unfreeze_account',
    dedupeKey: 'account:lift',
    transactionBytes: await accountFreezeTx(ctx.chain, { sender: key.address, account: ctx.account, change: 'unfreeze_account', gas: await sponsor.gasFor() }),
    signer: { kind: 'single', userId: input.userId, publicKey: key.suiKey },
    gasMode: 'sponsored',
  });
}
