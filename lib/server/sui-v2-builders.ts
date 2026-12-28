/**
 * v2 transaction builders: the PTBs the Business Splash Wallet signs.
 *
 * These replace, for v2 core, the v1 builders in lib/server/sui-settlement.ts
 * (createPaymentIntentOnSui, confirmComposedPaymentOnSui), which stay as they
 * are, marked V1 TESTNET ONLY, and refuse on mainnet. Every function here
 * calls a v2 `splash_core` entry point with the signature Phase 1 published
 * (move/splash_core/sources/business_account.move, payment_intent.move,
 * audit_anchor.move), and nothing else:
 *
 *   submitApplicationTx        business_account::submit_application  founder (opens the account)
 *   nominateWalletTx           business_account::nominate_wallet     founder
 *   registerWalletTx           business_account::register_wallet     the new multisig
 *   rotateWalletTx             business_account::rotate_wallet       the current wallet
 *   confirmWalletRotationTx    business_account::confirm_wallet_rotation  the new wallet
 *   cancelWalletRotationTx     business_account::cancel_wallet_rotation   the current wallet
 *   walletMembershipTx         add_owner / remove_owner / set_recovery_party, wallet-only
 *                              once a wallet is registered (Phase 1 R4)
 *   payFromWalletTx            create_for_wallet<T> -> redeem_funds<T> ->
 *                              confirm_from_business_wallet_balance<T> (max_fee,
 *                              FeeConfig, Registry; A1 §2.6) -> audit_anchor::anchor
 *                              -> delete_finalized, in one PTB the owners sign once.
 *                              When the address balance is short, the wallet's
 *                              USDC coins are gathered first (gatherUsdc)
 *   payOpenIntentFromWalletTx  the owners pay an intent a staff member opened
 *                              and shared
 *
 * Gas. A wallet holds no SUI. Every transaction here is sponsored: the gas
 * owner is Splash's sponsor (lib/server/wallet-sponsor.ts), paying from its
 * own address balance (no gas coin, so nothing in the PTB can touch one), with
 * a ValidDuring window and a nonce, which is what Sui requires of a
 * transaction with no owned gas input and which also bounds how long the
 * signed bytes stay valid on chain. The signers sign the whole TransactionData,
 * gas fields included, so they see that Splash pays and how much at most.
 *
 * Every builder is offline: shared objects are named with their initial
 * shared version, so the bytes are fixed when built and the same bytes are
 * shown, hashed, signed, simulated and submitted. Simulation before anyone
 * signs is the caller's job (lib/server/wallet-signing.ts refuses to open a
 * request whose bytes do not simulate).
 */
import { Transaction } from '@mysten/sui/transactions';
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';

import { MAX_GATHERED_COINS } from '@/lib/wallet/wallet-tx-describe';

export type SharedRef = { objectId: string; initialSharedVersion: string | number };

/** The v2 objects a wallet transaction names. */
export type V2Chain = {
  corePackageId: string;
  complianceConfig: SharedRef;
  feeConfig: SharedRef;
  registry: SharedRef;
  /** Native USDC on Sui (D6). */
  usdcType: string;
};

/** How the sponsor pays for a transaction (lib/server/wallet-sponsor.ts). */
export type SponsoredGas = {
  owner: string;
  price: bigint;
  budget: bigint;
  /** ValidDuring: the epoch it was built in and the next. */
  epoch: bigint;
  chain: string;
  nonce: number;
};

export class V2BuildError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'V2BuildError';
    this.code = code;
  }
}

/** A v2 intent kind (splash_core::fee_config). */
export const V2_KIND = Object.freeze({ SPLASH_BUSINESS: 0, WALLET: 1, EXCHANGE: 2, CROSS_CHAIN: 3, BANK_PAYOUT: 4 });
/** splash_core::payment_intent::MAX_INTENT_LIFETIME_MS, 30 days (D11). */
export const MAX_INTENT_LIFETIME_MS = 2_592_000_000n;

const fn = (chain: V2Chain, target: string) => `${normalizeSuiAddress(chain.corePackageId)}::${target}`;

function shared(tx: Transaction, ref: SharedRef, mutable: boolean) {
  return tx.sharedObjectRef({ objectId: ref.objectId, initialSharedVersion: ref.initialSharedVersion, mutable });
}

function bytes32(value: Uint8Array, what: string): Uint8Array {
  if (value.length !== 32) throw new V2BuildError(`${what} must be 32 bytes`, 'bad_commitment');
  return value;
}

