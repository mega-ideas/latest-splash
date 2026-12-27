import { useSyncExternalStore } from 'react';

/*
 * Whether the page has been opened (Sky, 27 Dec 2026). The opening screen
 * (Opening.tsx) covers the landing until everything on it is loaded; the hero's
 * story waits for it, so that nobody misses its first part.
 */
let open = false;
const heard = new Set<() => void>();

export const isOpen = () => open;
export function openUp() {
  open = true;
  heard.forEach((cb) => cb());
}
const subscribe = (cb: () => void) => {
  heard.add(cb);
  return () => {
    heard.delete(cb);
  };
};
export const useOpened = () => useSyncExternalStore(subscribe, isOpen, () => false);
