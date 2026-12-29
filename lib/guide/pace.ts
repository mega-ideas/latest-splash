/**
 * When Zeke offers a guide by himself, and what this browser remembers about it. Pure, so tests/guides.test.mjs runs it as plain Node.
 *
 * Sky, 29 Dec 2026: the offer comes up after about 15 seconds, it can be closed, and a tick box stops it for good. It counts from the
 * last press or key, so it comes to somebody who has stopped, and never to somebody in the middle of typing.
 */
export const OFFER_AFTER_MS = 15_000;

const QUIET = 'splash.guide.quiet';
const PLACE = 'splash.guide.place';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type Place = { id: string; step: number; folded: boolean };

export function offerNow(input: { now: number; lastTouch: number; visible: boolean; busy: boolean }): boolean {
  return input.visible && !input.busy && input.now - input.lastTouch >= OFFER_AFTER_MS;
}

/** True when the person ticked "Do not show me this again". A browser that keeps nothing asks again. */
export function readQuiet(store: Store): boolean {
  try {
    return store.getItem(QUIET) === '1';
  } catch {
    return false;
  }
}

export function writeQuiet(store: Store, quiet: boolean): void {
  try {
    if (quiet) store.setItem(QUIET, '1');
    else store.removeItem(QUIET);
  } catch {
    // Nothing kept: the offer comes back next time.
  }
}

/** Where the person was in a guide, for this tab only: some steps open another page. */
export function readPlace(store: Store, steps: (id: string) => number): Place | null {
  try {
    const raw = JSON.parse(store.getItem(PLACE) ?? 'null') as Partial<Place> | null;
    if (!raw || typeof raw.id !== 'string' || !Number.isInteger(raw.step)) return null;
    const count = steps(raw.id);
    const step = raw.step as number;
    return count > 0 && step >= 0 && step < count ? { id: raw.id, step, folded: raw.folded === true } : null;
  } catch {
    return null;
  }
}

export function writePlace(store: Store, place: Place | null): void {
  try {
    if (place) store.setItem(PLACE, JSON.stringify(place));
    else store.removeItem(PLACE);
  } catch {
    // Nothing kept: the guide starts again from step 1.
  }
}