function applyGas(tx: Transaction, sender: string, gas: SponsoredGas) {
  if (gas.budget <= 0n) throw new V2BuildError('a sponsored transaction needs a gas budget', 'bad_gas');
  tx.setSender(normalizeSuiAddress(sender));
  tx.setGasOwner(normalizeSuiAddress(gas.owner));
  tx.setGasPrice(gas.price);
  tx.setGasBudget(gas.budget);
  // The sponsor's address balance, never a gas coin: a PTB that cannot name
  // a gas coin cannot spend one.
  tx.setGasPayment([]);
  tx.setExpiration({
    ValidDuring: {
      minEpoch: String(gas.epoch),
      maxEpoch: String(gas.epoch + 1n),
      minTimestamp: null,
      maxTimestamp: null,
      chain: gas.chain,
      nonce: gas.nonce,
    },
  });
}

/** The same sponsored gas, for the spending-rule builders (lib/server/spend-rules-builders.ts). */
export const applySponsoredGas = applyGas;

async function build(tx: Transaction): Promise<Uint8Array> {
  return tx.build();
}

/**
 * The only two shapes an account application may carry. Anyone can read both
 * fields next to the business's wallet address, so neither may name the
 * company: the first is a salted commitment (lib/evidence/commitment.ts), the
 * second a random reference that means something only in Splash's database.
 */
export const REGISTRATION_REF = /^splash-registration:[0-9a-f]{64}$/;
export const KYB_REF = /^splash-ref:[0-9a-f]{32}$/;

/**
 * The business opens its account on Sui: `business_account::submit_application`
 * (ssm_number, kyb_cid, clock), which shares a new BusinessAccount whose
 * `owner` is the SENDER. Sender: the founder's own passkey address, so the
 * founder, and nobody at Splash, owns the account from its first moment.
 * Sponsored like every wallet transaction. Anything but the two shapes above
 * is refused here, a real registration number first of all.
 */
export function submitApplicationTx(
  chain: Pick<V2Chain, 'corePackageId'>,
  input: { founder: string; registrationRef: string; kybRef: string; gas: SponsoredGas },
): Promise<Uint8Array> {
  if (!REGISTRATION_REF.test(input.registrationRef)) throw new V2BuildError('the company reference must be a salted commitment, never the registration number', 'bad_application');
  if (!KYB_REF.test(input.kybRef)) throw new V2BuildError('the business check reference must be a random reference', 'bad_application');
  const tx = new Transaction();
  tx.moveCall({
    target: fn(chain as V2Chain, 'business_account::submit_application'),
    arguments: [tx.pure.string(input.registrationRef), tx.pure.string(input.kybRef), tx.object.clock()],
  });
  applyGas(tx, input.founder, input.gas);
  return build(tx);
}

/**
 * The founder names the wallet that may register (Phase 1 R2). Sender: the
 * founder. `addOwners` are wallet members whose own passkey address is not
 * yet an owner of the BusinessAccount: `register_wallet` refuses a member who
 * is not one (E_SIGNER_NOT_AN_OWNER), and before a wallet registers any owner
 * may add one, so the founder adds them in the same transaction.
 */
export function nominateWalletTx(
  chain: V2Chain,
  input: { founder: string; account: SharedRef; wallet: string; singleSigner: boolean; gas: SponsoredGas; addOwners?: readonly string[]; addBackups?: readonly string[] },
): Promise<Uint8Array> {
  const tx = new Transaction();
  membershipCalls(tx, chain, input.account, 'add_owner', input.addOwners);
  membershipCalls(tx, chain, input.account, 'add_backup_signer', input.addBackups);
  tx.moveCall({
    target: fn(chain, 'business_account::nominate_wallet'),
    arguments: [shared(tx, input.account, true), tx.pure.address(normalizeSuiAddress(input.wallet)), tx.pure.bool(input.singleSigner)],
  });
  applyGas(tx, input.founder, input.gas);
  return build(tx);
}

/** One membership command per address, each on the account. */
function membershipCalls(tx: Transaction, chain: V2Chain, account: SharedRef, change: 'add_owner' | 'remove_owner' | 'add_backup_signer' | 'remove_backup_signer', addresses: readonly string[] = []) {
  for (const address of addresses) {
    tx.moveCall({ target: fn(chain, `business_account::${change}`), arguments: [shared(tx, account, true), tx.pure.address(normalizeSuiAddress(address))] });
  }
}

type Members = { keys: Uint8Array[]; weights: number[]; threshold: number; singleSignerAck: boolean };

function membersArgs(tx: Transaction, m: Members) {
  if (m.keys.length !== m.weights.length || m.keys.length === 0) throw new V2BuildError('as many weights as keys, and at least one', 'bad_members');
  return [
    tx.pure.vector('vector<u8>', m.keys.map((k) => Array.from(k))),
    tx.pure.vector('u8', m.weights),
    tx.pure.u16(m.threshold),
    tx.pure.bool(m.singleSignerAck),
  ];
}

