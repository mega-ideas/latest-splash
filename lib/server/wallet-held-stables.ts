/**
 * The Sui-issued stablecoins a business wallet keeps as they are
 * (lib/funding/sui-stablecoins.ts), read for the Wallet page: each coin's
 * balance on chain, and what of it is held or blocked by the deposit checks.
 * Mainnet only: those coin types do not exist on testnet.
 */
import 'server-only';

import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';

import { SUI_HELD_STABLES, type SuiHeldStable } from '@/lib/funding/sui-stablecoins';
import { heldUsdcMinor } from '@/lib/server/wallet-funding-store';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export async function heldStableBalances(db: DrizzleDb, orgId: string, wallet: string, env: NodeJS.ProcessEnv = process.env): Promise<Array<{ asset: SuiHeldStable; totalMinor: bigint; heldMinor: bigint }>> {
  if ((env.SUI_NETWORK ?? '').trim().toLowerCase() !== 'mainnet') return [];
  const { suiClient } = await import('@/lib/sui');
  const owner = normalizeSuiAddress(wallet);
  return Promise.all(
    SUI_HELD_STABLES.map(async (c) => {
      const coinType = normalizeStructTag(c.coinType);
      const { balance } = await suiClient.core.getBalance({ owner, coinType });
      // Same query as USDC's holds, by coin type: held and blocked deposits of this business.
      const held = await heldUsdcMinor(db, { orgId, usdcType: coinType });
      return { asset: c.asset, totalMinor: BigInt(balance.coinBalance) + BigInt(balance.addressBalance), heldMinor: held };
    }),
  );
}
