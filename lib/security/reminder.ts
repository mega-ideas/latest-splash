/**
 * When Zeke reminds a person about their account's safety. Pure, so tests/security-status.test.mjs runs it as plain Node.
 */
import { nextStep, type SafetyStep, type SecurityStatus } from './status.ts';

const KEY = 'splash.security.reminder';
/** "Later" is three days. */
export const REMIND_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** The two pages a person opens to look around. Elsewhere they are in the middle of something. */
const PAGES = ['/dashboard', '/dashboard/wallet'];

export function reminderToShow(input: { status: Pick<SecurityStatus, 'steps'> | null; path: string | null; quietUntil: number; now: number }): SafetyStep | null {
  if (!input.status || input.now === 0 || input.now < input.quietUntil) return null;
  if (!input.path || !PAGES.includes(input.path)) return null;
  return nextStep(input.status);
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The time until which it stays away. 0 when never put away, or when the browser keeps nothing. */
export function readReminder(store: Store): number {
  try {
    const until = Number(store.getItem(KEY));
    return Number.isFinite(until) ? until : 0;
  } catch {
    return 0;
  }
}

export function writeReminder(store: Store, until: number): void {
  try {
    store.setItem(KEY, String(until));
  } catch {
    // A browser that keeps nothing shows the reminder again next time.
  }
}