/** The new multisig registers itself. Sender: the multisig. */
export function registerWalletTx(
  chain: V2Chain,
  input: Members & { wallet: string; account: SharedRef; gas: SponsoredGas },
): Promise<Uint8Array> {
  const tx = new Transaction();
  tx.moveCall({
    target: fn(chain, 'business_account::register_wallet'),
    arguments: [shared(tx, input.account, true), shared(tx, chain.registry, true), ...membersArgs(tx, input)],
  });
  applyGas(tx, input.wallet, input.gas);
  return build(tx);
}

/**
 * Propose a new wallet. Sender: the current wallet. A new member who is not on
 * the account yet is named in the same transaction, just before.
 */
export function rotateWalletTx(
  chain: V2Chain,
  input: Members & { currentWallet: string; account: SharedRef; gas: SponsoredGas; addOwners?: readonly string[]; addBackups?: readonly string[] },
): Promise<Uint8Array> {
  const tx = new Transaction();
  membershipCalls(tx, chain, input.account, 'add_owner', input.addOwners);
  membershipCalls(tx, chain, input.account, 'add_backup_signer', input.addBackups);
  tx.moveCall({
    target: fn(chain, 'business_account::rotate_wallet'),
    arguments: [shared(tx, input.account, true), ...membersArgs(tx, input)],
  });
  applyGas(tx, input.currentWallet, input.gas);
  return build(tx);
}

/**
 * The proposed wallet takes over. Sender: the new wallet. The keys that are not
 * in it any more come off the account in the same transaction, just after: a lost
 * key is then an owner of nothing.
 */
export function confirmWalletRotationTx(
  chain: V2Chain,
  input: { newWallet: string; account: SharedRef; gas: SponsoredGas; removeOwners?: readonly string[]; removeBackups?: readonly string[] },
): Promise<Uint8Array> {
  const tx = new Transaction();
  tx.moveCall({
    target: fn(chain, 'business_account::confirm_wallet_rotation'),
    arguments: [shared(tx, input.account, true), shared(tx, chain.registry, true)],
  });
  membershipCalls(tx, chain, input.account, 'remove_owner', input.removeOwners);
  membershipCalls(tx, chain, input.account, 'remove_backup_signer', input.removeBackups);
  applyGas(tx, input.newWallet, input.gas);
  return build(tx);
}

/** Withdraw a rotation the new wallet has not confirmed. Sender: the current wallet. */
export function cancelWalletRotationTx(
  chain: V2Chain,
  input: { currentWallet: string; account: SharedRef; gas: SponsoredGas },
): Promise<Uint8Array> {
  const tx = new Transaction();
  tx.moveCall({ target: fn(chain, 'business_account::cancel_wallet_rotation'), arguments: [shared(tx, input.account, true)] });
  applyGas(tx, input.currentWallet, input.gas);
  return build(tx);
}

/** An owner's stop on the account (sender: that owner), or lifting it (sender: the wallet, or any owner before there is one). */
export function accountFreezeTx(
  chain: V2Chain,
  input: { sender: string; account: SharedRef; change: 'freeze_account' | 'unfreeze_account'; gas: SponsoredGas },
): Promise<Uint8Array> {
  const tx = new Transaction();
  tx.moveCall({ target: fn(chain, `business_account::${input.change}`), arguments: [shared(tx, input.account, true)] });
  applyGas(tx, input.sender, input.gas);
  return build(tx);
}

/** Owner membership, wallet-only once a wallet is registered. Sender: the wallet. */
export function walletMembershipTx(
  chain: V2Chain,
  input: { wallet: string; account: SharedRef; change: 'add_owner' | 'remove_owner' | 'set_recovery_party'; address: string; gas: SponsoredGas },
): Promise<Uint8Array> {
  const tx = new Transaction();
  tx.moveCall({
    target: fn(chain, `business_account::${input.change}`),
    arguments: [shared(tx, input.account, true), tx.pure.address(normalizeSuiAddress(input.address))],
  });
  applyGas(tx, input.wallet, input.gas);
  return build(tx);
}

