import { useEffect, useState, type RefObject } from 'react';

import { hold } from './held';
import { BLOCK, FOOT, PLAN } from './StreetScene';

/*
 * How the street moves (Sky, 26 Dec 2026). Its stops, one push of the wheel
 * each: 0 the last floor of the lift above, 1 the bank, 2 on the road, 3 the
 * app, 4 on the road, 5 Splash. Between 0 and 1 the jade closes round the pile
 * the banks charge, the bank comes up out of it, and the street opens. Only when
 * all of that stands still does the payment drive in along the road.
 */
export const LAST = 5;
/** Which part of the story every stop of the page shows. What a customer thinks on a Saturday takes two pushes of the wheel (Sky, 27 Dec 2026). */
export const WAY = [0, 1, 2, 2, 3, 4, 5];
const LEGS = WAY.length - 1;
/** Of the way between the two Saturday stops: the second half of the thought. */
const THEN = WAY.lastIndexOf(2) - 0.5;
/** At the last house, how long until the light is green, in ms: nobody goes on before that. */
const SAFE_IN = 3700;
const clamp = (v: number, most = 1) => Math.min(most, Math.max(0, v));
/** How far one part of a move is, eased at both ends. */
const part = (v: number, from: number, to: number) => {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
/** Seconds from the lift to the bank, and from one stop to the next. */
const [OPEN, WALK] = [3.9, 1.5];
/** Of the way from the lift to the bank: when the street stands, and the ride may come. */
const READY = 0.7;
/** Every stop has a little rest, for whoever scrolls slowly. */
const track = (v: number) => {
  const k = Math.min(LEGS - 1, Math.floor(v));
  return WAY[k] + (WAY[k + 1] - WAY[k]) * clamp((v - k - 0.12) / 0.76);
};
/** The way along the street, on the screen. */
const [AX, AY] = [0.866, 0.5];
/**
 * Where the camera stands at each stop from the bank on, and how far the ride is
 * ahead of it, in the drawing's units. Past the app it waits just behind the box
 * the app keeps the money in, not in front of it (Sky, 26 Dec 2026).
 */
const CAMERA = [0, 0.5, 1, 1.29, 2];
const AHEAD = [0, 250, 0, 130, 0];

/** What is on the screen: which stop has the word (or none, while the street moves), whose air it is, whether the whole of a thought is said, and whether the payment has come to your wallet. */
export type Street = { stop: number | null; air: 0 | 1 | 2; then: boolean; paid: boolean };

/** A diamond as wide as the tiles of these drawings. */
const diamond = (x: number, y: number, w: number) => [[x, y - w * 0.577], [x + w, y], [x, y + w * 0.577], [x - w, y], [x, y - w * 0.577]].map((p) => p.map((v) => `${v.toFixed(1)}px`).join(' ')).join(', ');

export function useStreet(root: RefObject<HTMLElement | null>, still: boolean, near: boolean): Street {
  const [now, setNow] = useState<Street>({ stop: null, air: 0, then: false, paid: false });
  useEffect(() => {
    if (!near) return;
    const el = root.current!;
    const get = (c: string) => el.querySelector<HTMLElement>(c)!;
    const [pin, sheet, rim, view, road, ground, bank, rest, ride] = ['.jlw-pin', '.jlw-sheet', '.jlw-rim', '.jlw-view', '.jlw-road', '.jlw-ground', '.jlw-bank', '.jlw-rest', '.jlw-ride'].map(get);
    const [body, turns] = [el.querySelector<SVGElement>('.jlw-body')!, el.querySelectorAll<SVGElement>('.jlw-wheel')];
    let [raf, pos, last, said, paid, since] = [0, -1, 0, '', false, 0];
    /** Where the pile of the banks stands in the lift, from the left top of the window. */
    let from = { x: 0, y: 0 };

    const draw = (at: number, moving: boolean) => {
      const t = clamp(at / READY);
      const drive = clamp((at - READY) / (1 - READY));
      pin.style.visibility = t > 0.004 ? 'visible' : 'hidden';
      ride.style.visibility = drive > 0 ? 'inherit' : 'hidden';
      if (t <= 0.004) return;
      const [w, h] = [pin.offsetWidth, pin.offsetHeight];
      const u = road.offsetWidth / PLAN.w;
      const home = { x: road.offsetLeft + view.offsetLeft + (FOOT.x - PLAN.x) * u, y: road.offsetTop + view.offsetTop + (FOOT.y - PLAN.y) * u };
      const pile = document.querySelector('.jlv [data-pile]');
      if (pile && (t < 0.3 || !from.x)) {
        const [p, b] = [pile.getBoundingClientRect(), pin.getBoundingClientRect()];
        const zoom = b.width / w;
        from = { x: (p.left + p.width / 2 - b.left) / zoom, y: (p.bottom - b.top) / zoom - (p.width / zoom) * 0.3 };
      }
      // The jade closes round the pile, down to the size of the bank's floor, and then to nothing under it.
      const far = Math.max(from.x, w - from.x) + Math.max(from.y, h - from.y) / 0.577;
      const tile = FOOT.r * 1.12 * u;
      const hole = t < 0.42 ? far + (tile - far) * (1 - (1 - part(t, 0.02, 0.42)) ** 1.6) : tile * (1 - part(t, 0.5, 0.6));
      const cut = (r: number) => (r > 0.5 ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${diamond(from.x, from.y, r)})` : 'none');
      sheet.style.clipPath = cut(hole);
      rim.style.clipPath = cut(Math.max(0, hole - 15));
      // The bank comes up, the street opens round it, and the camera goes to its place.
      const up = part(t, 0.4, 0.62);
      bank.style.transform = `translateY(${((1 - up - 0.05 * Math.sin(Math.PI * part(t, 0.52, 0.72))) * 23).toFixed(3)}%)`;
      const open = part(t, 0.56, 0.86);
      ground.style.clipPath = open < 1 ? `polygon(${diamond((FOOT.x - PLAN.x) * u, (FOOT.y - PLAN.y) * u, Math.max(1, open * (w + h) * 1.25))})` : 'none';
      const pan = 1 - part(t, 0.58, 0.96);
      const [cx, cy] = [(from.x - home.x) * pan, (from.y - home.y) * pan];
      const grow = part(t, 0.78, 0.94);
      rest.style.opacity = grow.toFixed(3);
      rest.style.transform = `translateY(${((1 - grow) * 3).toFixed(3)}%)`;

      // Along the street, from one stop to the next.
      const leg = Math.max(0, at - 1);
      const k = Math.min(LAST - 2, Math.floor(leg));
      const way = part(leg - k, 0.12, 0.9);
      const on = (stops: number[]) => stops[k] + (stops[k + 1] - stops[k]) * way;
      const ahead = on(AHEAD) - 1080 * (1 - drive) ** 2.4;
      const go = on(CAMERA) * BLOCK;
      road.style.transform = `translate(${(cx - go * AX * u).toFixed(2)}px, ${(cy - go * AY * u).toFixed(2)}px)`;
      ride.style.transform = `translate(${(cx + ahead * AX * u).toFixed(2)}px, ${(cy + ahead * AY * u).toFixed(2)}px)`;
      const gone = go + ahead;
      turns.forEach((wheel) => { wheel.style.transform = `rotate(${(gone * 4.2).toFixed(1)}deg)`; });
      body.style.transform = `translateY(${moving ? (Math.sin(gone / 15) * 1.1).toFixed(2) : 0}px)`;
    };

    const frame = (time: number) => {
      const b = el.getBoundingClientRect();
      const v = clamp(-b.top / (b.height / (LEGS + 1)), LEGS);
      const to = track(v);
      const dt = Math.min(64, time - last) / 1000;
      last = time;
      if (still || pos < 0 || b.top > 1) pos = still ? Math.round(to) : b.top > 1 ? 0 : to;
      else {
        const [low, far] = [Math.min(pos, to), Math.max(1, Math.abs(to - pos))];
        // Coming back up to the lift it closes a little faster than it opened.
        const most = (dt * far) / (low < 1 ? (to > pos ? OPEN : OPEN * 0.62) : WALK);
        pos += Math.max(-most, Math.min(most, to - pos));
      }
      draw(pos, pos !== to);
      // The words go before the street moves, and come when it has nearly stopped.
      const near = Math.round(pos);
      const coming = (to - pos) * (near - pos) >= 0;
      const stop = near > 0 && Math.abs(pos - near) < (near === 1 && pos < 1 ? (coming ? 1 - READY - 0.04 : 0.05) : coming ? 0.14 : 0.035) ? near : null;
      const air = pos < 2.45 ? 0 : pos < 4.45 ? 1 : 2;
      // The tuk-tuk has stopped at the last house: the money goes in. It is back on it once the page has gone back a whole stop.
      const was = paid;
      paid = pos > LAST - 0.02 || (paid && pos > LAST - 0.96);
      if (paid && !was) since = time;
      const then = v > THEN;
      if (said !== `${stop} ${air} ${then} ${paid}`) {
        said = `${stop} ${air} ${then} ${paid}`;
        setNow({ stop, air, then, paid });
      }
      // Nobody goes on before the ride comes in, before it is where it was going, or before the money is safe.
      hold(el, !still && b.top <= 1 && ((to > pos && (pos < 1 ? pos < READY + 0.04 : to - pos > (to === LAST ? 0.02 : 0.14))) || (paid && time - since < SAFE_IN)), time);
      raf = requestAnimationFrame(frame);
    };
    // A busy phone can report off and on the screen together: the last word counts.
    const io = new IntersectionObserver((all) => {
      cancelAnimationFrame(raf);
      pos = -1;
      hold(el, false, 0);
      if (all[all.length - 1].isIntersecting) raf = requestAnimationFrame(frame);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
      hold(el, false, 0);
    };
  }, [root, still, near]);
  return now;
}
