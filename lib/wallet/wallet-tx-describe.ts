/**
 * What a Business Splash Wallet transaction does, read from its bytes.
 *
 * Review item B10: "a signer cannot be tricked into signing a different PTB
 * than the one displayed (show and hash the exact bytes); the approver's
 * screen shows payee, amount, asset and rate from the PTB, not from client
 * state." This is that reader. It takes the exact BCS `TransactionData` a
 * signer is asked to sign and returns what it does, decoded from the bytes
 * alone, with the digest the chain will give it. The server stores and sends
 * the description it computed, and a signer's device can run the same
 * function on the bytes it received and compare. Nothing a client sends is an
 * input here.
 *
 * It is also a refusal. It knows a short list of commands: the v2
 * `splash_core` wallet and payment calls, `0x2::balance::redeem_funds` and
 * `0x2::balance::send_funds`. Anything else (another package, any
 * `0x2::address_alias` call, Publish, Upgrade, TransferObjects, SplitCoins,
 * MakeMoveVec), any use of the gas coin, any withdrawal from the sponsor's
 * address balance, and any object argument that is not the expected account,
 * a config, or the one existing intent whose fields the server read from the
 * chain (`expect.openIntent`) is refused with WalletTxRefused. MergeCoins is
 * allowed only over the sender's own coins (a migration transfer). A wallet
 * signer is shown every command, and there is nothing it could be shown that
 * this reader does not understand.
 *
 * Spending rules (v2 §4.2), only when `expect.spendPackageId` and
 * `expect.policyRegistryId` are set: splash_spend's `create_policy`, the
 * policy's wallet-only mutators, `accept` and `approve_payout`, and from the
 * framework `allowance::{periodic_rate_limit, monthly_rate_limit,
 * propose_for_app, revoke}` and `0x1::option::some<RateLimit>`. A proposal
 * must be bound to Splash's SPLASH_SPEND, draw USDC, be accepted in the same
 * transaction under the policy its name names; a policy, allowance or cap
 * must be one the server read as this business's (`expect.spend`). Never
 * `rotate_spender`, `issue` or any spend.
 *
 * A payment under a rule (v2 §4.2), only when `expect.staffPay` is set:
 * `splash_spend::create_intent`, `0x1::option::none<PayoutApproval>` (no
 * second approval: the payment is inside the rule), and `splash_spend::
 * pay_intent` drawing on the one allowance the server read as this person's,
 * through a withdrawal from that allowance. An allowance withdrawal anywhere
 * else (`redeem_funds`, a send) is refused.
 *
 * `allowance::new` (a plain allowance no app polices) only for subscription
 * billing (A1 §6), only when the server set `expect.billing`: USDC, named
 * `splash-billing:…`, to exactly the configured finance multisig, with an
 * end of term and a monthly rate limit made in the same transaction; and a
 * billing allowance is revoked only if the server read it as this wallet's.
 * Without `expect.billing` it is refused as before.
 *
 * Converting a kept coin to USDC (Sky, 20 Dec 2026), only when the server set
 * `expect.deepbookSwap`: exactly nine commands in a fixed order and nothing
 * else. The wallet takes the approved amount of the coin from its own address
 * balance (`0x2::balance::redeem_funds`), makes it a coin (`coin::from_balance`)
 * with an empty DEEP coin (`coin::zero`: DeepBook then takes its fee in the coin
 * sold), sells it on the one pinned pool with Mysten's DeepBook v3
 * `pool::swap_exact_base_for_quote<Base, USDC>` at the approved minimum, sends
 * the USDC and any unsold remainder back to itself (`coin::into_balance`,
 * `balance::send_funds` to the sender and nobody else), and destroys the DEEP
 * coin, which must come back empty (`coin::destroy_zero`). The package, the
 * pool, both coin types, the amount, the minimum and the recipient must be the
 * ones the server read and the owner accepted; every input is used exactly
 * once. Without `expect.deepbookSwap` any DeepBook call is refused as before.
 *
 * A payment made up from the wallet's USDC coins (27 Dec 2026): a top-up from
 * an ordinary Sui wallet arrives as coin objects, and a payment is paid from a
 * balance. Only one exact shape is understood: an optional MergeCoins over the
 * sender's coins, `coin::into_balance`, an optional `redeem_funds` joined in,
 * one `balance::split` of exactly the principal plus the fee bound, the four
 * payment commands paid with that split, and last the rest back to the sender
 * (`balance::send_funds`) or destroyed empty (`balance::destroy_zero`). Every
 * coin must be one the server read as this wallet's own USDC
 * (`expect.usdcCoins`), and every input is used. It reads as the plain payment
 * it is: one `withdraw` of that amount (with `fromCoins`), then the payment.
 *
 * The address-alias rule is Phase 0 finding 6 (docs/v2/phase1-move-design.md
 * §1): if a wallet's quorum ever signed `0x2::address_alias::enable`, one
 * aliased key could then send as the whole multisig, and Move cannot see it.
 */
import { bcs } from '@mysten/sui/bcs';
import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64, normalizeStructTag, normalizeSuiAddress, toHex } from '@mysten/sui/utils';
import { blake2b } from '@noble/hashes/blake2.js';

export class WalletTxRefused extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'WalletTxRefused';
    this.code = code;
  }
}

/** The ids a wallet transaction may touch. */
export type WalletTxExpectations = {
  corePackageId: string;
  /** The BusinessAccount of the org the request belongs to. */
  accountId: string;
  complianceConfigId?: string;
  feeConfigId?: string;
  registryId?: string;
  /** Native USDC's type: the only asset a payment may move (D6). */
  usdcType?: string;
  /**
   * The one existing intent a transaction may pay, as the server read it
   * from the chain before building the bytes. A shared intent object is
   * refused unless it is this one: the bytes name only the object, so what
   * the signer is shown (payee, principal, rate, expiry) has to come from the
   * intent itself, read by the server, bound to its id here, and stored with
   * the request.
   */
  openIntent?: OpenIntentExpectation;
  /** splash_spend's package (v2 §4.2). Without it, no spending-rule command is understood. */
  spendPackageId?: string;
  /** splash_spend's `PolicyRegistry`, shared at its publish. */
  policyRegistryId?: string;
  /**
   * The spending-rule objects of this org a transaction may touch, as the
   * server read them from the chain before building the bytes: its
   * `SpendPolicy` ids (the current one, and an old one being cleaned up after
   * a rotation), and the allowances and caps its wallet holds. Any other
   * policy, allowance or cap is refused.
   */
  spend?: { policyIds: string[]; allowanceIds?: string[]; capIds?: string[] };
  /**
   * A staff member's payment under their own rule (v2 §4.2, decision D2),
   * only when the server set it from what it read on chain: this business's
   * current policy, the one allowance that is this person's rule, and the
   * wallet that funds it. Only then are `splash_spend::create_intent` and
   * `pay_intent` understood, and a withdrawal from that allowance (and no
   * other) is allowed, and only as the argument of `pay_intent`.
   */
  staffPay?: { policyId: string; allowanceId: string; funder: string };
  /**
   * Subscription billing (A1 §6; FEATURE_SUBSCRIPTION_BILLING, off), only
   * when the server set it: the Splash finance multisig, the one spender a
   * plain `allowance::new` may name, and the billing allowances and caps the
   * wallet holds (the only ones a billing revoke may touch). Without it,
   * `allowance::new` is refused as before.
   */
  billing?: { financeAddress: string; allowanceIds?: string[]; capIds?: string[] };
  /**
   * Converting a kept coin to USDC on DeepBook, only when the server set it
   * from the quote an owner accepted. Then the transaction must be exactly
   * that swap (see the header) and nothing else.
   */
  deepbookSwap?: DeepbookSwapExpectation;
  /**
   * The ids of the wallet's own USDC coin objects a payment may gather, as the
   * server listed them from the chain (by owner and coin type) before building
   * the bytes: the bytes name only an object. Without it, or for any other
   * coin, a payment made up from coins is refused.
   */
  usdcCoins?: string[];
};

/** Coin objects one transaction gathers, at most. Well inside Sui's input limits. */
export const MAX_GATHERED_COINS = 250;

/** The one DeepBook swap a conversion may be. JSON-safe: it is stored with the request. */
export type DeepbookSwapExpectation = {
  /** DeepBook v3's package (`mainnetPackageIds.DEEPBOOK_PACKAGE_ID`). */
  packageId: string;
  /** The pool, checked against Mysten's DeepBook v3 SDK and indexer. */
  poolId: string;
  baseType: string;
  quoteType: string;
  /** DEEP's coin type: the fee coin, passed empty and destroyed empty. */
  deepType: string;
  /** Shown to the signer; the types above are what is checked. */
  baseSymbol: string;
  quoteSymbol: string;
  /** Minor units, as strings. */
  amountInMinor: string;
  minOutMinor: string;
  /** The business wallet: the sender, and the only recipient. */
  wallet: string;
};

/** A recurring cap as a rule's allowance carries it. */
export type DescribedRateLimit = { window: { kind: 'periodic'; periodMs: string } | { kind: 'calendar'; months: number }; limitMinor: string };

/** An existing intent's fields, read from the chain (payment_intent::PaymentIntent). */
export type OpenIntentExpectation = {
  intentId: string;
  recipient: string;
  amountMinor: string;
  kind: number;
  targetCurrency: string;
  fxRateUsdLocal: string;
  expiresAtMs: string;
  /** The intent's settlement asset, a full type tag. */
  asset: string;
};

type Arg =
  | { kind: 'pure'; bytes: Uint8Array }
  | { kind: 'object'; objectId: string; mutable: boolean | null; owned: boolean }
  | { kind: 'withdrawal'; amount: bigint; type: string; from: string; allowance?: string; funder?: string }
  | { kind: 'result'; command: number }
  | { kind: 'gas' };