export type WalletPayment = {
  wallet: string;
  account: SharedRef;
  /** 32 bytes: the commitment over the business's payment id (idempotency). */
  paymentRef: Uint8Array;
  recipient: string;
  /** 32 bytes on a bank payout, empty otherwise. */
  beneficiaryRef: Uint8Array;
  amountMinor: bigint;
  targetCurrency: string;
  fxRateUsdLocal: bigint;
  commitment: Uint8Array;
  kind: number;
  railCommitment: Uint8Array;
  expiresAtMs: bigint;
  /** The Splash fee the signer was shown (A1 §2.6). The chain charges at most this. */
  maxFeeMinor: bigint;
  /** The quote's expiry: the chain refuses the payment from then on. */
  settleByMs: bigint;
  /** The audit bundle the receipt anchors. */
  contentHash: Uint8Array;
  walrusBlobId: Uint8Array;
  gas: SponsoredGas;
};

function paymentChecks(p: Pick<WalletPayment, 'amountMinor' | 'maxFeeMinor' | 'settleByMs' | 'expiresAtMs' | 'kind' | 'beneficiaryRef' | 'contentHash' | 'walrusBlobId'>) {
  if (p.amountMinor <= 0n) throw new V2BuildError('the amount must be above zero', 'bad_amount');
  if (p.maxFeeMinor < 0n) throw new V2BuildError('the maximum fee cannot be negative', 'bad_fee');
  if (p.amountMinor + p.maxFeeMinor > 18_446_744_073_709_551_615n) throw new V2BuildError('the amount is out of range', 'bad_amount');
  if (p.settleByMs > p.expiresAtMs) throw new V2BuildError('the quote cannot outlive the intent', 'bad_deadline');
  if (p.kind === V2_KIND.CROSS_CHAIN) {
    throw new V2BuildError('a cross-chain payment is paid through a bridge adapter, which is not registered yet', 'cross_chain_not_built');
  }
  if (p.kind < 0 || p.kind > V2_KIND.BANK_PAYOUT) throw new V2BuildError('unknown intent kind', 'bad_kind');
  if (p.kind === V2_KIND.BANK_PAYOUT) bytes32(p.beneficiaryRef, 'a bank payout beneficiary reference');
  if (p.contentHash.length === 0 || p.walrusBlobId.length === 0) throw new V2BuildError('the receipt needs its audit bundle', 'no_audit_bundle');
}

/** Where a wallet's USDC is, as the caller read it: its coin objects, and its address balance. */
export type UsdcSources = { coins: Array<OwnedCoinRef & { balanceMinor: bigint }>; addressBalanceMinor: bigint };

/**
 * Exactly `needMinor` of the wallet's own USDC, as one balance, and what to do
 * with the rest. The one place coins are gathered: a payment and a transfer
 * out both use it.
 *
 * The address balance gives it when it holds enough, and there is no rest.
 * Otherwise the wallet's USDC coin objects are gathered with it (a top-up from
 * an ordinary Sui wallet arrives as a coin) and exactly `needMinor` is split
 * off. `keepRest`, called once the money has been used, puts what is left into
 * the wallet's own address balance; when nothing is left the empty rest is
 * destroyed, which fails on chain if it is not empty.
 */
function gatherUsdc(tx: Transaction, T: string, input: UsdcSources & { wallet: string; needMinor: bigint }) {
  const redeem = (amount: bigint) =>
    tx.moveCall({ target: '0x2::balance::redeem_funds', typeArguments: [T], arguments: [tx.withdrawal({ amount, type: T })] })[0];
  if (input.addressBalanceMinor >= input.needMinor) return { funds: redeem(input.needMinor), keepRest: () => undefined };
  const inCoins = input.coins.reduce((sum, c) => sum + c.balanceMinor, 0n);
  const short = input.needMinor > inCoins ? input.needMinor - inCoins : 0n;
  if (short > (input.addressBalanceMinor > 0n ? input.addressBalanceMinor : 0n)) throw new V2BuildError('the wallet does not hold enough USDC for this', 'insufficient_balance');
  if (input.coins.length > MAX_GATHERED_COINS) throw new V2BuildError(`one transaction gathers at most ${MAX_GATHERED_COINS} coins`, 'too_many_coins');
  const [first, ...rest] = input.coins.map((c) => tx.objectRef({ objectId: c.objectId, version: c.version, digest: c.digest }));
  if (rest.length > 0) tx.mergeCoins(first, rest);
  const [balance] = tx.moveCall({ target: '0x2::coin::into_balance', typeArguments: [T], arguments: [first] });
  if (short > 0n) tx.moveCall({ target: '0x2::balance::join', typeArguments: [T], arguments: [balance, redeem(short)] });
  const [funds] = tx.moveCall({ target: '0x2::balance::split', typeArguments: [T], arguments: [balance, tx.pure.u64(input.needMinor)] });
  const keepRest = () => {
    if (inCoins + short === input.needMinor) tx.moveCall({ target: '0x2::balance::destroy_zero', typeArguments: [T], arguments: [balance] });
    else tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [T], arguments: [balance, tx.pure.address(normalizeSuiAddress(input.wallet))] });
  };
  return { funds, keepRest };
}

