/**
 * Which wallet step should follow which, read from the org's signing
 * requests. Pure: lib/server/wallet-continue.ts gives it the stored requests.
 *
 * A step that executed and stored a `nextStep` (a nomination is followed by
 * the registration, a rotation by its confirmation, a confirmation by the
 * transfer of the old wallet's USDC) is stalled when no request for that next
 * purpose was opened after it, or every one opened has failed, expired or
 * been cancelled. A rotation that was cancelled after it executed is not
 * stalled: the business chose to stop it.
 */

export const WALLET_FOLLOW_UPS = ['register_wallet', 'confirm_wallet_rotation', 'rotation_transfer'] as const;
const CLOSED = ['failed', 'expired', 'cancelled'];

/** How long to wait before each new try: the node that is asked can be a moment behind the one that executed the step before. */
const NEXT_STEP_WAITS_MS = [700, 1500, 3000];
const TOO_EARLY = ['simulation_failed', 'not_opened'];

type Opened = { ok: boolean; code?: string; error?: string } | null;

/**
 * Open the step that follows one that just executed. The dry run of the next
 * step reads the chain, and right after an execution it may still show the
 * state before it, so a dry run that fails is tried again a few times. Any
 * other refusal is final. Nothing is signed here: a step that opens still
 * waits for its owners.
 */
export async function openWhenReady<T extends Opened>(open: () => Promise<T>, pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<T | { ok: false; code: string; error: string }> {
  const attempt = () => open().catch((error: unknown) => ({ ok: false as const, code: 'not_opened', error: error instanceof Error ? error.message : String(error) }));
  let result = await attempt();
  for (const ms of NEXT_STEP_WAITS_MS) {
    if (!result || result.ok || !TOO_EARLY.includes(result.code ?? '')) return result;
    await pause(ms);
    result = await attempt();
  }
  return result;
}

type RequestLike = { id: string; purpose: string; status: string; nextStep: unknown; createdAt: Date };

function nextPurpose(r: RequestLike): string | null {
  const next = r.nextStep as { purpose?: unknown } | null;
  const purpose = typeof next?.purpose === 'string' ? next.purpose : null;
  return purpose && (WALLET_FOLLOW_UPS as readonly string[]).includes(purpose) ? purpose : null;
}

export function stalledWalletStep<T extends RequestLike>(requests: T[]): { request: T; next: string } | null {
  const steps = requests
    .filter((r) => r.status === 'executed' && nextPurpose(r) !== null)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const last = steps[0];
  if (!last) return null;
  const next = nextPurpose(last) as string;
  const after = requests.filter((r) => r.id !== last.id && r.createdAt.getTime() >= last.createdAt.getTime());
  const isFollowed = after.some((r) => r.purpose === next && !CLOSED.includes(r.status));
  if (isFollowed) return null;
  const isRotationCancelled = last.purpose === 'rotate_wallet' && after.some((r) => r.purpose === 'cancel_wallet_rotation' && r.status === 'executed');
  if (isRotationCancelled) return null;
  return { request: last, next };
}