export type WalletAction =
  /** The sender opens a new business account on Sui and becomes its owner (`business_account::submit_application`). */
  | { type: 'submit_application'; registrationRef: string; kybRef: string }
  | { type: 'nominate_wallet'; wallet: string; singleSigner: boolean }
  | { type: 'register_wallet'; wallet: string; threshold: number; members: Array<{ address: string; weight: number }>; singleSignerAck: boolean }
  | { type: 'rotate_wallet'; newWallet: string; threshold: number; members: Array<{ address: string; weight: number }>; singleSignerAck: boolean }
  | { type: 'confirm_wallet_rotation' }
  | { type: 'cancel_wallet_rotation' }
  /** An owner's stop on the account, and lifting it. */
  | { type: 'freeze_account' | 'unfreeze_account' }
  | { type: 'add_owner' | 'remove_owner' | 'set_recovery_party'; address: string }
  /** A backup key (an owner's spare, or one somebody else keeps) named on the account, or taken off it. */
  | { type: 'add_backup_signer' | 'remove_backup_signer'; address: string }
  /**
   * An exact amount of the wallet's own USDC, taken for what follows. With
   * `fromCoins`, it is made up from that many of the wallet's coins (and its
   * address balance where that was needed), and the rest went back to the wallet.
   */
  | { type: 'withdraw'; asset: string; amountMinor: string; fromCoins?: number }
  /** The sender's own coin objects merged into one (a migration transfer). */
  | { type: 'merge_coins'; coins: number }
  /** One of the sender's coins (or the merged coin) turned into a balance. */
  | { type: 'coin_to_balance'; asset: string }
  | { type: 'join_balance'; asset: string }
  /** An exact amount taken out of a balance gathered above. What is left goes back to the sender, or is nothing. */
  | { type: 'split_balance'; asset: string; amountMinor: string }
  /** The rest of a balance that was split to the last unit: it must be zero, or the transaction fails. */
  | { type: 'discard_empty_balance'; asset: string }
  /** `amountMinor` is known from the bytes only when the balance is one
   *  withdrawal; from coins it is what the simulation showed. */
  | { type: 'send_funds'; asset: string; recipient: string; amountMinor: string | null }
  | {
      type: 'open_intent';
      asset: string;
      recipient: string;
      amountMinor: string;
      kind: number;
      targetCurrency: string;
      fxRateUsdLocal: string;
      beneficiaryRef: string;
      expiresAtMs: string;
      /** Opened by a staff member under their rule (`splash_spend::create_intent`), on this policy. */
      underRule?: { policy: string };
      /**
       * Under a rule only: the payment reference (32 bytes, hex without 0x) and the commitment (hex without 0x) the bytes carry,
       * so the signing gate can compare them with the message kept for the payment instead of taking its word for it.
       */
      paymentRef?: string;
      commitment?: string;
    }
  | {
      type: 'pay_intent';
      asset: string;
      maxFeeMinor: string;
      settleByMs: string;
      /** The withdrawal command that funds it; -1 when it is paid under an allowance (`underRule`). */
      paysFromCommand: number;
      intentFromCommand: number | null;
      /** The existing intent this pays, its fields as read from the chain;
       *  null when the intent is opened in this same transaction. */
      intent: OpenIntentExpectation | null;
      /**
       * Paid under a staff member's rule (`splash_spend::pay_intent`): the
       * allowance it draws on, the wallet that funds it, the policy it is paid
       * under, and the most it draws (the principal and the fee bound).
       */
      underRule?: { allowance: string; funder: string; policy: string; withdrawalMinor: string };
    }
  /** A payment under a rule carries no second approval: it is inside the rule (`0x1::option::none<PayoutApproval>`). */
  | { type: 'no_second_approval' }
  | { type: 'anchor_receipt' }
  | { type: 'delete_intent' }
  // ─── Spending rules (v2 §4.2) ────────────────────────────────────────────
  | { type: 'create_spend_policy'; wallet: string; threshold: number; members: Array<{ address: string; weight: number }>; perPaymentMaxMinor: string }
  | { type: 'add_spender'; policy: string; spender: string; role: 'staff' | 'executor'; perPaymentMaxMinor: string }
  | { type: 'remove_spender'; policy: string; spender: string }
  | { type: 'verify_recipient'; policy: string; address: string; kind: number }
  | { type: 'remove_recipient'; policy: string; address: string }
  | { type: 'verify_beneficiary'; policy: string; commitment: string; partnerDeposit: string }
  | { type: 'remove_beneficiary'; policy: string; commitment: string }
  | { type: 'set_limits'; policy: string; perPaymentMaxMinor: string; secondApprovalThresholdMinor: string }
  | { type: 'set_running_window'; policy: string; windowMs: string }
  | ({ type: 'rate_limit' } & DescribedRateLimit)
  | { type: 'wrap_rate_limit'; rateLimitFromCommand: number }
  | {
      type: 'propose_allowance';
      asset: string;
      name: string;
      spender: string;
      lifetimeCapMinor: string | null;
      startsAtMs: string | null;
      expiresAtMs: string | null;
      rateLimit: DescribedRateLimit | null;
    }
  | { type: 'accept_allowance'; policy: string; proposalFromCommand: number }
  | { type: 'revoke_allowance'; allowance: string; cap: string }
  // ─── Subscription billing (A1 §6) ────────────────────────────────────────
  | {
      type: 'new_billing_allowance';
      asset: string;
      name: string;
      /** Always the configured finance multisig. */
      spender: string;
      lifetimeCapMinor: string | null;
      startsAtMs: string | null;
      expiresAtMs: string;
      /** The most the finance multisig may draw per calendar month (UTC). */
      monthlyLimitMinor: string;
    }
  | { type: 'revoke_billing_allowance'; allowance: string; cap: string }
  | { type: 'approve_payout'; policy: string; intent: OpenIntentExpectation; payer: string; maxTotalMinor: string; settleByMs: string }
  // ─── Converting a kept coin to USDC (expect.deepbookSwap) ────────────────
  /** The coin sold, taken from the wallet's own address balance. */
  | { type: 'convert_withdraw'; asset: string; symbol: string; amountMinor: string }
  /** `pool::swap_exact_base_for_quote` on the pinned pool; it reverts below `minOutMinor`. */
  | { type: 'deepbook_swap'; packageId: string; poolId: string; sell: { asset: string; symbol: string; amountMinor: string }; buy: { asset: string; symbol: string }; minOutMinor: string }
  /** What the swap returns, sent back to the wallet itself: the USDC bought, or the part too small to sell. */
  | { type: 'convert_return'; part: 'proceeds' | 'unsold'; asset: string; symbol: string; recipient: string }
  /** The empty DEEP fee coin, destroyed; the transaction fails if it is not empty. */
  | { type: 'discard_empty_coin'; asset: string };

export type WalletTxDescription = {
  /** What the chain will call this transaction. */
  digest: string;
  /** blake2b-256 of the exact bytes, hex: what the signer's screen shows. */
  bytesHash: string;
  sender: string;
  gas: { owner: string; budget: string; price: string; fromAddressBalance: boolean; sponsored: boolean };
  validity: { minEpoch: string | null; maxEpoch: string | null; nonce: number | null } | null;
  actions: WalletAction[];
};

const ZERO = '0x0000000000000000000000000000000000000000000000000000000000000000';
const SUI_FRAMEWORK = normalizeSuiAddress('0x2');
const CLOCK = normalizeSuiAddress('0x6');
const MOVE_STDLIB = normalizeSuiAddress('0x1');
const RATE_LIMIT_TYPE = normalizeStructTag('0x2::allowance::RateLimit');

/** The digest and the content hash a signer is shown, from bytes alone. */
export function walletTxDigest(bytes: Uint8Array): { digest: string; bytesHash: string } {
  return { digest: TransactionDataBuilder.getDigestFromBytes(bytes), bytesHash: toHex(blake2b(bytes, { dkLen: 32 })) };
}

function refuse(message: string, code = 'refused'): never {
  throw new WalletTxRefused(message, code);
}