/**
 * Open, pay and anchor an intent from the business wallet in one PTB.
 *
 * The wallet withdraws exactly principal + max_fee from its own address
 * balance; the chain sends the principal to the recipient, the fee to
 * FeeConfig's recipient, and any unused fee back to the wallet (A1 §2.6).
 *
 * With `from`, an address balance that is short of that is made up from the
 * wallet's USDC coins in the same transaction (gatherUsdc); when it is enough,
 * the bytes are the same as without it.
 */
export function payFromWalletTx(chain: V2Chain, p: WalletPayment, from?: UsdcSources): Promise<Uint8Array> {
  paymentChecks(p);
  const tx = new Transaction();
  addWalletPayment(tx, chain, p, sharedRefs(tx), from ? { ...from, wallet: p.wallet } : undefined);
  applyGas(tx, p.wallet, p.gas);
  return build(tx);
}

/** One input per shared object, however many payments use it. */
function sharedRefs(tx: Transaction) {
  const seen = new Map<string, ReturnType<Transaction['sharedObjectRef']>>();
  return (ref: SharedRef, mutable: boolean) => {
    const key = `${normalizeSuiAddress(ref.objectId)}:${mutable}`;
    let input = seen.get(key);
    if (!input) {
      input = shared(tx, ref, mutable);
      seen.set(key, input);
    }
    return input;
  };
}

/**
 * The commands of one payment: withdraw, open, pay, anchor, delete. Shared by
 * one payment and a batch. Only a single payment names `from`, and only then
 * may the withdrawal be made up from the wallet's coins.
 */
function addWalletPayment(tx: Transaction, chain: V2Chain, p: Omit<WalletPayment, 'gas' | 'wallet'>, ref: ReturnType<typeof sharedRefs>, from?: UsdcSources & { wallet: string }) {
  const T = normalizeStructTag(chain.usdcType);
  const account = ref(p.account, true);
  const clock = tx.object.clock();
  const needMinor = p.amountMinor + p.maxFeeMinor;
  const { funds, keepRest } = gatherUsdc(tx, T, from ? { ...from, needMinor } : { wallet: '', coins: [], addressBalanceMinor: needMinor, needMinor });
  const [intent] = tx.moveCall({
    target: fn(chain, 'payment_intent::create_for_wallet'),
    typeArguments: [T],
    arguments: [
      account,
      ref(chain.complianceConfig, false),
      tx.pure.vector('u8', Array.from(bytes32(p.paymentRef, 'the payment reference'))),
      tx.pure.address(normalizeSuiAddress(p.recipient)),
      tx.pure.vector('u8', Array.from(p.beneficiaryRef)),
      tx.pure.u64(p.amountMinor),
      tx.pure.string(p.targetCurrency),
      tx.pure.u64(p.fxRateUsdLocal),
      tx.pure.vector('u8', Array.from(bytes32(p.commitment, 'the commitment'))),
      tx.pure.u8(p.kind),
      tx.pure.vector('u8', Array.from(bytes32(p.railCommitment, 'the rail commitment'))),
      tx.pure.u64(p.expiresAtMs),
      clock,
    ],
  });
  const [receipt] = tx.moveCall({
    target: fn(chain, 'payment_intent::confirm_from_business_wallet_balance'),
    typeArguments: [T],
    arguments: [
      intent,
      account,
      ref(chain.complianceConfig, false),
      ref(chain.feeConfig, false),
      ref(chain.registry, false),
      funds,
      tx.pure.u64(p.maxFeeMinor),
      tx.pure.u64(p.settleByMs),
      clock,
    ],
  });
  tx.moveCall({
    target: fn(chain, 'audit_anchor::anchor'),
    arguments: [receipt, tx.pure.vector('u8', Array.from(p.contentHash)), tx.pure.vector('u8', Array.from(p.walrusBlobId)), clock],
  });
  tx.moveCall({ target: fn(chain, 'payment_intent::delete_finalized'), arguments: [intent] });
  keepRest();
}

/**
 * Most payments one batch transaction carries (v2 brief 5.6). The chain bounds
 * a transaction's commands and inputs; each payment here is five commands, so
 * this keeps a batch well inside them. Whether a full batch fits the
 * protocol's per-transaction limits is still to be dry-run on testnet
 * (docs/v2/phase3-batch.md); until then the cap is conservative.
 */
export const MAX_BATCH_PAYMENTS = 20;

