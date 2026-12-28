/*
 * Nobody runs past a story that is still being told (Sky, 27 Dec 2026). Routes
 * and the street say so on their own section while something moves that has to
 * be seen first; until it is done, a push of the wheel or a swipe down does not
 * go on. Going back up, keys, the scroll bar and the menu are always free, and
 * nothing holds for longer than MOST, however slow the computer is.
 */
const MOST = 9000;

/** Say on a section that its story is not told yet, or that it is. time is the clock of the frame. */
export function hold(el: HTMLElement, on: boolean, time: number) {
  if (on === el.hasAttribute('data-busy')) return;
  if (on) el.dataset.busy = String(Math.round(time));
  else delete el.dataset.busy;
}

/** Is a story still being told? */
export function held() {
  const el = document.querySelector<HTMLElement>('.jln main > section[data-busy]');
  return !!el && performance.now() - Number(el.dataset.busy) < MOST;
}