/** Decode the exact bytes. */
export function describeWalletTransaction(input: Uint8Array | string, expect: WalletTxExpectations): WalletTxDescription {
  const bytes = typeof input === 'string' ? fromBase64(input) : input;
  let data: ReturnType<Transaction['getData']>;
  try {
    data = Transaction.from(bytes).getData();
  } catch {
    refuse('these are not Sui transaction bytes', 'not_a_transaction');
  }

  const core = normalizeSuiAddress(expect.corePackageId);
  const sender = data.sender ? normalizeSuiAddress(data.sender) : refuse('the transaction names no sender', 'no_sender');
  const gasOwner = normalizeSuiAddress(data.gasData.owner ?? sender);
  const payment = data.gasData.payment ?? [];

  const args: Arg[] = data.inputs.map((input) => {
    if (input.$kind === 'Pure') return { kind: 'pure', bytes: fromBase64(input.Pure.bytes) };
    if (input.$kind === 'Object') {
      const o = input.Object;
      if (o.$kind === 'SharedObject') return { kind: 'object', objectId: normalizeSuiAddress(o.SharedObject.objectId), mutable: o.SharedObject.mutable, owned: false };
      if (o.$kind === 'ImmOrOwnedObject') return { kind: 'object', objectId: normalizeSuiAddress(o.ImmOrOwnedObject.objectId), mutable: null, owned: true };
      return refuse('a transaction that receives objects is not a wallet transaction', 'receiving_not_allowed');
    }
    if (input.$kind === 'FundsWithdrawal') {
      const w = input.FundsWithdrawal;
      if (w.typeArg.$kind !== 'Balance') refuse('an unknown withdrawal type', 'bad_withdrawal');
      if (w.withdrawFrom.$kind === 'SenderAllowance') {
        // A staff member's own rule (v2 §4.2): the one allowance the server
        // read as theirs, funded by this business's wallet, and nothing else.
        // Where it may be used is checked at its one use, splash_spend::pay_intent.
        const staff = expect.spendPackageId ? expect.staffPay : undefined;
        const from = w.withdrawFrom.SenderAllowance as { funder: string; allowance: string };
        if (!staff || normalizeSuiAddress(from.allowance) !== normalizeSuiAddress(staff.allowanceId) || normalizeSuiAddress(from.funder) !== normalizeSuiAddress(staff.funder)) {
          refuse('a withdrawal from an allowance that is not this person’s spending rule is not allowed here', 'foreign_withdrawal');
        }
        return {
          kind: 'withdrawal',
          amount: BigInt(w.reservation.MaxAmountU64),
          type: normalizeStructTag(w.typeArg.Balance),
          from: 'allowance',
          allowance: normalizeSuiAddress(from.allowance),
          funder: normalizeSuiAddress(from.funder),
        };
      }
      if (w.withdrawFrom.$kind !== 'Sender') {
        // A withdrawal "from the sponsor" would let a wallet transaction spend
        // Splash's gas balance.
        refuse("a withdrawal from the gas sponsor's balance is not allowed here", 'foreign_withdrawal');
      }
      return { kind: 'withdrawal', amount: BigInt(w.reservation.MaxAmountU64), type: normalizeStructTag(w.typeArg.Balance), from: 'sender' };
    }
    return refuse('an input that was not resolved', 'unresolved_input');
  });

  // A conversion is exactly the swap the owner accepted, decoded by its own strict reader.
  if (expect.deepbookSwap) return described(bytes, data, sender, gasOwner, payment.length, describeDeepbookSwap(data.commands, args, expect.deepbookSwap, sender));

  const resolve = (arg: unknown): Arg => {
    const a = arg as { $kind: string; Input?: number; Result?: number; NestedResult?: [number, number] };
    if (a.$kind === 'GasCoin') refuse('the transaction uses the gas coin, which belongs to the gas sponsor', 'uses_gas_coin');
    if (a.$kind === 'Input') return args[a.Input as number] ?? refuse('an argument names a missing input', 'bad_argument');
    if (a.$kind === 'Result') return { kind: 'result', command: a.Result as number };
    if (a.$kind === 'NestedResult') {
      const [command, index] = a.NestedResult as [number, number];
      if (index !== 0) refuse('an argument takes a second result of a command', 'bad_argument');
      return { kind: 'result', command };
    }
    return refuse('an argument of an unknown kind', 'bad_argument');
  };

  const pure = <T>(arg: Arg, type: { parse(b: Uint8Array): T }, what: string): T => {
    if (arg.kind !== 'pure') refuse(`${what} must be a plain value`, 'bad_argument');
    try {
      return type.parse(arg.bytes);
    } catch {
      return refuse(`${what} could not be read`, 'bad_argument');
    }
  };
  const object = (arg: Arg, expected: string | undefined, what: string, mutable: boolean) => {
    if (arg.kind !== 'object') refuse(`${what} must be an object`, 'bad_argument');
    if (expected && arg.objectId !== normalizeSuiAddress(expected)) refuse(`${what} is not the expected object`, 'wrong_object');
    if (arg.mutable !== null && arg.mutable !== mutable) refuse(`${what} is passed with the wrong mutability`, 'bad_argument');
  };
  const account = (arg: Arg) => object(arg, expect.accountId, 'the business account', true);
  const clock = (arg: Arg) => object(arg, CLOCK, 'the clock', false);
  const asset = (types: string[]) => {
    if (types.length !== 1) refuse('a payment names one asset', 'bad_type');
    const t = normalizeStructTag(types[0]);
    if (expect.usdcType && t !== normalizeStructTag(expect.usdcType)) refuse('a payment may move USDC only (D6)', 'wrong_asset');
    return t;
  };
  const members = (keys: number[][], weights: number[]) => {
    if (keys.length !== weights.length) refuse('as many weights as keys', 'bad_argument');
    return keys.map((k, i) => ({ address: normalizeSuiAddress(toHex(blake2b(new Uint8Array(k), { dkLen: 32 }))), weight: weights[i] }));
  };
  const derive = (keys: number[][], weights: number[], threshold: number): string => {
    const parts: number[] = [0x03, threshold & 0xff, (threshold >> 8) & 0xff];
    keys.forEach((k, i) => parts.push(...k, weights[i]));
    return normalizeSuiAddress(toHex(blake2b(new Uint8Array(parts), { dkLen: 32 })));
  };

  const actions: WalletAction[] = [];
  const ownedCoin = (arg: Arg, what: string) => {
    if (arg.kind === 'object' && arg.owned) return;
    if (arg.kind === 'result' && actions[arg.command]?.type === 'merge_coins') return;
    refuse(`${what} must be one of the sender's own coins`, 'bad_argument');
  };

  // ─── Spending rules (v2 §4.2) ─────────────────────────────────────────────
  const spendPkg = expect.spendPackageId ? normalizeSuiAddress(expect.spendPackageId) : null;
  // A staff member's payment under their own rule: understood only with the server's word for whose rule it is.
  const staff = spendPkg && expect.staffPay ? { policyId: normalizeSuiAddress(expect.staffPay.policyId), allowanceId: normalizeSuiAddress(expect.staffPay.allowanceId), funder: normalizeSuiAddress(expect.staffPay.funder) } : null;
  const approvalType = spendPkg ? normalizeStructTag(`${spendPkg}::splash_spend::PayoutApproval`) : null;
  // Subscription billing (A1 §6): only with a well-formed finance address.
  const billing = expect.billing && /^0x[0-9a-fA-F]{64}$/.test(expect.billing.financeAddress) ? expect.billing : null;
  /** Results already taken by a later command (a rate limit, a proposal): each is used once. */
  const consumed = new Set<number>();
  const usdcBalance = () => {
    if (!expect.usdcType) refuse('no USDC type is configured', 'bad_type');
    return normalizeStructTag(`0x2::balance::Balance<${normalizeStructTag(expect.usdcType as string)}>`);
  };
  const policyArg = (arg: Arg): string => {
    if (arg.kind !== 'object' || arg.owned) refuse('the spending policy must be a shared object', 'bad_argument');
    const allowed = new Set((expect.spend?.policyIds ?? []).map((p) => normalizeSuiAddress(p)));
    const id = (arg as { objectId: string }).objectId;
    if (!allowed.has(id)) refuse("the spending policy is not this business's", 'wrong_object');
    return id;
  };
  // The account is only ever read by a spending-rule command, so it may come
  // in with either mutability (a mutable input satisfies `&`); its id is what matters.
  const accountRef = (arg: Arg) => {
    if (arg.kind !== 'object' || arg.owned) refuse('the business account must be a shared object', 'bad_argument');
    if ((arg as { objectId: string }).objectId !== normalizeSuiAddress(expect.accountId)) refuse('the business account is not the expected object', 'wrong_object');
  };
  const needN = (target: string, a: Arg[], n: number) => {
    if (a.length !== n) refuse(`${target} takes ${n} arguments`, 'bad_argument');
  };
  /** The policy of a payment under a rule: the one shared object the server read as this person's, however it is passed. */
  const staffPolicy = (arg: Arg): string => {
    if (arg.kind !== 'object' || arg.owned) refuse('the spending policy must be a shared object', 'bad_argument');
    const id = (arg as { objectId: string }).objectId;
    if (!staff || id !== staff.policyId) refuse("the spending policy is not this person's", 'wrong_object');
    return id;
  };
  /** Intents already paid in this transaction (command indexes): each is paid once. */
  const paid = new Set<number>();

  function describeAllowanceCall(target: string, a: Arg[], typeArgs: string[]): void {
    if (!spendPkg && !billing) refuse('spending rules are not configured here', 'command_not_allowed');
    switch (target) {
      case 'allowance::periodic_rate_limit': {
        needN(target, a, 2);
        if (typeArgs.length !== 0) refuse('a rate limit takes no type', 'bad_type');
        const period = pure(a[0], bcs.u64(), 'the period');
        const limit = pure(a[1], bcs.u256(), 'the limit');
        actions.push({ type: 'rate_limit', window: { kind: 'periodic', periodMs: String(period) }, limitMinor: String(limit) });
        return;
      }
      case 'allowance::monthly_rate_limit': {
        needN(target, a, 1);
        if (typeArgs.length !== 0) refuse('a rate limit takes no type', 'bad_type');
        const limit = pure(a[0], bcs.u256(), 'the limit');
        actions.push({ type: 'rate_limit', window: { kind: 'calendar', months: 1 }, limitMinor: String(limit) });
        return;
      }
      case 'allowance::propose_for_app': {
        if (!spendPkg) refuse('spending rules are not configured here', 'command_not_allowed');
        needN(target, a, 6);
        if (typeArgs.length !== 2) refuse('a proposal names the balance and the app', 'bad_type');
        if (normalizeStructTag(typeArgs[0]) !== usdcBalance()) refuse('a spending rule draws USDC only (D6)', 'wrong_asset');
        // The app must be Splash's own splash_spend, the only code that can
        // ever spend under it. A proposal for any other app is refused.
        if (normalizeStructTag(typeArgs[1]) !== normalizeStructTag(`${spendPkg}::splash_spend::SPLASH_SPEND`)) refuse('the allowance is not bound to Splashz’s spending rules', 'wrong_app');
        const name = pure(a[0], bcs.string(), 'the name');
        const spender = normalizeSuiAddress(pure(a[1], bcs.Address, 'the spender'));
        if (spender === ZERO) refuse('a rule for the zero address', 'bad_argument');
        const lifetime = pure(a[2], bcs.option(bcs.u256()), 'the lifetime cap');
        const start = pure(a[3], bcs.option(bcs.u64()), 'the start');
        const expiry = pure(a[4], bcs.option(bcs.u64()), 'the expiry');
        const rate = a[5];
        if (rate.kind !== 'result' || actions[rate.command]?.type !== 'wrap_rate_limit' || consumed.has(rate.command)) {
          refuse("the rule's recurring cap must be made in this transaction, once", 'bad_argument');
        }
        const r = rate as { command: number };
        consumed.add(r.command);
        const wrapped = actions[r.command] as Extract<WalletAction, { type: 'wrap_rate_limit' }>;
        const limit = actions[wrapped.rateLimitFromCommand] as Extract<WalletAction, { type: 'rate_limit' }>;
        actions.push({
          type: 'propose_allowance',
          asset: normalizeStructTag(expect.usdcType as string),
          name,
          spender,
          lifetimeCapMinor: lifetime === null ? null : String(lifetime),
          startsAtMs: start === null ? null : String(start),
          expiresAtMs: expiry === null ? null : String(expiry),
          rateLimit: { window: limit.window, limitMinor: limit.limitMinor },
        });
        return;
      }
      case 'allowance::revoke': {
        needN(target, a, 2);
        if (typeArgs.length !== 1 || normalizeStructTag(typeArgs[0]) !== usdcBalance()) refuse('only a USDC rule is revoked here', 'wrong_asset');
        const cap = a[0];
        const allowance = a[1];
        if (cap.kind !== 'object' || !cap.owned) refuse("the revocation needs the wallet's own cap", 'bad_argument');
        if (allowance.kind !== 'object' || allowance.owned || allowance.mutable !== true) refuse('the allowance must be a shared object passed mutably', 'bad_argument');
        const capId = (cap as { objectId: string }).objectId;
        const allowanceId = (allowance as { objectId: string }).objectId;
        const listed = (ids: string[] | undefined, id: string) => (ids ?? []).map((x) => normalizeSuiAddress(x)).includes(id);
        // A billing allowance (A1 §6) is revoked as one, and only one the
        // server read as this wallet's; anything else must be a rule's.
        if (billing && listed(billing.capIds, capId) && listed(billing.allowanceIds, allowanceId)) {
          actions.push({ type: 'revoke_billing_allowance', allowance: allowanceId, cap: capId });
          return;
        }
        if (!listed(expect.spend?.capIds, capId)) refuse("the cap is not one this business's wallet holds", 'wrong_object');
        if (!listed(expect.spend?.allowanceIds, allowanceId)) refuse("the allowance is not one of this business's rules", 'wrong_object');
        actions.push({ type: 'revoke_allowance', allowance: allowanceId, cap: capId });
        return;
      }
      case 'allowance::new': {
        // Only subscription billing, and only to the finance multisig. Any
        // other plain allowance is one no app polices: refused.
        if (!billing) refuse(`0x2::${target} is not a wallet command`, 'command_not_allowed');
        needN(target, a, 6);
        if (typeArgs.length !== 1 || normalizeStructTag(typeArgs[0]) !== usdcBalance()) refuse('a subscription draws USDC only (D6)', 'wrong_asset');
        const name = pure(a[0], bcs.string(), 'the name');
        if (!name.startsWith('splash-billing:') || new TextEncoder().encode(name).length > 128) refuse('a plain allowance here is a Splashz subscription, named as one', 'bad_argument');
        const spender = normalizeSuiAddress(pure(a[1], bcs.Address, 'the spender'));
        if (spender !== normalizeSuiAddress((billing as { financeAddress: string }).financeAddress)) refuse('a subscription allowance is only to the Splashz finance multisig', 'wrong_spender');
        const lifetime = pure(a[2], bcs.option(bcs.u256()), 'the lifetime cap');
        const start = pure(a[3], bcs.option(bcs.u64()), 'the start');
        const expiry = pure(a[4], bcs.option(bcs.u64()), 'the expiry');
        if (expiry === null) refuse('a subscription always ends with its term', 'bad_argument');
        const rate = a[5];
        if (rate.kind !== 'result' || actions[rate.command]?.type !== 'wrap_rate_limit' || consumed.has(rate.command)) {
          refuse("the subscription's monthly limit must be made in this transaction, once", 'bad_argument');
        }
        const r = rate as { command: number };
        consumed.add(r.command);
        const wrapped = actions[r.command] as Extract<WalletAction, { type: 'wrap_rate_limit' }>;
        const limit = actions[wrapped.rateLimitFromCommand] as Extract<WalletAction, { type: 'rate_limit' }>;
        if (limit.window.kind !== 'calendar' || limit.window.months !== 1) refuse('a subscription is limited per calendar month', 'bad_argument');
        actions.push({
          type: 'new_billing_allowance',
          asset: normalizeStructTag(expect.usdcType as string),
          name,
          spender,
          lifetimeCapMinor: lifetime === null ? null : String(lifetime),
          startsAtMs: start === null ? null : String(start),
          expiresAtMs: String(expiry),
          monthlyLimitMinor: limit.limitMinor,
        });
        return;
      }
      default:
        // `new` (an allowance no app polices), `rotate_spender`, `issue`, the
        // spend paths: a wallet never signs any of them.
        refuse(`0x2::${target} is not a wallet command`, 'command_not_allowed');
    }
  }

  function describeSpendCall(target: string, a: Arg[], typeArgs: string[]): void {
    const noTypes = () => {
      if (typeArgs.length !== 0) refuse(`${target} takes no type`, 'bad_type');
    };
    const usdcOnly = () => {
      if (typeArgs.length !== 1) refuse(`${target} names one asset`, 'bad_type');
      return asset(typeArgs);
    };
    const u64s = (arg: Arg, what: string) => String(pure(arg, bcs.u64(), what));
    switch (target) {
      case 'spend_policy::create_policy': {
        needN(target, a, 9);
        usdcOnly();
        if (!expect.policyRegistryId || !expect.complianceConfigId || !expect.feeConfigId || !expect.registryId) refuse('spending rules are not configured here', 'command_not_allowed');
        object(a[0], expect.policyRegistryId, 'the policy registry', true);
        accountRef(a[1]);
        object(a[2], expect.complianceConfigId, 'the compliance config', false);
        object(a[3], expect.feeConfigId, 'the fee config', false);
        object(a[4], expect.registryId, 'the address registry', false);
        const keys = pure(a[5], bcs.vector(bcs.vector(bcs.u8())), 'the member keys');
        const weights = pure(a[6], bcs.vector(bcs.u8()), 'the weights');
        const threshold = pure(a[7], bcs.u16(), 'the threshold');
        actions.push({ type: 'create_spend_policy', wallet: derive(keys, weights, threshold), threshold, members: members(keys, weights), perPaymentMaxMinor: u64s(a[8], 'the per-payment maximum') });
        return;
      }
      case 'spend_policy::add_spender': {
        needN(target, a, 5);
        noTypes();
        const policy = policyArg(a[0]);
        accountRef(a[1]);
        const spender = normalizeSuiAddress(pure(a[2], bcs.Address, 'the spender'));
        const role = pure(a[3], bcs.u8(), 'the role');
        if (role !== 1 && role !== 2) refuse('a spender is staff or the executor', 'bad_argument');
        actions.push({ type: 'add_spender', policy, spender, role: role === 1 ? 'staff' : 'executor', perPaymentMaxMinor: u64s(a[4], 'the per-payment maximum') });
        return;
      }
      case 'spend_policy::remove_spender': {
        needN(target, a, 2);
        noTypes();
        actions.push({ type: 'remove_spender', policy: policyArg(a[0]), spender: normalizeSuiAddress(pure(a[1], bcs.Address, 'the spender')) });
        return;
      }
      case 'spend_policy::verify_recipient':
      case 'spend_policy::remove_recipient': {
        const verify = target.endsWith('verify_recipient');
        needN(target, a, verify ? 5 : 3);
        noTypes();
        const policy = policyArg(a[0]);
        let i = 1;
        if (verify) accountRef(a[i++]);
        const domain = pure(a[i++], bcs.u32(), 'the domain');
        if (domain !== 8) refuse('a spending rule pays only on Sui', 'bad_argument');
        const address = normalizeSuiAddress(pure(a[i++], bcs.Address, 'the recipient'));
        if (verify) {
          const kind = pure(a[i++], bcs.u8(), 'the tag');
          if (kind !== 1 && kind !== 2) refuse('a recipient is tagged a wallet or an exchange', 'bad_argument');
          actions.push({ type: 'verify_recipient', policy, address, kind });
        } else {
          actions.push({ type: 'remove_recipient', policy, address });
        }
        return;
      }
      case 'spend_policy::verify_beneficiary': {
        needN(target, a, 4);
        noTypes();
        const policy = policyArg(a[0]);
        accountRef(a[1]);
        const commitment = pure(a[2], bcs.vector(bcs.u8()), 'the beneficiary');
        if (commitment.length !== 32) refuse('a beneficiary is named by its 32-byte commitment', 'bad_argument');
        actions.push({ type: 'verify_beneficiary', policy, commitment: toHex(new Uint8Array(commitment)), partnerDeposit: normalizeSuiAddress(pure(a[3], bcs.Address, 'the partner deposit address')) });
        return;
      }
      case 'spend_policy::remove_beneficiary': {
        needN(target, a, 2);
        noTypes();
        const policy = policyArg(a[0]);
        actions.push({ type: 'remove_beneficiary', policy, commitment: toHex(new Uint8Array(pure(a[1], bcs.vector(bcs.u8()), 'the beneficiary'))) });
        return;
      }
      case 'spend_policy::set_limits': {
        needN(target, a, 4);
        noTypes();
        const policy = policyArg(a[0]);
        accountRef(a[1]);
        actions.push({ type: 'set_limits', policy, perPaymentMaxMinor: u64s(a[2], 'the per-payment maximum'), secondApprovalThresholdMinor: u64s(a[3], 'the threshold') });
        return;
      }
      case 'spend_policy::set_running_window': {
        needN(target, a, 3);
        noTypes();
        const policy = policyArg(a[0]);
        accountRef(a[1]);
        actions.push({ type: 'set_running_window', policy, windowMs: u64s(a[2], 'the window') });
        return;
      }
      case 'splash_spend::accept': {
        needN(target, a, 3);
        usdcOnly();
        const proposal = a[0];
        if (proposal.kind !== 'result' || actions[proposal.command]?.type !== 'propose_allowance' || consumed.has(proposal.command)) {
          refuse('the proposal accepted must be made in this transaction, once', 'bad_argument');
        }
        const p = proposal as { command: number };
        consumed.add(p.command);
        const policy = policyArg(a[1]);
        accountRef(a[2]);
        const proposed = actions[p.command] as Extract<WalletAction, { type: 'propose_allowance' }>;
        // `pay_intent` spends an allowance only under the policy its name
        // names; checked here too, so a mismatch is never signed.
        if (proposed.name !== `splash-policy:${policy.slice(2)}`) refuse('the rule is not named for the policy that accepts it', 'bad_argument');
        actions.push({ type: 'accept_allowance', policy, proposalFromCommand: p.command });
        return;
      }
      case 'splash_spend::approve_payout': {
        needN(target, a, 7);
        noTypes();
        const policy = policyArg(a[0]);
        accountRef(a[1]);
        const intent = a[2];
        if (intent.kind !== 'object' || intent.owned) refuse('the intent must be a shared object', 'bad_argument');
        const expected = expect.openIntent ?? refuse('a payment is approved only once its payee and amount have been read from the chain', 'open_intent_unchecked');
        if ((intent as { objectId: string }).objectId !== normalizeSuiAddress(expected.intentId)) refuse('the intent approved is not the one that was read', 'wrong_object');
        const payer = normalizeSuiAddress(pure(a[3], bcs.Address, 'the payer'));
        const maxTotal = u64s(a[4], 'the approved total');
        const settleBy = u64s(a[5], 'the settle-by time');
        clock(a[6]);
        actions.push({
          type: 'approve_payout',
          policy,
          intent: { ...expected, intentId: normalizeSuiAddress(expected.intentId), recipient: normalizeSuiAddress(expected.recipient), asset: normalizeStructTag(expected.asset) },
          payer,
          maxTotalMinor: maxTotal,
          settleByMs: settleBy,
        });
        return;
      }
      case 'splash_spend::create_intent': {
        // A staff member opens a payment under their own rule (v2 §4.2). Only with the server's word for whose rule it is.
        if (!staff) refuse('a payment under a rule is not understood here', 'command_not_allowed');
        needN(target, a, 14);
        const t = usdcOnly();
        const policy = staffPolicy(a[0]);
        accountRef(a[1]);
        object(a[2], expect.complianceConfigId, 'the compliance config', false);
        const paymentRef = pure(a[3], bcs.vector(bcs.u8()), 'the payment reference');
        if (paymentRef.length !== 32) refuse('the payment reference must be 32 bytes', 'bad_argument');
        const recipient = normalizeSuiAddress(pure(a[4], bcs.Address, 'the recipient'));
        const beneficiaryRef = pure(a[5], bcs.vector(bcs.u8()), 'the beneficiary reference');
        const amount = pure(a[6], bcs.u64(), 'the amount');
        const targetCurrency = pure(a[7], bcs.string(), 'the target currency');
        const fx = pure(a[8], bcs.u64(), 'the rate');
        const commitment = pure(a[9], bcs.vector(bcs.u8()), 'the commitment');
        const kind = pure(a[10], bcs.u8(), 'the kind');
        pure(a[11], bcs.vector(bcs.u8()), 'the rail commitment');
        const expiresAt = pure(a[12], bcs.u64(), 'the expiry');
        clock(a[13]);
        actions.push({
          type: 'open_intent',
          asset: t,
          recipient,
          amountMinor: String(amount),
          kind,
          targetCurrency,
          fxRateUsdLocal: String(fx),
          beneficiaryRef: toHex(new Uint8Array(beneficiaryRef)),
          expiresAtMs: String(expiresAt),
          underRule: { policy },
          paymentRef: toHex(new Uint8Array(paymentRef)),
          commitment: toHex(new Uint8Array(commitment)),
        });
        return;
      }
      case 'splash_spend::pay_intent': {
        if (!staff) refuse('a payment under a rule is not understood here', 'command_not_allowed');
        const rule = staff as NonNullable<typeof staff>;
        needN(target, a, 12);
        const t = usdcOnly();
        const allowance = a[0];
        if (allowance.kind !== 'object' || allowance.owned || allowance.mutable !== true) refuse('the allowance must be a shared object passed mutably', 'bad_argument');
        if ((allowance as { objectId: string }).objectId !== rule.allowanceId) refuse("the allowance is not this person's spending rule", 'wrong_object');
        const w = a[1];
        if (w.kind !== 'withdrawal' || w.from !== 'allowance' || w.allowance !== rule.allowanceId || w.funder !== rule.funder) {
          refuse("the payment must draw on this person's spending rule, and nothing else", 'bad_argument');
        }
        const withdrawal = w as Extract<Arg, { kind: 'withdrawal' }>;
        if (withdrawal.type !== t) refuse('the withdrawal and the asset differ', 'bad_argument');
        const intent = a[2];
        if (intent.kind !== 'result' || actions[intent.command]?.type !== 'open_intent' || !(actions[intent.command] as Extract<WalletAction, { type: 'open_intent' }>).underRule || paid.has(intent.command)) {
          refuse('a rule pays the intent opened in this transaction, once', 'bad_argument');
        }
        const opened = intent as { command: number };
        paid.add(opened.command);
        accountRef(a[3]);
        const policy = staffPolicy(a[4]);
        if ((actions[opened.command] as Extract<WalletAction, { type: 'open_intent' }>).underRule?.policy !== policy) refuse('the payment is opened and paid under different policies', 'wrong_object');
        object(a[5], expect.complianceConfigId, 'the compliance config', false);
        object(a[6], expect.feeConfigId, 'the fee config', false);
        object(a[7], expect.registryId, 'the address registry', false);
        const approval = a[8];
        if (approval.kind !== 'result' || actions[approval.command]?.type !== 'no_second_approval' || consumed.has(approval.command)) {
          refuse('a payment under a rule carries no second approval, and an approval slot is used once', 'bad_argument');
        }
        consumed.add((approval as { command: number }).command);
        const maxFee = u64s(a[9], 'the maximum fee');
        const settleBy = u64s(a[10], 'the settle-by time');
        clock(a[11]);
        actions.push({
          type: 'pay_intent',
          asset: t,
          maxFeeMinor: maxFee,
          settleByMs: settleBy,
          paysFromCommand: -1,
          intentFromCommand: opened.command,
          intent: null,
          underRule: { allowance: rule.allowanceId, funder: rule.funder, policy, withdrawalMinor: withdrawal.amount.toString() },
        });
        return;
      }
      default:
        // delegate_execution, discard_approval, prune: none is a business
        // wallet or staff transaction Splash asks for.
        refuse(`${target} is not a wallet command`, 'command_not_allowed');
    }
  }

  // A payment made up from the wallet's coins: its own strict reader checks the gathering and what happens to the rest, and the
  // payment itself is read below by the rules every payment is read by, as if it were paid from one withdrawal.
  const gathered = readGatheredPayment(data.commands, args, expect, sender, core);
  if (gathered) actions.push(gathered.withdraw);

  (gathered ? gathered.payment : data.commands).forEach((command, index) => {
    if (command.$kind === 'MergeCoins') {
      const dest = resolve(command.MergeCoins.destination);
      const sources = command.MergeCoins.sources.map(resolve);
      [dest, ...sources].forEach((c) => {
        if (c.kind !== 'object' || !c.owned) refuse("only the sender's own coins may be merged", 'bad_argument');
      });
      actions.push({ type: 'merge_coins', coins: sources.length + 1 });
      return;
    }
    if (command.$kind !== 'MoveCall') refuse(`command ${index + 1} is a ${command.$kind}, which a wallet transaction never needs`, 'command_not_allowed');
    const call = command.MoveCall;
    const pkg = normalizeSuiAddress(call.package);
    const target = `${call.module}::${call.function}`;
    const a = call.arguments.map(resolve);
    const need = (n: number) => {
      if (a.length !== n) refuse(`${target} takes ${n} arguments`, 'bad_argument');
    };

    if (pkg === SUI_FRAMEWORK) {
      if (call.module === 'address_alias') refuse('a wallet transaction may never touch address aliases', 'address_alias');
      if (target === 'balance::redeem_funds') {
        need(1);
        const w = a[0];
        if (w.kind !== 'withdrawal') refuse('redeem_funds takes a withdrawal', 'bad_argument');
        // An allowance's money leaves only through splash_spend::pay_intent, which checks the policy first.
        if (w.from !== 'sender') refuse('a withdrawal from an allowance is not redeemed here', 'foreign_withdrawal');
        const t = asset(call.typeArguments);
        if (w.type !== t) refuse('the withdrawal and the asset differ', 'bad_argument');
        actions.push({ type: 'withdraw', asset: t, amountMinor: w.amount.toString() });
        return;
      }
      if (target === 'coin::into_balance') {
        need(1);
        const t = asset(call.typeArguments);
        ownedCoin(a[0], 'the coin');
        actions.push({ type: 'coin_to_balance', asset: t });
        return;
      }
      const balanceSource = (arg: Arg, what: string) => {
        const source = arg.kind === 'result' ? actions[arg.command] : undefined;
        if (!source || !['withdraw', 'coin_to_balance', 'join_balance'].includes(source.type)) {
          refuse(`${what} must be a balance taken from the sender in this transaction`, 'bad_argument');
        }
        return source as Extract<WalletAction, { type: 'withdraw' | 'coin_to_balance' | 'join_balance' }>;
      };
      if (target === 'balance::join') {
        need(2);
        const t = asset(call.typeArguments);
        balanceSource(a[0], 'the balance joined into');
        balanceSource(a[1], 'the balance joined');
        actions.push({ type: 'join_balance', asset: t });
        return;
      }
      if (target === 'balance::split') {
        need(2);
        const t = asset(call.typeArguments);
        balanceSource(a[0], 'the balance split');
        actions.push({ type: 'split_balance', asset: t, amountMinor: String(pure(a[1], bcs.u64(), 'the amount split off')) });
        return;
      }
      if (target === 'balance::destroy_zero') {
        need(1);
        const t = asset(call.typeArguments);
        balanceSource(a[0], 'the empty balance');
        actions.push({ type: 'discard_empty_balance', asset: t });
        return;
      }
      if (target === 'balance::send_funds') {
        need(2);
        const t = asset(call.typeArguments);
        // What was split off is sent whole: its amount is in the bytes.
        const part = a[0].kind === 'result' ? actions[a[0].command] : undefined;
        const source = part?.type === 'split_balance' ? part : balanceSource(a[0], 'the balance sent');
        const recipient = normalizeSuiAddress(pure(a[1], bcs.Address, 'the recipient'));
        if (recipient === ZERO) refuse('a transfer to the zero address', 'bad_argument');
        // A balance that something was joined into is more than its withdrawal.
        // Nor is one something was split from: only the split part's amount is known.
        const exact = source.type === 'split_balance' || (source.type === 'withdraw' && !actions.some((x) => x.type === 'join_balance' || x.type === 'split_balance'));
        actions.push({ type: 'send_funds', asset: t, recipient, amountMinor: exact ? (source as { amountMinor: string }).amountMinor : null });
        return;
      }
      if (call.module === 'allowance') {
        describeAllowanceCall(target, a, call.typeArguments);
        return;
      }
      refuse(`0x2::${target} is not a wallet command`, 'command_not_allowed');
    }

    if (pkg === MOVE_STDLIB) {
      // Only wrapping a rule's rate limit, which is a Move value, in an Option.
      if (target !== 'option::some' && target !== 'option::none') refuse(`0x1::${target} is not a wallet command`, 'command_not_allowed');
      if (target === 'option::none' && approvalType !== null && call.typeArguments.length === 1 && normalizeStructTag(call.typeArguments[0]) === approvalType) {
        // The second-approval slot of a payment under a rule, left empty: the payment is inside the rule.
        if (!staff) refuse('a payment under a rule is not understood here', 'command_not_allowed');
        need(0);
        actions.push({ type: 'no_second_approval' });
        return;
      }
      if (call.typeArguments.length !== 1 || normalizeStructTag(call.typeArguments[0]) !== RATE_LIMIT_TYPE) refuse('only a rate limit is wrapped here', 'bad_type');
      if (target === 'option::none') refuse('a spending rule always has its recurring cap', 'bad_argument');
      need(1);
      const source = a[0];
      if (source.kind !== 'result' || actions[source.command]?.type !== 'rate_limit' || consumed.has(source.command)) {
        refuse('the rate limit wrapped must be made in this transaction, once', 'bad_argument');
      }
      consumed.add((source as { command: number }).command);
      actions.push({ type: 'wrap_rate_limit', rateLimitFromCommand: (source as { command: number }).command });
      return;
    }

    if (spendPkg && pkg === spendPkg) {
      describeSpendCall(target, a, call.typeArguments);
      return;
    }

    if (pkg !== core) refuse(`command ${index + 1} calls a package that is not Splashz's core`, 'package_not_allowed');

    switch (target) {
      case 'business_account::submit_application': {
        // Touches no existing object: it creates the account, owned by the sender. Only the clock is passed.
        need(3);
        const registrationRef = pure(a[0], bcs.string(), 'the company reference');
        const kybRef = pure(a[1], bcs.string(), 'the KYB reference');
        clock(a[2]);
        actions.push({ type: 'submit_application', registrationRef, kybRef });
        return;
      }
      case 'business_account::nominate_wallet': {
        need(3);
        account(a[0]);
        actions.push({ type: 'nominate_wallet', wallet: normalizeSuiAddress(pure(a[1], bcs.Address, 'the wallet')), singleSigner: pure(a[2], bcs.bool(), 'single-signer') });
        return;
      }
      case 'business_account::register_wallet':
      case 'business_account::rotate_wallet': {
        const rotate = target.endsWith('rotate_wallet');
        need(rotate ? 5 : 6);
        account(a[0]);
        let i = 1;
        if (!rotate) object(a[i++], expect.registryId, 'the address registry', true);
        const keys = pure(a[i++], bcs.vector(bcs.vector(bcs.u8())), 'the member keys');
        const weights = pure(a[i++], bcs.vector(bcs.u8()), 'the weights');
        const threshold = pure(a[i++], bcs.u16(), 'the threshold');
        const ack = pure(a[i++], bcs.bool(), 'the single-signer acknowledgement');
        const wallet = derive(keys, weights, threshold);
        const list = members(keys, weights);
        actions.push(
          rotate
            ? { type: 'rotate_wallet', newWallet: wallet, threshold, members: list, singleSignerAck: ack }
            : { type: 'register_wallet', wallet, threshold, members: list, singleSignerAck: ack },
        );
        return;
      }
      case 'business_account::confirm_wallet_rotation': {
        need(2);
        account(a[0]);
        object(a[1], expect.registryId, 'the address registry', true);
        actions.push({ type: 'confirm_wallet_rotation' });
        return;
      }
      case 'business_account::cancel_wallet_rotation': {
        need(1);
        account(a[0]);
        actions.push({ type: 'cancel_wallet_rotation' });
        return;
      }
      case 'business_account::freeze_account':
      case 'business_account::unfreeze_account': {
        need(1);
        account(a[0]);
        actions.push({ type: call.function as 'freeze_account' | 'unfreeze_account' });
        return;
      }
      case 'business_account::add_owner':
      case 'business_account::remove_owner':
      case 'business_account::set_recovery_party':
      case 'business_account::add_backup_signer':
      case 'business_account::remove_backup_signer': {
        need(2);
        account(a[0]);
        const address = normalizeSuiAddress(pure(a[1], bcs.Address, 'the address'));
        actions.push({ type: call.function as 'add_owner' | 'remove_owner' | 'set_recovery_party' | 'add_backup_signer' | 'remove_backup_signer', address });
        return;
      }
      case 'payment_intent::create_for_wallet': {
        need(13);
        const t = asset(call.typeArguments);
        account(a[0]);
        object(a[1], expect.complianceConfigId, 'the compliance config', false);
        const paymentRef = pure(a[2], bcs.vector(bcs.u8()), 'the payment reference');
        if (paymentRef.length !== 32) refuse('the payment reference must be 32 bytes', 'bad_argument');
        const recipient = normalizeSuiAddress(pure(a[3], bcs.Address, 'the recipient'));
        const beneficiaryRef = pure(a[4], bcs.vector(bcs.u8()), 'the beneficiary reference');
        const amount = pure(a[5], bcs.u64(), 'the amount');
        const targetCurrency = pure(a[6], bcs.string(), 'the target currency');
        const fx = pure(a[7], bcs.u64(), 'the rate');
        pure(a[8], bcs.vector(bcs.u8()), 'the commitment');
        const kind = pure(a[9], bcs.u8(), 'the kind');
        pure(a[10], bcs.vector(bcs.u8()), 'the rail commitment');
        const expiresAt = pure(a[11], bcs.u64(), 'the expiry');
        clock(a[12]);
        actions.push({
          type: 'open_intent',
          asset: t,
          recipient,
          amountMinor: String(amount),
          kind,
          targetCurrency,
          fxRateUsdLocal: String(fx),
          beneficiaryRef: toHex(new Uint8Array(beneficiaryRef)),
          expiresAtMs: String(expiresAt),
        });
        return;
      }
      case 'payment_intent::confirm_from_business_wallet_balance': {
        need(9);
        const t = asset(call.typeArguments);
        const intent = a[0];
        let intentFromCommand: number | null = null;
        let existing: OpenIntentExpectation | null = null;
        if (intent.kind === 'result') {
          if (actions[intent.command]?.type !== 'open_intent') refuse('the intent paid must be the one opened in this transaction', 'bad_argument');
          intentFromCommand = intent.command;
        } else if (intent.kind !== 'object' || intent.owned || intent.mutable !== true) {
          refuse('the intent must be a shared object passed mutably', 'bad_argument');
        } else {
          // The bytes name only an object id. Without the intent's own fields,
          // read from the chain and bound to this id, the quorum would sign a
          // withdrawal to a payee nobody showed them.
          const expected = expect.openIntent ?? refuse('an existing intent is paid only once its payee and amount have been read from the chain', 'open_intent_unchecked');
          if (intent.objectId !== normalizeSuiAddress(expected.intentId)) refuse('the intent paid is not the one that was read', 'wrong_object');
          if (normalizeStructTag(expected.asset) !== t) refuse("the intent's asset is not the one paid", 'wrong_asset');
          existing = { ...expected, intentId: normalizeSuiAddress(expected.intentId), recipient: normalizeSuiAddress(expected.recipient), asset: t };
        }
        account(a[1]);
        object(a[2], expect.complianceConfigId, 'the compliance config', false);
        object(a[3], expect.feeConfigId, 'the fee config', false);
        object(a[4], expect.registryId, 'the address registry', false);
        const funds = a[5];
        if (funds.kind !== 'result' || actions[funds.command]?.type !== 'withdraw') {
          refuse("the payment must be redeemed from the wallet's own address balance in this transaction", 'bad_argument');
        }
        const maxFee = pure(a[6], bcs.u64(), 'the maximum fee');
        const settleBy = pure(a[7], bcs.u64(), 'the settle-by time');
        clock(a[8]);
        actions.push({ type: 'pay_intent', asset: t, maxFeeMinor: String(maxFee), settleByMs: String(settleBy), paysFromCommand: funds.command, intentFromCommand, intent: existing });
        return;
      }
      case 'audit_anchor::anchor': {
        need(4);
        const receipt = a[0];
        if (receipt.kind !== 'result' || actions[receipt.command]?.type !== 'pay_intent') refuse('anchor takes the receipt of the payment', 'bad_argument');
        pure(a[1], bcs.vector(bcs.u8()), 'the content hash');
        pure(a[2], bcs.vector(bcs.u8()), 'the blob id');
        clock(a[3]);
        actions.push({ type: 'anchor_receipt' });
        return;
      }
      case 'payment_intent::delete_finalized': {
        need(1);
        const intent = a[0];
        if (intent.kind !== 'result' || actions[intent.command]?.type !== 'open_intent') refuse('only the intent opened here may be deleted here', 'bad_argument');
        actions.push({ type: 'delete_intent' });
        return;
      }
      default:
        refuse(`${target} is not a wallet command`, 'command_not_allowed');
    }
  });

  if (actions.length === 0) refuse('the transaction does nothing', 'empty');
  if (gathered) {
    const [, opened, paidBy] = actions;
    if (actions.map((x) => x.type).join() !== 'withdraw,open_intent,pay_intent,anchor_receipt,delete_intent' || opened.type !== 'open_intent' || paidBy.type !== 'pay_intent') {
      return refuse('coins are gathered for one payment opened here, and nothing else', 'wrong_shape');
    }
    if (paidBy.paysFromCommand !== 0 || paidBy.intentFromCommand !== 1) refuse('the payment is not the one the coins were gathered for', 'wrong_shape');
    if (BigInt(gathered.withdraw.amountMinor) !== BigInt(opened.amountMinor) + BigInt(paidBy.maxFeeMinor)) refuse('the amount gathered is not the payment and its fee', 'wrong_amount');
  }
  // A rate limit, its Option and a proposal exist only to be used by the
  // next step; one left over is a rule nobody accepted.
  actions.forEach((x, i) => {
    if ((x.type === 'rate_limit' || x.type === 'wrap_rate_limit' || x.type === 'propose_allowance' || x.type === 'no_second_approval') && !consumed.has(i)) {
      refuse(x.type === 'no_second_approval' ? 'an approval slot is made and never used in this transaction' : 'a proposed rule is never accepted in this transaction', 'dangling_proposal');
    }
  });

  return described(bytes, data, sender, gasOwner, payment.length, actions);
}