/**
 * Every payment of a batch in ONE transaction (v2 brief 5.6): the owners sign
 * once for the whole batch. Each payment is exactly the one-payment shape
 * (withdraw, open, pay, anchor, delete), in the order of the rows, so the
 * transaction is atomic: all of them are paid, or none. Each carries its own
 * payment reference (its own intent, once), its own fee bound, and the batch's
 * one sealed audit bundle. A bank payout and a cross-chain payment are never
 * in a batch.
 */
export function payBatchFromWalletTx(
  chain: V2Chain,
  b: { wallet: string; account: SharedRef; payments: Array<Omit<WalletPayment, 'wallet' | 'account' | 'gas'>>; gas: SponsoredGas },
): Promise<Uint8Array> {
  if (b.payments.length === 0) throw new V2BuildError('a batch pays at least one recipient', 'empty_batch');
  if (b.payments.length > MAX_BATCH_PAYMENTS) throw new V2BuildError(`a batch pays at most ${MAX_BATCH_PAYMENTS} recipients`, 'batch_too_large');
  const refs = new Set<string>();
  for (const p of b.payments) {
    paymentChecks(p);
    if (p.kind === V2_KIND.BANK_PAYOUT) throw new V2BuildError('a bank payout is not part of a batch', 'bank_payout_not_in_batch');
    const key = Buffer.from(p.paymentRef).toString('hex');
    if (refs.has(key)) throw new V2BuildError('two payments in one batch carry the same payment reference', 'duplicate_payment_ref');
    refs.add(key);
  }
  const tx = new Transaction();
  const ref = sharedRefs(tx);
  for (const p of b.payments) addWalletPayment(tx, chain, { ...p, account: b.account }, ref);
  applyGas(tx, b.wallet, b.gas);
  return build(tx);
}

/**
 * The owners pay an intent that already exists (a staff member opened and
 * shared it, or the wallet shared it for later). `amountMinor` must be the
 * intent's principal, read from the chain by the caller; the withdrawal is
 * principal + max_fee.
 */
export function payOpenIntentFromWalletTx(
  chain: V2Chain,
  p: { wallet: string; account: SharedRef; intent: SharedRef; amountMinor: bigint; maxFeeMinor: bigint; settleByMs: bigint; contentHash: Uint8Array; walrusBlobId: Uint8Array; gas: SponsoredGas },
): Promise<Uint8Array> {
  if (p.amountMinor <= 0n || p.maxFeeMinor < 0n) throw new V2BuildError('the amount must be above zero', 'bad_amount');
  if (p.contentHash.length === 0 || p.walrusBlobId.length === 0) throw new V2BuildError('the receipt needs its audit bundle', 'no_audit_bundle');
  const T = normalizeStructTag(chain.usdcType);
  const tx = new Transaction();
  const clock = tx.object.clock();
  const [funds] = tx.moveCall({
    target: '0x2::balance::redeem_funds',
    typeArguments: [T],
    arguments: [tx.withdrawal({ amount: p.amountMinor + p.maxFeeMinor, type: T })],
  });
  const [receipt] = tx.moveCall({
    target: fn(chain, 'payment_intent::confirm_from_business_wallet_balance'),
    typeArguments: [T],
    arguments: [
      shared(tx, p.intent, true),
      shared(tx, p.account, true),
      shared(tx, chain.complianceConfig, false),
      shared(tx, chain.feeConfig, false),
      shared(tx, chain.registry, false),
      funds,
      tx.pure.u64(p.maxFeeMinor),
      tx.pure.u64(p.settleByMs),
      clock,
    ],
  });
  tx.moveCall({
    target: fn(chain, 'audit_anchor::anchor'),
    arguments: [receipt, tx.pure.vector('u8', Array.from(p.contentHash)), tx.pure.vector('u8', Array.from(p.walrusBlobId)), clock],
  });
  applyGas(tx, p.wallet, p.gas);
  return build(tx);
}

/** A kept coin sold for USDC on its DeepBook pool, from the business wallet. */
export type HeldConversionTx = {
  wallet: string;
  /** DeepBook v3's package (Mysten's SDK `mainnetPackageIds.DEEPBOOK_PACKAGE_ID`). */
  deepbookPackageId: string;
  /** The pool, shared, with its initial shared version read from the chain. */
  pool: SharedRef;
  baseType: string;
  quoteType: string;
  deepType: string;
  amountInMinor: bigint;
  /** The minimum the owner accepted: the swap reverts below it. */
  minOutMinor: bigint;
  gas: SponsoredGas;
};

const U64_MAX = 18_446_744_073_709_551_615n;

