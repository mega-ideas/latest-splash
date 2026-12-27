/**
 * Splashz's own company check: is it on. Pure, so the boot check (lib/env.ts),
 * the money gate and the screens read one rule.
 *
 * Production that launches USDC only (LAUNCH_SCOPE=stablecoin) always has it
 * on, whatever else is set: the boot check refuses a setting that says off.
 * Anywhere else it is on only when asked for (FEATURE_OWN_KYB=true, or the
 * older FEATURE_KYB_GATE=true), so a local site does not lock out its test
 * businesses.
 */
import { parseLaunchScope } from '../launch-scope-rules.ts';

export function ownKybOn(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production' && parseLaunchScope(env.LAUNCH_SCOPE) === 'stablecoin') return true;
  if (env.FEATURE_OWN_KYB === 'false') return false;
  return env.FEATURE_OWN_KYB === 'true' || env.FEATURE_KYB_GATE === 'true';
}

/** KYB_DOCUMENT_KEY as 32 bytes: 64 hex characters or base64. Null when it is missing or the wrong length. */
export function parseKybDocumentKey(value: string | undefined | null): Buffer | null {
  const text = (value ?? '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(text)) return Buffer.from(text, 'hex');
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) {
    const bytes = Buffer.from(text, 'base64');
    if (bytes.length === 32) return bytes;
  }
  return null;
}
