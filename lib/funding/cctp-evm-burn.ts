/**
 * The two transactions an EVM wallet signs to fund a Splash wallet with USDC
 * over Circle's CCTP V2: an allowance for Circle's TokenMessengerV2, then the
 * burn. Pure: it builds calldata and nothing else. No network, no key.
 *
 * The business signs both in its own wallet (MetaMask and the like). Circle
 * burns the USDC on the source chain and mints native USDC on Sui to the mint
 * recipient named in the burn, which is the business's own Splash wallet.
 * Splash is never the recipient and never holds the money.
 *
 * Sources (read 2026-12-19):
 *   - circlefin/evm-cctp-contracts src/v2/TokenMessengerV2.sol:
 *     depositForBurn(uint256 amount, uint32 destinationDomain,
 *       bytes32 mintRecipient, address burnToken, bytes32 destinationCaller,
 *       uint256 maxFee, uint32 minFinalityThreshold)
 *   - Circle docs, "Contract addresses": TokenMessengerV2 is
 *     0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d on the chains below.
 *   - Circle docs, "USDC contract addresses": the native USDC tokens below.
 *   - A real burn on Base, block 72187184, tx 0x0601b511…e731: its calldata
 *     is the fixture in tests/cctp-evm-burn.test.mjs, reproduced byte for byte.
 *
 * Only the chains listed here can be burned from. Every other chain is
 * refused until its token and chain id have been read from Circle's pages.
 */

import { keccak_256 } from '@noble/hashes/sha3.js';
import { toHex } from '@mysten/sui/utils';

import { evmChecksumHolds, FUNDING_CHAINS, type CctpBurn, type CctpPeerChain } from '../payments/cctp.ts';

export const TOKEN_MESSENGER_V2 = '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d';

export type EvmBurnChain = 'ETHEREUM' | 'BASE' | 'ARBITRUM' | 'OP_MAINNET' | 'POLYGON_POS' | 'AVALANCHE';

/** EIP-155 chain id and Circle's native USDC on each chain a burn can start from. */
export const EVM_BURN_CHAINS: Record<EvmBurnChain, { chainId: number; usdc: string }> = {
  ETHEREUM: { chainId: 1, usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
  BASE: { chainId: 8453, usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
  ARBITRUM: { chainId: 42161, usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' },
  OP_MAINNET: { chainId: 10, usdc: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85' },
  POLYGON_POS: { chainId: 137, usdc: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359' },
  AVALANCHE: { chainId: 43114, usdc: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E' },
};

export const isEvmBurnChain = (v: unknown): v is EvmBurnChain => typeof v === 'string' && Object.hasOwn(EVM_BURN_CHAINS, v);

export class EvmBurnError extends Error {}

const selector = (signature: string) => toHex(keccak_256(new TextEncoder().encode(signature))).slice(0, 8);
export const APPROVE_SELECTOR = `0x${selector('approve(address,uint256)')}`;
export const DEPOSIT_FOR_BURN_SELECTOR = `0x${selector('depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32)')}`;

const UINT256_MAX = (1n << 256n) - 1n;
const UINT32_MAX = 0xffff_ffffn;

/** A number as one 32-byte word of calldata, without 0x. */
export function word(value: bigint, max = UINT256_MAX): string {
  if (value < 0n || value > max) throw new EvmBurnError('A number in the burn is out of range.');
  return value.toString(16).padStart(64, '0');
}

/** An EVM address as one 32-byte word of calldata, without 0x. Throws on a bad address or checksum. */
export function addressWord(address: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new EvmBurnError('An EVM address is 0x followed by 40 hexadecimal characters.');
  const body = address.slice(2);
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && !evmChecksumHolds(body)) {
    throw new EvmBurnError('That EVM address fails its checksum.');
  }
  return body.toLowerCase().padStart(64, '0');
}

function bytes32Word(value: string): string {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new EvmBurnError('A 32-byte value is 0x followed by 64 hexadecimal characters.');
  return value.slice(2).toLowerCase();
}

/** Calldata of ERC-20 approve(spender, amount): exactly `amount`, which must be more than zero, and never an unlimited one. */
export function encodeApprove(spender: string, amount: bigint): string {
  if (amount <= 0n || amount >= UINT256_MAX) throw new EvmBurnError('An allowance is for an exact amount.');
  return APPROVE_SELECTOR + addressWord(spender) + word(amount);
}

/** One transaction for the wallet to sign: no value is ever sent with it. */
export type EvmCall = { chainId: number; to: string; data: string; value: '0x0' };

export type EvmBurnCalls = {
  chain: EvmBurnChain;
  /** Lets TokenMessengerV2 take exactly the amount burned, and no more. */
  approve: EvmCall;
  burn: EvmCall;
};

/**
 * The approval and the burn for a planned transfer. `burn` is the planner's
 * own output (lib/payments/cctp.ts planFunding): this function re-checks what
 * it can, so a plan for another chain or another direction is refused here
 * instead of being signed.
 */
export function buildEvmBurnCalls(input: { chain: CctpPeerChain; amountMinor: bigint; burn: CctpBurn }): EvmBurnCalls {
  const { chain, amountMinor, burn } = input;
  if (!isEvmBurnChain(chain)) throw new EvmBurnError('USDC cannot be sent from that chain yet.');
  if (burn.sourceDomain !== FUNDING_CHAINS[chain].cctpDomain) throw new EvmBurnError('The burn was planned for a different chain.');
  if (burn.destinationDomain === burn.sourceDomain) throw new EvmBurnError('The burn names its own chain as the destination.');
  if (amountMinor <= 0n) throw new EvmBurnError('Enter an amount.');
  if (burn.maxFeeMinor < 0n || burn.maxFeeMinor >= amountMinor) throw new EvmBurnError('Circle’s fee limit must be less than the amount.');
  if (/^0x0{64}$/.test(burn.mintRecipient)) throw new EvmBurnError('The burn names no recipient.');
  const facts = EVM_BURN_CHAINS[chain];
  const approve = encodeApprove(TOKEN_MESSENGER_V2, amountMinor);
  const data =
    DEPOSIT_FOR_BURN_SELECTOR +
    word(amountMinor) +
    word(BigInt(burn.destinationDomain), UINT32_MAX) +
    bytes32Word(burn.mintRecipient) +
    addressWord(facts.usdc) +
    bytes32Word(burn.destinationCaller) +
    word(burn.maxFeeMinor) +
    word(BigInt(burn.minFinalityThreshold), UINT32_MAX);
  return {
    chain,
    approve: { chainId: facts.chainId, to: facts.usdc, data: approve, value: '0x0' },
    burn: { chainId: facts.chainId, to: TOKEN_MESSENGER_V2, data, value: '0x0' },
  };
}
