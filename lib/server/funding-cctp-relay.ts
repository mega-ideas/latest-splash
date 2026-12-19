/**
 * Splash sends the last step of a CCTP top-up and pays its gas (Sky, 19 Dec
 * 2026: "the network fee will be covered by Splash").
 *
 * The mint on Sui is a transaction anyone may send: Circle's packages check
 * Circle's signatures and mint to the wallet written in the burn, whoever the
 * sender is. So the relayer is only a sender and a gas payer. It is the
 * operator signer (AWS KMS in production), paying from its SUI address
 * balance, the same account the wallet gas sponsor uses.
 *
 * The wallet sponsor refuses every foreign package on purpose. This is the
 * one exception, and it is its own narrow check rather than a hole in that
 * one: `assertCircleMint` reads the bytes about to be signed and accepts only
 *   - the relayer as sender and gas owner, no gas coin, a capped budget;
 *   - exactly Circle's four calls, in order, in Circle's three packages;
 *   - no other command: no transfer, no split, no coin of the relayer's.
 * A transaction that cannot name a coin or another package cannot move the
 * relayer's money, and Circle decides who the mint pays.
 *
 * Nothing is believed from the request but the top-up's id. The message and
 * attestation come from Circle, the wallet from the top-up, and the arrival
 * is read back from Sui by `recordDeposit`.
 */
import { Transaction } from '@mysten/sui/transactions';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { buildSuiMintTransaction, SUI_CCTP_MAINNET, SuiMintError } from '../funding/cctp-sui-mint.ts';
import { cctpTopUpStatus, type CctpDeps, type InboundIris } from './funding-cctp.ts';
import { applySponsoredGas, type SponsoredGas } from './sui-v2-builders.ts';

/** At most 0.05 SUI of gas for one mint. Real mints use a small fraction. */
export const MINT_GAS_BUDGET_CAP_MIST = 50_000_000n;
export const MINT_GAS_BUDGET_MIST = 20_000_000n;

export class MintRelayRefused extends Error {}

export interface MintRelayer {
  readonly address: string;
  gasFor(): Promise<SponsoredGas>;
  sign(bytes: Uint8Array): Promise<string>;
  simulate(bytes: Uint8Array): Promise<{ success: boolean; error: string | null }>;
  execute(bytes: Uint8Array, signature: string): Promise<{ digest: string; success: boolean; error: string | null }>;
}

const EXPECTED_CALLS = [
  [SUI_CCTP_MAINNET.messageTransmitter, 'receive_message', 'receive_message'],
  [SUI_CCTP_MAINNET.tokenMessengerMinter, 'handle_receive_message', 'prepare_mint'],
  [SUI_CCTP_MAINNET.stablecoinHandler, 'handler', 'mint'],
  [SUI_CCTP_MAINNET.tokenMessengerMinter, 'handle_receive_message', 'complete_mint'],
] as const;

/** Refuses to let the relayer sign anything that is not exactly Circle's mint, paid from its own address balance. */
export function assertCircleMint(bytes: Uint8Array, relayer: string): void {
  const data = Transaction.from(bytes).getData();
  const me = normalizeSuiAddress(relayer);
  if (!data.sender || normalizeSuiAddress(data.sender) !== me) throw new MintRelayRefused('the relayer is not the sender');
  const gas = data.gasData;
  if (!gas.owner || normalizeSuiAddress(gas.owner) !== me) throw new MintRelayRefused('the relayer is not the gas owner');
  if ((gas.payment ?? []).length !== 0) throw new MintRelayRefused('the transaction names a gas coin');
  const budget = BigInt(gas.budget ?? 0);
  if (budget <= 0n || budget > MINT_GAS_BUDGET_CAP_MIST) throw new MintRelayRefused('the gas budget is outside the cap');
  if (data.commands.length !== EXPECTED_CALLS.length) throw new MintRelayRefused('the transaction is not the four mint calls');
  data.commands.forEach((command, i) => {
    const call = command.MoveCall;
    const [pkg, module, fn] = EXPECTED_CALLS[i];
    if (!call || normalizeSuiAddress(call.package) !== normalizeSuiAddress(pkg) || call.module !== module || call.function !== fn) {
      throw new MintRelayRefused(`command ${i + 1} is not ${module}::${fn}`);
    }
  });
}

type Refusal = { ok: false; status: number; code: string; error: string };
const refuse = (status: number, code: string, error: string): Refusal => ({ ok: false, status, code, error });

/**
 * Send the mint for a top-up whose burn Circle has attested. Returns the Sui
 * digest; the caller records the deposit from it. A dry run comes first, so a
 * mint that would fail (already minted, or Circle paused) costs no gas.
 */
export async function relayCctpMint(deps: CctpDeps & { iris: InboundIris; relayer: MintRelayer }, intentId: string) {
  const status = await cctpTopUpStatus(deps, intentId);
  if (!status.ok) return status;
  if (status.stage === 'arrived' || status.stage === 'checking') return refuse(409, 'already_arrived', 'This top-up has already arrived.');
  if (status.stage !== 'ready_to_mint' || !('mint' in status)) return refuse(409, 'not_ready', 'Circle has not confirmed this transfer yet.');

  let bytes: Uint8Array;
  try {
    const tx = buildSuiMintTransaction({ network: deps.network, message: status.mint.message, attestation: status.mint.attestation });
    applySponsoredGas(tx, deps.relayer.address, { ...(await deps.relayer.gasFor()), owner: deps.relayer.address, budget: MINT_GAS_BUDGET_MIST });
    bytes = await tx.build();
    assertCircleMint(bytes, deps.relayer.address);
  } catch (error) {
    if (error instanceof SuiMintError || error instanceof MintRelayRefused) return refuse(409, 'mint_refused', `The mint was not sent: ${error.message}.`);
    throw error;
  }

  const dry = await deps.relayer.simulate(bytes);
  if (!dry.success) {
    return refuse(409, 'mint_would_fail', 'The mint would not go through, so it was not sent. If the money is already in your wallet, report its arrival; otherwise try again shortly.');
  }
  const sent = await deps.relayer.execute(bytes, await deps.relayer.sign(bytes));
  if (!sent.success) return refuse(502, 'mint_failed', 'Sui did not accept the mint. Nothing was lost; try again shortly.');
  return { ok: true as const, intentId: status.intentId, digest: sent.digest, mintsMinor: status.mintsMinor, wallet: status.wallet };
}

/** The operator as relayer, or why there is none. Uses the wallet gas sponsor's switch: WALLET_GAS_SPONSOR=operator. */
export async function mintRelayerFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<{ ok: true; relayer: MintRelayer } | { ok: false; reason: string }> {
  const [{ walletSponsorFromEnv }, { liveChain }] = await Promise.all([import('./wallet-sponsor.ts'), import('./wallet-deps.ts')]);
  const made = await walletSponsorFromEnv(env);
  if (!made.ok) return made;
  const chain = liveChain();
  return {
    ok: true,
    relayer: {
      address: made.sponsor.address,
      gasFor: () => made.sponsor.gasFor(),
      sign: (bytes) => made.sponsor.sign(bytes),
      simulate: async (bytes) => {
        const r = await chain.simulate(bytes);
        return { success: r.success, error: r.error ?? null };
      },
      execute: async (bytes, signature) => {
        const r = await chain.execute(bytes, [signature]);
        return { digest: r.digest, success: r.success, error: r.error ?? null };
      },
    },
  };
}