/**
 * Sell a kept coin for USDC on DeepBook (Sky, 20 Dec 2026), signed by the
 * wallet's quorum, gas paid by the sponsor. Nine commands, each fixed
 * (lib/wallet/wallet-tx-describe.ts reads them back strictly):
 *
 *   balance::redeem_funds<Base>         exactly the amount, from the wallet's address balance
 *   coin::from_balance<Base>            the coin sold
 *   coin::zero<DEEP>                    no DEEP: DeepBook takes its fee in the coin sold
 *   pool::swap_exact_base_for_quote     the pinned pool; reverts below min_quote_out
 *   coin::into_balance + send_funds     whatever is unsold, back to the wallet
 *   coin::into_balance + send_funds     the USDC bought, to the wallet
 *   coin::destroy_zero<DEEP>            the fee coin comes back empty, or the transaction fails
 *
 * No coin object leaves the transaction except into the wallet's own address
 * balance, and nothing is transferred to anyone else.
 */
export function heldConversionTx(p: HeldConversionTx): Promise<Uint8Array> {
  if (p.amountInMinor <= 0n || p.amountInMinor > U64_MAX) throw new V2BuildError('the amount to convert must be above zero', 'bad_amount');
  if (p.minOutMinor <= 0n || p.minOutMinor > U64_MAX) throw new V2BuildError('a conversion needs a minimum above zero', 'bad_minimum');
  const B = normalizeStructTag(p.baseType);
  const Q = normalizeStructTag(p.quoteType);
  const D = normalizeStructTag(p.deepType);
  if (B === Q || B === D || Q === D) throw new V2BuildError('a conversion sells one coin for another', 'bad_conversion');
  const wallet = normalizeSuiAddress(p.wallet);
  const tx = new Transaction();
  const [sold] = tx.moveCall({ target: '0x2::balance::redeem_funds', typeArguments: [B], arguments: [tx.withdrawal({ amount: p.amountInMinor, type: B })] });
  const [coinIn] = tx.moveCall({ target: '0x2::coin::from_balance', typeArguments: [B], arguments: [sold] });
  const [noDeep] = tx.moveCall({ target: '0x2::coin::zero', typeArguments: [D], arguments: [] });
  const [unsold, bought, deepBack] = tx.moveCall({
    target: `${normalizeSuiAddress(p.deepbookPackageId)}::pool::swap_exact_base_for_quote`,
    typeArguments: [B, Q],
    arguments: [shared(tx, p.pool, true), coinIn, noDeep, tx.pure.u64(p.minOutMinor), tx.object.clock()],
  });
  const [unsoldBalance] = tx.moveCall({ target: '0x2::coin::into_balance', typeArguments: [B], arguments: [unsold] });
  tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [B], arguments: [unsoldBalance, tx.pure.address(wallet)] });
  const [boughtBalance] = tx.moveCall({ target: '0x2::coin::into_balance', typeArguments: [Q], arguments: [bought] });
  tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [Q], arguments: [boughtBalance, tx.pure.address(wallet)] });
  tx.moveCall({ target: '0x2::coin::destroy_zero', typeArguments: [D], arguments: [deepBack] });
  applyGas(tx, wallet, p.gas);
  return build(tx);
}

export type OwnedCoinRef = { objectId: string; version: string | number; digest: string };

/**
 * A member moves their own USDC to the business wallet (migration from the
 * per-person passkey wallets; Sky's decision: a plain signed transfer).
 *
 * Every USDC coin object the member holds and, separately, what sits in their
 * address balance are gathered into one balance and sent with
 * `0x2::balance::send_funds`, which is all the transaction does. Gasless by
 * default (Sui's stablecoin lane: gas price 0, budget 0, no gas coin; moving
 * everything satisfies its "use the entire balance" rule); with `sponsor`, the
 * sponsor pays gas from its address balance instead (STABLECOIN_GASLESS=off).
 * Sender: the member.
 */
