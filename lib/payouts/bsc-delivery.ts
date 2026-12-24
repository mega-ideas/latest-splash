/**
 * Splash's own read of BNB Chain (chain id 56) for a payout to a supplier:
 * did the route's delivery transaction pay the supplier, in the token asked
 * for, at least the quote's least amount, deep enough in the chain? Only a
 * `confirmed` answer here lets a payout be "paid" (BSC build spec 5.1 step 5).
 * And, when a supplier is added, whether its address holds code (a contract).
 *
 * The node is BSC_RPC_URL, or BNB Chain's public node (lib/funding/near-origins.ts
 * evmRpcUrl). Plain JSON-RPC, no library: eth_chainId, eth_getTransactionReceipt,
 * eth_blockNumber, eth_getCode. The funding reader (lib/server/funding-near-origin.ts)
 * reads the same way for money coming in; this is the same read for money
 * going out, kept in its own file.
 *
 *   confirmed   the receipt succeeded on chain 56, a Transfer log from the
 *               token's own contract to the supplier carries at least the least
 *               amount, and the block is at least BSC_CONFIRMATIONS deep.
 *   pending     not mined yet, or not deep enough yet. Read again.
 *   mismatch    it was mined, and it is not this payout: failed, another token,
 *               another recipient, or less than the least amount. Held for a person.
 *   unreadable  the node did not answer, answered nonsense, or is not chain 56.
 *               Never paid; read again.
 */
import { ERC20_TRANSFER_TOPIC } from '../server/funding-near-origin.ts';
import { BSC_CHAIN_ID } from '../funding/bsc.ts';
import { evmConfirmations, evmRpcUrl } from '../funding/near-origins.ts';
import { BSC_TOKEN_ASSET, type BscToken } from './near-bsc.ts';

type Fetcher = typeof fetch;
const HTTP_TIMEOUT_MS = 15_000;

export type DeliveryReading =
  | { state: 'confirmed'; txHash: string; deliveredUnits: bigint; blockNumber: bigint; confirmations: number }
  | { state: 'pending'; txHash: string; reason: string }
  | { state: 'mismatch'; txHash: string; reason: string }
  | { state: 'unreadable'; txHash: string; reason: string };

export interface BscReader {
  delivery(input: { txHash: string; token: BscToken; supplier: string; minUnits: bigint }): Promise<DeliveryReading>;
  /** true: code at the address; false: none; null: the node could not say. */
  isContract(address: string): Promise<boolean | null>;
}

class RpcDown extends Error {}

const hexQuantity = (v: unknown): bigint | null => (typeof v === 'string' && /^0x[0-9a-f]{1,64}$/i.test(v) ? BigInt(v) : null);
const padded = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;

export function bscReaderFromEnv(env: Record<string, string | undefined> = process.env, fetcher: Fetcher = fetch): BscReader {
  const url = evmRpcUrl('BSC', env);
  const depth = evmConfirmations('BSC', env);
  let id = 0;
  const call = async (method: string, params: unknown[]): Promise<unknown> => {
    if (!url) throw new RpcDown('no node');
    let response: Response;
    try {
      id += 1;
      response = await fetcher(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch {
      throw new RpcDown('unreachable');
    }
    if (!response.ok) throw new RpcDown(`http ${response.status}`);
    const body = (await response.json().catch(() => null)) as { result?: unknown; error?: unknown } | null;
    if (!body || typeof body !== 'object' || body.error) throw new RpcDown('error answer');
    return body.result ?? null;
  };
  const chainIsBsc = async (): Promise<boolean> => hexQuantity(await call('eth_chainId', [])) === BigInt(BSC_CHAIN_ID);

  return {
    async delivery({ txHash, token, supplier, minUnits }) {
      const hash = txHash.toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(hash)) return { state: 'mismatch', txHash, reason: 'The delivery reference is not a BNB Chain transaction hash.' };
      const contract = BSC_TOKEN_ASSET[token].contract.toLowerCase();
      try {
        if (!(await chainIsBsc())) return { state: 'unreadable', txHash: hash, reason: `The node is not BNB Chain (chain id ${BSC_CHAIN_ID}).` };
        const receipt = (await call('eth_getTransactionReceipt', [hash])) as { status?: unknown; blockNumber?: unknown; logs?: unknown } | null;
        if (!receipt) return { state: 'pending', txHash: hash, reason: 'BNB Chain has not mined the delivery yet.' };
        if (receipt.status !== '0x1') return { state: 'mismatch', txHash: hash, reason: 'The delivery transaction failed on BNB Chain.' };
        const block = hexQuantity(receipt.blockNumber);
        if (block === null) return { state: 'unreadable', txHash: hash, reason: 'The receipt has no block number.' };
        let delivered = 0n;
        for (const log of Array.isArray(receipt.logs) ? receipt.logs : []) {
          const l = log as { address?: unknown; topics?: unknown; data?: unknown; removed?: unknown };
          if (l.removed === true) continue;
          if (typeof l.address !== 'string' || l.address.toLowerCase() !== contract) continue;
          const topics = Array.isArray(l.topics) ? l.topics.map((t) => String(t).toLowerCase()) : [];
          if (topics.length !== 3 || topics[0] !== ERC20_TRANSFER_TOPIC || topics[2] !== padded(supplier)) continue;
          const value = hexQuantity(l.data);
          if (value === null) return { state: 'unreadable', txHash: hash, reason: 'A Transfer log has no amount that can be read.' };
          delivered += value;
        }
        if (delivered === 0n) return { state: 'mismatch', txHash: hash, reason: `The transaction paid no ${token} to the supplier on BNB Chain.` };
        if (delivered < minUnits) return { state: 'mismatch', txHash: hash, reason: `The supplier received less ${token} than the quote's least amount.` };
        const latest = hexQuantity(await call('eth_blockNumber', []));
        if (latest === null) return { state: 'unreadable', txHash: hash, reason: 'The node gave no latest block.' };
        const confirmations = latest >= block ? Number(latest - block + 1n) : 0;
        if (confirmations < depth) return { state: 'pending', txHash: hash, reason: `${confirmations} of ${depth} blocks deep.` };
        return { state: 'confirmed', txHash: hash, deliveredUnits: delivered, blockNumber: block, confirmations };
      } catch (error) {
        if (error instanceof RpcDown) return { state: 'unreadable', txHash: hash, reason: 'The BNB Chain node did not answer.' };
        throw error;
      }
    },
    async isContract(address) {
      try {
        if (!(await chainIsBsc())) return null;
        const code = await call('eth_getCode', [address.toLowerCase(), 'latest']);
        if (typeof code !== 'string' || !/^0x[0-9a-f]*$/i.test(code)) return null;
        return code.length > 2;
      } catch (error) {
        if (error instanceof RpcDown) return null;
        throw error;
      }
    },
  };
}
