/**
 * Whether NEAR Intents' live token list (the parsed body of GET /v0/tokens)
 * still names the coins Splash takes on one chain. Pure: no I/O, no key.
 *
 * Each coin must be there by its exact asset id, once, on its own chain, not
 * marked DEPRECATED, with its own symbol and decimals. A token must have the
 * contract Splash expects; a chain's own coin (BNB, ETH) must have none.
 * Any difference refuses the whole chain, with the reason.
 */
import { CHAIN_LABEL, ONE_CLICK_ASSETS, ONE_CLICK_ORIGINS, ROUTE_CHAIN, type OriginChain } from './near-origins.ts';

export type RouteAsset = { assetId: string; symbol: string; decimals: number; contract?: string };
export type TokenListCheck = { ok: true; assetIds: string[] } | { ok: false; reason: string };

type TokenEntry = { assetId?: unknown; blockchain?: unknown; symbol?: unknown; decimals?: unknown; contractAddress?: unknown };

export function checkRouteTokens(body: unknown, chain: OriginChain, wanted: readonly RouteAsset[]): TokenListCheck {
  if (!Array.isArray(body)) return { ok: false, reason: 'The route\'s token list could not be read.' };
  for (const want of wanted) {
    const name = `${want.symbol} on ${CHAIN_LABEL[chain]} (${want.assetId})`;
    const found = body.filter((t): t is TokenEntry => Boolean(t) && typeof t === 'object' && (t as TokenEntry).assetId === want.assetId);
    if (found.length === 0) return { ok: false, reason: `${name} is not on the route's token list.` };
    if (found.length > 1) return { ok: false, reason: `${name} is on the route's token list more than once.` };
    const [t] = found;
    if (t.blockchain !== ROUTE_CHAIN[chain]) return { ok: false, reason: `${name} is listed on another chain than ${ROUTE_CHAIN[chain]}.` };
    if (typeof t.symbol !== 'string' || /deprecated/i.test(t.symbol)) return { ok: false, reason: `${name} is marked DEPRECATED on the route's token list.` };
    if (t.symbol.trim().toUpperCase() !== want.symbol) return { ok: false, reason: `${name} is listed as ${t.symbol.slice(0, 40)}, not ${want.symbol}.` };
    if (t.decimals !== want.decimals) return { ok: false, reason: `${name} is listed with ${String(t.decimals).slice(0, 10)} decimals, not ${want.decimals}.` };
    if (want.contract) {
      if (typeof t.contractAddress !== 'string' || t.contractAddress.toLowerCase() !== want.contract) return { ok: false, reason: `${name} is listed with another token contract than ${want.contract}.` };
    } else if (t.contractAddress !== undefined && t.contractAddress !== null && t.contractAddress !== '') {
      return { ok: false, reason: `${name} is listed with a token contract, but it is the chain's own coin.` };
    }
  }
  return { ok: true, assetIds: wanted.map((a) => a.assetId) };
}

/** Every coin Splash takes on `chain`, checked together: all pass, or the chain is not offered. */
export function checkLaneTokenList(chain: OriginChain, body: unknown): TokenListCheck {
  return checkRouteTokens(body, chain, ONE_CLICK_ORIGINS.filter((o) => o.chain === chain).map((o) => ONE_CLICK_ASSETS[o.id] as RouteAsset));
}
