/**
 * May this business open this sealed file?
 *
 * The business is the session's (`requireSessionAccount`), never a name in the
 * request: a customer could otherwise ask about any other business, or about
 * the auditor, and learn who may open what. A request that names anyone but
 * the caller's own business is answered no, the same as a key id that does not
 * exist, so the answer tells nothing about others.
 */
import type { SealAdapter } from './seal.ts';

export async function businessMayOpen(seal: Pick<SealAdapter, 'canDecrypt'>, orgId: string, input: { policyId: string; identity?: string }): Promise<boolean> {
  const own = typeof orgId === 'string' ? orgId.trim().toLowerCase() : '';
  if (!own) return false;
  if (input.identity !== undefined && input.identity.trim().toLowerCase() !== own) return false;
  return seal.canDecrypt(input.policyId, own);
}
