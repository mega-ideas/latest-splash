import { travelRuleProviderFromEnv } from '../compliance/sumsub.ts';
import {
  CROSS_CHAIN_CLOSED_REASON,
  EXCHANGE_CLOSED_REASON,
  LAUNCH_SCOPE_CODE,
  LAUNCH_SCOPE_REASON,
  parseLaunchScope,
  type LaunchScope,
} from '../launch-scope-rules.ts';

export * from '../launch-scope-rules.ts';

/**
 * Which launch this deployment is (lib/launch-scope-rules.ts). Read from
 * process.env on every call, like the sweep switch, so tests can flip it;
 * lib/env.ts has already refused a bad value at boot.
 */
export function launchScope(): LaunchScope {
  return parseLaunchScope(process.env.LAUNCH_SCOPE);
}

export function stablecoinOnly(): boolean {
  return launchScope() === 'stablecoin';
}

/**
 * The one guard every fiat, settlement and treasury route calls, after
 * authentication and before anything is read into state or moved: the 403
 * in the stablecoin scope, otherwise null. A plain Response, so the module
 * loads under `node --test` without Next's runtime.
 */
export function refuseOutsideLaunchScope(): Response | null {
  if (!stablecoinOnly()) return null;
  return refusal(LAUNCH_SCOPE_REASON);
}

function refusal(error: string): Response {
  return new Response(
    JSON.stringify({ error, code: LAUNCH_SCOPE_CODE, scope: 'stablecoin' satisfies LaunchScope }),
    { status: 403, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
  );
}

/**
 * Whether an exchange account may be saved and paid. A payment to one carries a
 * Travel Rule message, so the USDC-only launch opens it only where the provider
 * that sends that message is set up. The full scope keeps its own gates
 * (lib/server/payment-compliance-gate.ts). Fails closed.
 */
export function exchangePaymentsOpen(env: NodeJS.ProcessEnv = process.env): boolean {
  if (parseLaunchScope(env.LAUNCH_SCOPE) !== 'stablecoin') return true;
  try {
    travelRuleProviderFromEnv(env);
    return true;
  } catch {
    return false;
  }
}

/**
 * The refusal for a kind of wallet recipient this launch does not open: another
 * chain always (USDC on Sui only), an exchange account without the Travel Rule
 * provider. Null otherwise, and always null in the full scope.
 */
export function refuseRecipientKindInScope(deliveryKind: unknown, env: NodeJS.ProcessEnv = process.env): Response | null {
  if (parseLaunchScope(env.LAUNCH_SCOPE) !== 'stablecoin') return null;
  if (deliveryKind === 'CROSS_CHAIN') return refusal(CROSS_CHAIN_CLOSED_REASON);
  if (deliveryKind === 'EXCHANGE' && !exchangePaymentsOpen(env)) return refusal(EXCHANGE_CLOSED_REASON);
  return null;
}
