/*
 * How the end of the street becomes the notes (Sky, 27 Dec 2026): the words go,
 * the button closes to a ball in the colour of the desk, the ball drops, and
 * where it lands it opens until it is the desk itself. One shape all the way: a
 * sheet as big as the window, cut to it, with an edge of ink under it. Times are
 * in seconds from the push that starts it; useStreet.ts keeps the clock.
 */
const [WORDS, BALL, UP, DOWN, LAND] = [0.2, 0.64, 0.8, 1.16, 1.26];
/** When all of it is desk, and the notes may land on it. */
export const SEED_OPEN = 1.95;
/** How long the notes take to land, in ms: until then nobody goes on. */
export const DESK = 1500;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** How far one part of the move is. */
const part = (t: number, from: number, to: number) => clamp((t - from) / (to - from));
const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A box by its middle, with round corners, cut out of a sheet of W by H. */
const cut = (W: number, H: number, x: number, y: number, w: number, h: number, r: number) =>
  `inset(${[y - h / 2, W - x - w / 2, H - y - h / 2, x - w / 2].map((v) => `${v.toFixed(1)}px`).join(' ')} round ${r.toFixed(1)}px)`;

export function seedOf(pin: HTMLElement) {
  const [edge, sheet, gold, button] = ['.jlw-seed-edge', '.jlw-seed', '.jlw-seed-gold', '.jlw-go'].map((c) => pin.querySelector<HTMLElement>(c)!);
  /** Where the button stood when it began. */
  let from: { x: number; y: number; w: number; h: number } | null = null;
  const stop = () => {
    if (!from) return;
    from = null;
    for (const el of [edge, sheet]) el.style.visibility = '';
    button.style.visibility = '';
  };
  const draw = (t: number) => {
    const [W, H] = [pin.offsetWidth, pin.offsetHeight];
    if (!from) {
      const [p, b] = [pin.getBoundingClientRect(), button.getBoundingClientRect()];
      const zoom = p.width / W;
      from = { x: (b.left + b.width / 2 - p.left) / zoom, y: (b.top + b.height / 2 - p.top) / zoom, w: b.width / zoom, h: b.height / zoom };
    }
    const on = t >= WORDS;
    for (const el of [edge, sheet]) el.style.visibility = on ? 'visible' : '';
    button.style.visibility = on ? 'hidden' : '';
    if (!on) return;
    const size = from.h * 1.06;
    const small = ease(part(t, WORDS, BALL));
    const floor = Math.max(from.y + size * 1.5, H * 0.8);
    const lift = ease(part(t, BALL, UP)) * size * 0.34;
    const fall = part(t, UP, DOWN) ** 2;
    const flat = Math.sin(Math.PI * part(t, DOWN, LAND));
    const open = part(t, LAND, SEED_OPEN);
    // As far as the corner that is furthest away.
    const far = 2 * Math.hypot(Math.max(from.x, W - from.x), Math.max(floor, H - floor)) + 20;
    const wide = open > 0 ? mix(size, far, open < 0.5 ? 4 * open ** 3 : 1 - (2 - 2 * open) ** 3 / 2) : 0;
    const w = wide || mix(from.w, size, small) * (1 - 0.1 * fall * (1 - flat) * (t < DOWN ? 1 : 0) + 0.26 * flat);
    const h = wide || mix(from.h, size, small) * (1 + 0.16 * fall * (t < DOWN ? 1 : 0) - 0.26 * flat);
    const y = mix(from.y - lift, floor, fall) + (wide ? 0 : (size - h) * 0.5 * flat);
    const r = wide ? wide / 2 : mix(18, Math.min(w, h) / 2, small);
    // The button's own hard shadow goes as it leaves the page.
    const under = 4 * (1 - small);
    sheet.style.clipPath = cut(W, H, from.x, y, w - 4, h - 4, Math.max(0, r - 2));
    edge.style.clipPath = cut(W, H, from.x, y + under / 2, w, h + under, r);
    gold.style.opacity = (1 - small).toFixed(3);
  };
  return { draw, stop };
}