type TxData = ReturnType<Transaction['getData']>;

function described(bytes: Uint8Array, data: TxData, sender: string, gasOwner: string, gasCoins: number, actions: WalletAction[]): WalletTxDescription {
  const expiration = data.expiration;
  const validity =
    expiration && expiration.$kind === 'ValidDuring'
      ? {
          minEpoch: expiration.ValidDuring.minEpoch === null ? null : String(expiration.ValidDuring.minEpoch),
          maxEpoch: expiration.ValidDuring.maxEpoch === null ? null : String(expiration.ValidDuring.maxEpoch),
          nonce: expiration.ValidDuring.nonce,
        }
      : null;

  return {
    ...walletTxDigest(bytes),
    sender,
    gas: {
      owner: gasOwner,
      budget: String(data.gasData.budget ?? '0'),
      price: String(data.gasData.price ?? '0'),
      fromAddressBalance: gasCoins === 0,
      sponsored: gasOwner !== sender,
    },
    validity,
    actions,
  };
}

/** A payment's own commands after the money is gathered: open, pay, anchor, delete. */
const PAYMENT_COMMANDS = 4;

/**
 * The strict reader for a payment made up from the wallet's coins (see the
 * header). Null when the payment is not paid from a balance split off here:
 * then the ordinary rules apply, and they take a plain withdrawal only.
 *
 * It answers the one withdrawal the gathering amounts to, and the four payment
 * commands with their results renumbered as if that withdrawal were command 0.
 */
