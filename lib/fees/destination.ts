/**
 * Where a payment goes, and the kind Splash's fee is charged as there
 * (Amendment A1 §2.3, §4; the A1 review).
 *
 * A quote is priced by the destination the payer chose, through the settle
 * paths' own kind rules (`settlementKind`: `address_registry::derive_kind`,
 * then `assert_kind_fits`), never by a kind typed in:
 *
 *   bank             a local-currency payout to a supplier's bank. It is paid
 *                    to the payout partner's registered deposit address, so
 *                    it is a BANK_PAYOUT.
 *   sui_wallet       a Sui address, declared WALLET;
 *   exchange         an exchange's deposit address, declared EXCHANGE;
 *   splash_business  a Splash business's wallet, declared SPLASH_BUSINESS.
 *                    For these three the address registry decides: a
 *                    registered business wallet is a free Splash-business
 *                    payment, a partner deposit address is refused (it is
 *                    only ever paid as a bank payout), and a "Splash
 *                    business" the registry does not hold is refused.
 *   cross_chain      a payment out through CCTP, a CROSS_CHAIN.
 *   near_intents_bsc a supplier paid USDT or USDC on BNB Chain (chain id 56)
 *                    through NEAR Intents 1Click (lib/server/bsc-payouts.ts).
 *                    No new fee kind on Sui: the five kinds are Move
 *                    constants (fee_config KIND_COUNT, address_registry
 *                    derive_kind), and on Sui this payment is the business
 *                    wallet paying the quote's own Sui deposit address, not
 *                    through CCTP. A plain address is declared WALLET or
 *                    EXCHANGE, and this one is EXCHANGE, the kind priced for
 *                    money that leaves Sui: a WALLET pays only for the proof
 *                    (Sky, 26 Dec 2026; it was WALLET while both cost the
 *                    same). A deposit address the registry holds as a
 *                    business wallet or a partner address is refused rather
 *                    than priced as another kind (decision A, 22 Dec 2026).
 *
 * An address is never classified without the registry's answer
 * (`RegistryClass`), and what the settle paths refuse throws here as it
 * aborts there (FeeKindMismatchError), so a quote cannot price a payment the
 * chain would refuse to settle.
 *
 * Pure and client-safe.
 */
import { evmChecksumHolds } from '../payments/cctp.ts';
import { FEE_KIND, FeeKindMismatchError, settlementKind, type FeeKind } from './schedule.ts';

export type PaymentDestination =
  | { readonly type: 'bank' }
  | { readonly type: 'sui_wallet' | 'exchange' | 'splash_business'; readonly address: string }
  | { readonly type: 'cross_chain' }
  /** `address` is the supplier's on BNB Chain (0x + 40 hex, lower case); the token is what the supplier receives there. */
  | { readonly type: 'near_intents_bsc'; readonly address: string; readonly token: 'USDT' | 'USDC' };

export type DestinationType = PaymentDestination['type'];

/** What a payment through NEAR Intents is declared as on Sui: the kind of a plain address that is priced for money leaving Sui. */
export const LEAVES_SUI_KIND = FEE_KIND.EXCHANGE;

/** What Splash's address registry holds for an address. */
export type RegistryClass = { readonly isBusinessWallet: boolean; readonly isPartnerAddress: boolean };

/** A local-currency payout to a supplier's bank account. */
export const BANK_DESTINATION: PaymentDestination = Object.freeze({ type: 'bank' });

const ADDRESS_TYPES = new Set<DestinationType>(['sui_wallet', 'exchange', 'splash_business']);
const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * An EVM address as typed: all lower case or all upper case carries no
 * checksum and is taken as typed; mixed case must pass its EIP-55 checksum.
 * Never the zero address. Lower case, or null.
 */
export function normalizeBscAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!EVM_ADDRESS.test(raw)) return null;
  const body = raw.slice(2);
  if (/^0{40}$/.test(body)) return null;
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && !evmChecksumHolds(body)) return null;
  return `0x${body.toLowerCase()}`;
}