export function memberToWalletTransferTx(input: {
  member: string;
  wallet: string;
  usdcType: string;
  coins: OwnedCoinRef[];
  addressBalanceMinor: bigint;
  validity: { epoch: bigint; chain: string; nonce: number };
  sponsor?: SponsoredGas;
}): Promise<Uint8Array> {
  if (input.coins.length === 0 && input.addressBalanceMinor <= 0n) throw new V2BuildError('there is no USDC to move', 'nothing_to_move');
  const T = normalizeStructTag(input.usdcType);
  const tx = new Transaction();
  type Result = ReturnType<Transaction['moveCall']>[number];
  let balance: Result | null = null;
  if (input.coins.length > 0) {
    const [first, ...rest] = input.coins.map((c) => tx.objectRef(c));
    if (rest.length > 0) tx.mergeCoins(first, rest);
    [balance] = tx.moveCall({ target: '0x2::coin::into_balance', typeArguments: [T], arguments: [first] });
  }
  if (input.addressBalanceMinor > 0n) {
    const [redeemed] = tx.moveCall({
      target: '0x2::balance::redeem_funds',
      typeArguments: [T],
      arguments: [tx.withdrawal({ amount: input.addressBalanceMinor, type: T })],
    });
    if (balance) tx.moveCall({ target: '0x2::balance::join', typeArguments: [T], arguments: [balance, redeemed] });
    else balance = redeemed;
  }
  tx.moveCall({
    target: '0x2::balance::send_funds',
    typeArguments: [T],
    arguments: [balance as Result, tx.pure.address(normalizeSuiAddress(input.wallet))],
  });
  if (input.sponsor) {
    applyGas(tx, input.member, input.sponsor);
  } else {
    tx.setSender(normalizeSuiAddress(input.member));
    tx.setGasPrice(0);
    tx.setGasBudget(0);
    tx.setGasPayment([]);
    tx.setExpiration({
      ValidDuring: {
        minEpoch: String(input.validity.epoch),
        maxEpoch: String(input.validity.epoch + 1n),
        minTimestamp: null,
        maxTimestamp: null,
        chain: input.validity.chain,
        nonce: input.validity.nonce,
      },
    });
  }
  return build(tx);
}

/**
 * An exact amount of the business wallet's own USDC to one address (saved
 * wallets, 0106: a withdrawal to the business's own saved wallet, or a held
 * deposit going back to where it came from). Sponsored gas.
 *
 * The address balance pays it when it holds enough; otherwise the wallet's
 * USDC coins are gathered with it, exactly `amountMinor` is sent, and what is
 * left goes to the wallet's own address balance (gatherUsdc).
 */
export function walletTransferOutTx(input: {
  wallet: string;
  recipient: string;
  usdcType: string;
  amountMinor: bigint;
  coins: Array<OwnedCoinRef & { balanceMinor: bigint }>;
  addressBalanceMinor: bigint;
  sponsor: SponsoredGas;
}): Promise<Uint8Array> {
  if (input.amountMinor <= 0n) throw new V2BuildError('the amount must be above zero', 'bad_amount');
  const wallet = normalizeSuiAddress(input.wallet);
  const recipient = normalizeSuiAddress(input.recipient);
  if (wallet === recipient) throw new V2BuildError('this is the business wallet itself', 'same_wallet');
  const T = normalizeStructTag(input.usdcType);
  const tx = new Transaction();
  const { funds, keepRest } = gatherUsdc(tx, T, { wallet, needMinor: input.amountMinor, coins: input.coins, addressBalanceMinor: input.addressBalanceMinor });
  tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [T], arguments: [funds, tx.pure.address(recipient)] });
  keepRest();
  applyGas(tx, wallet, input.sponsor);
  return build(tx);
}

/**
 * The v2 objects from the environment, or why they are not usable. Every id
 * must be set; nothing falls back to the v1 package. The initial shared
 * versions are read from the chain by the caller (they never change).
 */
export function v2ObjectIdsFromEnv(env: NodeJS.ProcessEnv = process.env):
  | { ok: true; ids: { corePackageId: string; complianceConfigId: string; feeConfigId: string; registryId: string } }
  | { ok: false; reason: string } {
  const pick = (key: 'SPLASH_CORE_PACKAGE_ID' | 'SPLASH_COMPLIANCE_CONFIG_ID' | 'SPLASH_FEE_CONFIG_ID' | 'SPLASH_ADDRESS_REGISTRY_ID') => (env[key] ?? '').trim();
  const corePackageId = pick('SPLASH_CORE_PACKAGE_ID');
  const complianceConfigId = pick('SPLASH_COMPLIANCE_CONFIG_ID');
  const feeConfigId = pick('SPLASH_FEE_CONFIG_ID');
  const registryId = pick('SPLASH_ADDRESS_REGISTRY_ID');
  const missing = Object.entries({
    SPLASH_CORE_PACKAGE_ID: corePackageId,
    SPLASH_COMPLIANCE_CONFIG_ID: complianceConfigId,
    SPLASH_FEE_CONFIG_ID: feeConfigId,
    SPLASH_ADDRESS_REGISTRY_ID: registryId,
  })
    .filter(([, v]) => !/^0x[0-9a-fA-F]{64}$/.test(v))
    .map(([k]) => k);
  if (missing.length > 0) return { ok: false, reason: `the v2 wallet needs ${missing.join(', ')} (0x + 64 hex each)` };
  return { ok: true, ids: { corePackageId, complianceConfigId, feeConfigId, registryId } };
}