function readGatheredPayment(
  commands: TxData['commands'],
  args: Arg[],
  expect: WalletTxExpectations,
  sender: string,
  core: string,
): { withdraw: Extract<WalletAction, { type: 'withdraw' }>; payment: TxData['commands'] } | null {
  type Raw = { $kind: string; Input?: number; Result?: number; NestedResult?: [number, number] };
  const nameOf = (i: number): string | null => {
    const c = commands[i];
    return c?.$kind === 'MoveCall' ? `${normalizeSuiAddress(c.MoveCall.package)}::${c.MoveCall.module}::${c.MoveCall.function}` : null;
  };
  /** The command whose only result an argument is, or null for anything else. */
  const from = (raw: unknown): number | null => {
    const a = raw as Raw;
    if (a.$kind === 'Result') return a.Result as number;
    if (a.$kind === 'NestedResult' && (a.NestedResult as [number, number])[1] === 0) return (a.NestedResult as [number, number])[0];
    return null;
  };
  const F = SUI_FRAMEWORK;
  const pay = commands.findIndex((_, i) => nameOf(i) === `${core}::payment_intent::confirm_from_business_wallet_balance`);
  if (pay < 0) return null;
  const splitAt = from((commands[pay] as Extract<TxData['commands'][number], { $kind: 'MoveCall' }>).MoveCall.arguments[5] ?? { $kind: 'none' });
  if (splitAt === null || nameOf(splitAt) !== `${F}::balance::split`) return null;

  const shape = (why: string): never => refuse(`a payment made up from coins ${why}`, 'wrong_shape');
  const usdc = expect.usdcType ? normalizeStructTag(expect.usdcType) : refuse('no USDC type is configured', 'bad_type');
  const own = new Set((expect.usdcCoins ?? refuse('coins are gathered only once they have been read from the chain as this wallet’s own USDC', 'coins_unchecked')).map((c) => normalizeSuiAddress(c)));
  const used = new Set<number>();
  const inputOf = (raw: unknown, what: string): number => {
    const a = raw as Raw;
    if (a.$kind === 'GasCoin') refuse('the transaction uses the gas coin, which belongs to the gas sponsor', 'uses_gas_coin');
    if (a.$kind !== 'Input' || !args[a.Input as number]) return refuse(`${what} must be an input of the transaction`, 'bad_argument');
    return a.Input as number;
  };
  const once = (raw: unknown, what: string): Arg => {
    const i = inputOf(raw, what);
    if (used.has(i)) refuse(`${what} reuses an input`, 'bad_argument');
    used.add(i);
    return args[i];
  };
  const result = (raw: unknown, command: number, what: string) => {
    if (from(raw) !== command) refuse(`${what} is not the balance gathered here`, 'bad_argument');
  };
  const call = (i: number, target: string, n: number): unknown[] => {
    if (nameOf(i) !== `${F}::${target}`) shape(`has something else where 0x2::${target} belongs`);
    const m = (commands[i] as Extract<TxData['commands'][number], { $kind: 'MoveCall' }>).MoveCall;
    if (m.typeArguments.length !== 1 || normalizeStructTag(m.typeArguments[0]) !== usdc) refuse('a payment may move USDC only (D6)', 'wrong_asset');
    if (m.arguments.length !== n) refuse(`0x2::${target} takes ${n} arguments`, 'bad_argument');
    return m.arguments;
  };
  const coins = new Set<string>();
  const coin = (raw: unknown) => {
    const c = once(raw, 'a coin gathered');
    if (c.kind !== 'object' || !c.owned) return refuse("only the wallet's own coins are gathered", 'bad_argument');
    if (!own.has(c.objectId)) refuse('a coin gathered is not one read as this wallet’s own USDC', 'foreign_coin');
    if (coins.has(c.objectId)) refuse('a coin is gathered twice', 'bad_argument');
    coins.add(c.objectId);
  };

  // 1. The wallet's own coins, merged into the first when there are several, and turned into a balance.
  let i = 0;
  let mergedInto: number | null = null;
  const first = commands[0];
  if (first.$kind === 'MergeCoins') {
    mergedInto = inputOf(first.MergeCoins.destination, 'the coin merged into');
    coin(first.MergeCoins.destination);
    if (first.MergeCoins.sources.length === 0) shape('merges nothing');
    first.MergeCoins.sources.forEach(coin);
    i = 1;
  }
  const into = i;
  const [whole] = call(i++, 'coin::into_balance', 1);
  if (mergedInto === null) coin(whole);
  else if (inputOf(whole, 'the merged coin') !== mergedInto) refuse('the balance is not made from the merged coin', 'bad_argument');
  if (coins.size > MAX_GATHERED_COINS) refuse(`one payment gathers at most ${MAX_GATHERED_COINS} coins`, 'too_many_coins');

  // 2. What the coins do not cover, from the wallet's own address balance.
  let redeemed = 0n;
  if (i !== splitAt) {
    const at = i;
    const w = once(call(i++, 'balance::redeem_funds', 1)[0], 'the withdrawal');
    if (w.kind !== 'withdrawal') return refuse('redeem_funds takes a withdrawal', 'bad_argument');
    if (w.from !== 'sender') refuse('a withdrawal from an allowance is not redeemed here', 'foreign_withdrawal');
    if (w.type !== usdc) refuse('the withdrawal and the asset differ', 'bad_argument');
    redeemed = w.amount;
    const [joined, part] = call(i++, 'balance::join', 2);
    result(joined, into, 'the balance joined into');
    result(part, at, 'the balance joined');
  }

  // 3. Exactly what the payment needs, split off once.
  if (i !== splitAt) shape('does more than gather the money before it pays');
  const [balance, needArg] = call(splitAt, 'balance::split', 2);
  result(balance, into, 'the balance split');
  const amount = once(needArg, 'the amount split off');
  if (amount.kind !== 'pure') return refuse('the amount split off must be a plain value', 'bad_argument');
  let need: bigint;
  try {
    need = BigInt(bcs.u64().parse(amount.bytes));
  } catch {
    return refuse('the amount split off could not be read', 'bad_argument');
  }
  if (need <= 0n || (i > into + 1 && (redeemed <= 0n || redeemed >= need))) refuse('the amounts gathered do not add up to this payment', 'wrong_amount');

  // 4. The payment, and last what is left: back to this wallet, or destroyed empty.
  const rest = splitAt + PAYMENT_COMMANDS + 1;
  if (commands.length !== rest + 1) shape('is the gathering, one payment and the rest going back, nothing more and nothing less');
  if (nameOf(rest) === `${F}::balance::destroy_zero`) {
    result(call(rest, 'balance::destroy_zero', 1)[0], into, 'the empty rest');
  } else {
    const [left, to] = call(rest, 'balance::send_funds', 2);
    result(left, into, 'the rest');
    const back = once(to, 'where the rest goes');
    let address: string | null = null;
    try {
      address = back.kind === 'pure' ? normalizeSuiAddress(bcs.Address.parse(back.bytes)) : null;
    } catch {
      address = null;
    }
    if (address !== sender) refuse('what is left of the coins must go back to the business wallet itself', 'wrong_recipient');
  }

  const renumber = (raw: unknown): unknown => {
    const a = raw as Raw;
    if (a.$kind === 'Input') used.add(a.Input as number);
    if (a.$kind !== 'Result' && a.$kind !== 'NestedResult') return raw;
    const [command, index] = a.$kind === 'Result' ? [a.Result as number, null] : (a.NestedResult as [number, number]);
    if (command < splitAt) refuse('the payment uses the gathered balance itself, not the amount split off for it', 'bad_argument');
    return index === null ? { $kind: 'Result', Result: command - splitAt } : { $kind: 'NestedResult', NestedResult: [command - splitAt, index] };
  };
  const payment = commands.slice(splitAt + 1, rest).map((c) => {
    if (c.$kind !== 'MoveCall') return shape(`has a ${c.$kind} inside the payment`);
    return { ...c, MoveCall: { ...c.MoveCall, arguments: c.MoveCall.arguments.map(renumber) } };
  }) as TxData['commands'];
  args.forEach((_, k) => {
    if (!used.has(k)) refuse('the transaction carries an input the payment does not use', 'bad_argument');
  });
  return { withdraw: { type: 'withdraw', asset: usdc, amountMinor: need.toString(), fromCoins: coins.size }, payment };
}

