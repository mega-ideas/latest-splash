/**
 * The Sui transaction that finishes a CCTP V2 top-up: it hands Circle's
 * attested message to Circle's own packages, which mint native USDC to the
 * recipient the burn named. Pure: it builds the transaction and nothing else.
 *
 * Whoever sends it only pays the gas. The recipient and the amount are inside
 * the message Circle signed, so the sender cannot change where the USDC goes
 * or how much is minted, and never holds it: Circle's packages mint straight
 * to the business's own Splash wallet.
 *
 * Sources (read 2026-12-19 from Sui mainnet):
 *   - The four calls, their order and their arguments are those of a real
 *     mint, sgdwxw4pB2QTzukPjxZzsAEDuhz1yKtpVLivkXbdvt8 (fixture
 *     tests/fixtures/cctp-sui-mint.json); 30 of the 50 most recent mints used
 *     exactly this path.
 *   - Signatures from the packages themselves:
 *       receive_message::receive_message(vector<u8>, vector<u8>, &mut State, &mut TxContext): Receipt
 *       handle_receive_message::prepare_mint<T>(Receipt, &State, &Clock): MintReceipt<T>
 *       handler::mint(&State, MintReceipt<USDC>, &State, &mut Treasury<USDC>, &DenyList, &mut TxContext): CompleteMintTicket<USDC, Auth>
 *       handle_receive_message::complete_mint<T, Auth>(CompleteMintTicket<T, Auth>, &State, &State)
 *     Receipt, MintReceipt and CompleteMintTicket have no abilities, so all
 *     four calls must be in one transaction: a mint cannot be left half done.
 *   - Package and object ids: Circle, "CCTP Sui packages and interfaces"
 *     (docs/mainnet-checks-2026-10.md §5). Initial shared versions: the real
 *     mint above.
 *
 * Mainnet only: the testnet objects' versions have not been read.
 */

import { Transaction } from '@mysten/sui/transactions';
import { fromHex } from '@mysten/sui/utils';

import { SUI_CCTP_DOMAIN } from '../payments/cctp.ts';
import { decodeMessageV2 } from '../payments/cctp-receipts.ts';

export const SUI_CCTP_MAINNET = {
  messageTransmitter: '0x16bcfcfc465f96281663a344641c017de84529370e11aa3879d0dce43ad6db87',
  tokenMessengerMinter: '0xeb14978abfe93a37c5d5bf86a0623b923553a5f0e794daac7724f1e2fdbfb830',
  stablecoinHandler: '0x185ed207c4d64fc594882ab927f9f3c6ff957aad03df8a731ba64378faeeb2bf',
  usdcType: '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
  messageTransmitterState: { objectId: '0x0c067f7d325e5b60e3179712e7783534ba1556cbb3d359d8161497e37689230c', initialSharedVersion: '824760979' },
  tokenMessengerMinterState: { objectId: '0x06fb166941cd7bc095edc019d054a753ec3f1e4c25f28f2ecc4a6cfa0a9b1167', initialSharedVersion: '824760982' },
  stablecoinHandlerState: { objectId: '0xa32de8a6dd0178fb05f662929d55cddb69a25c26bde4b83f89e36d17ead94c41', initialSharedVersion: '824760983' },
  usdcTreasury: { objectId: '0x57d6725e7a8b49a7b2a612f6bd66ab5f39fc95332ca48be421c3229d514a6de7', initialSharedVersion: '313333795' },
  denyList: { objectId: '0x0000000000000000000000000000000000000000000000000000000000000403', initialSharedVersion: '65624845' },
  clock: { objectId: '0x0000000000000000000000000000000000000000000000000000000000000006', initialSharedVersion: '1' },
} as const;

export class SuiMintError extends Error {}

const hexBytes = (value: string, what: string): Uint8Array => {
  if (!/^0x([0-9a-fA-F]{2})+$/.test(value)) throw new SuiMintError(`${what} is not hexadecimal bytes.`);
  return fromHex(value);
};

/**
 * The mint for one attested message. `message` and `attestation` are Circle's
 * own (GET /v2/messages), 0x hex. A message for another chain, or one that
 * cannot be read, is refused here instead of being sent to fail on chain.
 */
export function buildSuiMintTransaction(input: { message: string; attestation: string; network: 'mainnet' | 'testnet' }): Transaction {
  if (input.network !== 'mainnet') throw new SuiMintError('A CCTP mint can only be built for Sui mainnet.');
  const message = hexBytes(input.message, 'The message');
  const attestation = hexBytes(input.attestation, 'The attestation');
  // Circle signs with 65-byte signatures: an attestation is one or more of them.
  if (attestation.length === 0 || attestation.length % 65 !== 0) throw new SuiMintError('The attestation is not ready.');
  const decoded = decodeMessageV2(input.message);
  if (!decoded) throw new SuiMintError('That is not a CCTP V2 message.');
  if (decoded.destinationDomain !== SUI_CCTP_DOMAIN) throw new SuiMintError('That message is for another chain.');
  if (/^0x0{64}$/.test(decoded.nonce)) throw new SuiMintError('Circle has not attested that message yet.');

  const c = SUI_CCTP_MAINNET;
  const tx = new Transaction();
  const shared = (o: { objectId: string; initialSharedVersion: string }, mutable: boolean) =>
    tx.sharedObjectRef({ objectId: o.objectId, initialSharedVersion: o.initialSharedVersion, mutable });

  const messageArg = tx.pure.vector('u8', message);
  const attestationArg = tx.pure.vector('u8', attestation);
  const transmitterState = shared(c.messageTransmitterState, true);
  const minterState = shared(c.tokenMessengerMinterState, false);

  const [receipt] = tx.moveCall({
    target: `${c.messageTransmitter}::receive_message::receive_message`,
    arguments: [messageArg, attestationArg, transmitterState],
  });
  const [mintReceipt] = tx.moveCall({
    target: `${c.tokenMessengerMinter}::handle_receive_message::prepare_mint`,
    typeArguments: [c.usdcType],
    arguments: [receipt, minterState, shared(c.clock, false)],
  });
  const [ticket] = tx.moveCall({
    target: `${c.stablecoinHandler}::handler::mint`,
    arguments: [shared(c.stablecoinHandlerState, false), mintReceipt, minterState, shared(c.usdcTreasury, true), shared(c.denyList, false)],
  });
  tx.moveCall({
    target: `${c.tokenMessengerMinter}::handle_receive_message::complete_mint`,
    typeArguments: [c.usdcType, `${c.stablecoinHandler}::handler::Auth`],
    arguments: [ticket, minterState, transmitterState],
  });
  return tx;
}