/**
 * The kind a settle path charges a payment to `destination` as. `registry`
 * is what Splash's address registry holds for the destination's address; it
 * is required for an address destination and ignored otherwise. For
 * `near_intents_bsc` it is what the registry holds for the quote's Sui
 * deposit address, the address the Sui payment actually pays: absent before
 * the route has made one (a preview), and then the kind is EXCHANGE by the
 * rule above; present, it must classify as a plain address or this throws.
 */
export function destinationKind(destination: PaymentDestination, registry?: RegistryClass): FeeKind {
  switch (destination.type) {
    case 'bank':
      return settlementKind({ declared: FEE_KIND.BANK_PAYOUT, viaCctp: false, recipientIsBusinessWallet: false, recipientIsPartnerAddress: true });
    case 'cross_chain':
      return settlementKind({ declared: FEE_KIND.CROSS_CHAIN, viaCctp: true, recipientIsBusinessWallet: false, recipientIsPartnerAddress: false });
    case 'near_intents_bsc': {
      const kind = settlementKind({
        declared: LEAVES_SUI_KIND,
        viaCctp: false,
        recipientIsBusinessWallet: registry?.isBusinessWallet ?? false,
        recipientIsPartnerAddress: registry?.isPartnerAddress ?? false,
      });
      // A business wallet would settle as a free Splash-business payment: never what a route's deposit address is.
      if (kind !== LEAVES_SUI_KIND) throw new FeeKindMismatchError("a BNB Chain payout pays the route's own Sui deposit address, which Splash's registry holds as a business wallet; it is not paid");
      return kind;
    }
    default: {
      if (!registry) {
        throw new RangeError(`a ${destination.type} destination is classified by Splash's address registry; pass what it holds for ${destination.address}`);
      }
      const declared = destination.type === 'sui_wallet' ? FEE_KIND.WALLET : destination.type === 'exchange' ? FEE_KIND.EXCHANGE : FEE_KIND.SPLASH_BUSINESS;
      return settlementKind({
        declared,
        viaCctp: false,
        recipientIsBusinessWallet: registry.isBusinessWallet,
        recipientIsPartnerAddress: registry.isPartnerAddress,
      });
    }
  }
}

/** A destination from a request body, normalized, or null if it is not one. */
export function parseDestination(value: unknown): PaymentDestination | null {
  if (!value || typeof value !== 'object') return null;
  const { type, address } = value as { type?: unknown; address?: unknown };
  if (type === 'bank' || type === 'cross_chain') return { type };
  if (type === 'near_intents_bsc') {
    const token = (value as { token?: unknown }).token;
    const normalized = normalizeBscAddress(address);
    if (!normalized || (token !== 'USDT' && token !== 'USDC')) return null;
    return { type, address: normalized, token };
  }
  if (typeof type !== 'string' || !ADDRESS_TYPES.has(type as DestinationType)) return null;
  if (typeof address !== 'string') return null;
  const normalized = address.trim().toLowerCase();
  if (!SUI_ADDRESS.test(normalized)) return null;
  return { type: type as 'sui_wallet' | 'exchange' | 'splash_business', address: normalized };
}

/** What a customer calls a destination. */
export function destinationLabel(type: DestinationType): string {
  switch (type) {
    case 'bank':
      return 'a bank account';
    case 'sui_wallet':
      return 'a Sui wallet';
    case 'exchange':
      return 'an exchange';
    case 'splash_business':
      return 'a Splashz business';
    case 'near_intents_bsc':
      return 'a supplier on BNB Chain';
    default:
      return 'another chain';
  }
}

/**
 * Where a transfer-flow payment goes, from its recipient: a recipient paid
 * on the bank rail is a bank payout. The flow has no other rail; one it
 * cannot price throws rather than be quoted as a bank.
 */
export function destinationForRecipient(recipient: { readonly rail: string }): PaymentDestination {
  if (recipient.rail === 'bank') return BANK_DESTINATION;
  throw new RangeError(`a recipient on the ${recipient.rail} rail has no destination this flow can price`);
}