/** Nine commands of a conversion, in this order. */
const DEEPBOOK_SWAP_COMMANDS = 9;

/**
 * The strict reader for a conversion (expect.deepbookSwap). Every command, its
 * package, function, types and arguments are fixed; each input is used once
 * and every input is used. Anything else is refused.
 */
function describeDeepbookSwap(commands: TxData['commands'], args: Arg[], x: DeepbookSwapExpectation, sender: string): WalletAction[] {
  const hex = /^0x[0-9a-fA-F]{1,64}$/;
  if (!hex.test(x.packageId) || !hex.test(x.poolId) || !hex.test(x.wallet)) refuse('the conversion names no valid package, pool or wallet', 'bad_conversion');
  const amountIn = /^\d{1,20}$/.test(x.amountInMinor) ? BigInt(x.amountInMinor) : 0n;
  const minOut = /^\d{1,20}$/.test(x.minOutMinor) ? BigInt(x.minOutMinor) : 0n;
  if (amountIn <= 0n || minOut <= 0n) refuse('a conversion sells some of the coin for at least some USDC', 'bad_conversion');
  const wallet = normalizeSuiAddress(x.wallet);
  // The wallet converts its own coin and keeps what it gets.
  if (wallet !== sender) refuse('a conversion is sent by the business wallet itself', 'wrong_sender');
  const pkg = normalizeSuiAddress(x.packageId);
  const poolId = normalizeSuiAddress(x.poolId);
  const base = normalizeStructTag(x.baseType);
  const quote = normalizeStructTag(x.quoteType);
  const deep = normalizeStructTag(x.deepType);
  if (base === quote || base === deep || quote === deep) refuse('a conversion sells one coin for another', 'bad_conversion');
  if (commands.length !== DEEPBOOK_SWAP_COMMANDS) refuse('a conversion is the swap and its returns, nothing more and nothing less', 'wrong_shape');

  type Ref = { kind: 'input'; index: number } | { kind: 'result'; command: number; index: number };
  const ref = (raw: unknown): Ref => {
    const a = raw as { $kind: string; Input?: number; Result?: number; NestedResult?: [number, number] };
    if (a.$kind === 'GasCoin') refuse('the transaction uses the gas coin, which belongs to the gas sponsor', 'uses_gas_coin');
    if (a.$kind === 'Input') return { kind: 'input', index: a.Input as number };
    if (a.$kind === 'Result') return { kind: 'result', command: a.Result as number, index: 0 };
    if (a.$kind === 'NestedResult') return { kind: 'result', command: (a.NestedResult as [number, number])[0], index: (a.NestedResult as [number, number])[1] };
    return refuse('an argument of an unknown kind', 'bad_argument');
  };
  const used = new Set<number>();
  const input = (r: Ref, what: string): Arg => {
    if (r.kind !== 'input') return refuse(`${what} must be an input of the transaction`, 'bad_argument');
    if (used.has(r.index)) refuse(`${what} reuses an input`, 'bad_argument');
    used.add(r.index);
    return args[r.index] ?? refuse('an argument names a missing input', 'bad_argument');
  };
  const result = (r: Ref, command: number, index: number, what: string) => {
    if (r.kind !== 'result' || r.command !== command || r.index !== index) refuse(`${what} is not the coin this conversion made for it`, 'bad_argument');
  };
  const call = (i: number, target: string, types: string[], n: number): Ref[] => {
    const c = commands[i];
    if (c.$kind !== 'MoveCall') return refuse(`command ${i + 1} is a ${c.$kind}, which a conversion never needs`, 'command_not_allowed');
    const m = c.MoveCall;
    if (`${normalizeSuiAddress(m.package)}::${m.module}::${m.function}` !== target) refuse(`command ${i + 1} is not the conversion's ${target.split('::').slice(1).join('::')}`, 'command_not_allowed');
    if (m.typeArguments.length !== types.length || m.typeArguments.some((t, k) => normalizeStructTag(t) !== types[k])) refuse(`command ${i + 1} names a coin the conversion does not`, 'wrong_asset');
    if (m.arguments.length !== n) refuse(`command ${i + 1} takes ${n} arguments`, 'bad_argument');
    return m.arguments.map(ref);
  };
  const pureOf = <T>(arg: Arg, type: { parse(b: Uint8Array): T }, what: string): T => {
    if (arg.kind !== 'pure') return refuse(`${what} must be a plain value`, 'bad_argument');
    try {
      return type.parse(arg.bytes);
    } catch {
      return refuse(`${what} could not be read`, 'bad_argument');
    }
  };
  const toWallet = (arg: Arg, what: string) => {
    const to = normalizeSuiAddress(pureOf(arg, bcs.Address, what));
    if (to !== wallet) refuse(`${what} is not the business wallet`, 'wrong_recipient');
    return to;
  };
  const F = SUI_FRAMEWORK;

  // 1. Exactly the approved amount, from the wallet's own address balance.
  const [w] = call(0, `${F}::balance::redeem_funds`, [base], 1);
  const withdrawal = input(w, 'the amount sold');
  if (withdrawal.kind !== 'withdrawal' || withdrawal.from !== 'sender') refuse("the coin sold must come from the wallet's own balance", 'foreign_withdrawal');
  const wd = withdrawal as Extract<Arg, { kind: 'withdrawal' }>;
  if (wd.type !== base) refuse('the withdrawal is not the coin sold', 'wrong_asset');
  if (wd.amount !== amountIn) refuse('the amount sold is not the approved amount', 'wrong_amount');
  // 2. A coin of it. 3. An empty DEEP coin: DeepBook takes its fee in the coin sold.
  const [b] = call(1, `${F}::coin::from_balance`, [base], 1);
  result(b, 0, 0, 'the coin sold');
  call(2, `${F}::coin::zero`, [deep], 0);
  // 4. The swap, on the pinned pool, reverting below the approved minimum.
  const [poolArg, coinIn, deepIn, minArg, clockArg] = call(3, `${pkg}::pool::swap_exact_base_for_quote`, [base, quote], 5);
  const pool = input(poolArg, 'the pool');
  if (pool.kind !== 'object' || pool.owned || pool.objectId !== poolId) refuse('the pool is not the one this conversion was quoted on', 'wrong_pool');
  if ((pool as { mutable: boolean | null }).mutable !== true) refuse('the pool is passed with the wrong mutability', 'bad_argument');
  result(coinIn, 1, 0, 'the coin sold');
  result(deepIn, 2, 0, 'the fee coin');
  const min = pureOf(input(minArg, 'the minimum'), bcs.u64(), 'the minimum');
  if (BigInt(min) !== minOut) refuse('the minimum is not the one the owner approved', 'wrong_minimum');
  const clockIn = input(clockArg, 'the clock');
  if (clockIn.kind !== 'object' || clockIn.owned || clockIn.objectId !== CLOCK || clockIn.mutable !== false) refuse('the clock is not the clock', 'wrong_object');
  // 5–8. Whatever is unsold, and the USDC bought, back to the wallet and nobody else.
  const [left] = call(4, `${F}::coin::into_balance`, [base], 1);
  result(left, 3, 0, 'the unsold coin');
  const [leftBal, leftTo] = call(5, `${F}::balance::send_funds`, [base], 2);
  result(leftBal, 4, 0, 'the unsold coin');
  toWallet(input(leftTo, 'where the unsold coin goes'), 'where the unsold coin goes');
  const [bought] = call(6, `${F}::coin::into_balance`, [quote], 1);
  result(bought, 3, 1, 'the USDC bought');
  const [boughtBal, boughtTo] = call(7, `${F}::balance::send_funds`, [quote], 2);
  result(boughtBal, 6, 0, 'the USDC bought');
  toWallet(input(boughtTo, 'where the USDC goes'), 'where the USDC goes');
  // 9. The DEEP coin comes back empty, and is destroyed; if it is not empty the transaction fails.
  const [deepOut] = call(8, `${F}::coin::destroy_zero`, [deep], 1);
  result(deepOut, 3, 2, 'the fee coin');
  args.forEach((_, i) => {
    if (!used.has(i)) refuse('the transaction carries an input the conversion does not use', 'bad_argument');
  });

  return [
    { type: 'convert_withdraw', asset: base, symbol: x.baseSymbol, amountMinor: amountIn.toString() },
    { type: 'deepbook_swap', packageId: pkg, poolId, sell: { asset: base, symbol: x.baseSymbol, amountMinor: amountIn.toString() }, buy: { asset: quote, symbol: x.quoteSymbol }, minOutMinor: minOut.toString() },
    { type: 'convert_return', part: 'unsold', asset: base, symbol: x.baseSymbol, recipient: wallet },
    { type: 'convert_return', part: 'proceeds', asset: quote, symbol: x.quoteSymbol, recipient: wallet },
    { type: 'discard_empty_coin', asset: deep },
  ];
}
