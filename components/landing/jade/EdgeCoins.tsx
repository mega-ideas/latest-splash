import { Coin, Disc, INK, IsoDefs, type CoinKind } from './kit';

const W = 2808;
const LEDGE = 196;
/** Dollars first, then the money of the places the page pays into. Every kind comes round before any comes twice as often. */
const KINDS: CoinKind[] = ['usdc', 'myr', 'usdt', 'usd', 'sgd', 'php', 'usdc', 'vnd', 'usdg', 'idr', 'eur', 'usdt', 'khr', 'usd', 'myr', 'usdb', 'sgd', 'usde'];
/** The coins that stand up and face the page: the ones people look for by their sign. */
const FACING: CoinKind[] = ['myr', 'usdc', 'eur', 'sgd', 'vnd', 'usd', 'php', 'khr', 'usdt', 'idr'];

/** The same "random" on the server and in the browser: a small counter that always starts from the same number. */
function dice(seed: number) {
  let n = seed;
  return (from: number, to: number) => {
    n = (n * 48271) % 2147483647;
    return from + ((to - from) * n) / 2147483647;
  };
}

/** The heaps: where each one is, how wide and how high. Between them the ledge is almost empty. */
const HEAPS = [[60, 140, 0.8], [560, 140, 0.95], [1010, 150, 1], [1330, 110, 0.7], [1690, 120, 0.8], [2130, 150, 1], [2560, 140, 0.8]];

type Piece = { id: string; x: number; y: number; turn?: number };
/** Heaps of coins from right to left, the later ones over the earlier, some of them turned to us. */
function pile(): Piece[] {
  const d = dice(20261225);
  // Drawn from a bag: every kind is used before the bag is filled again.
  const from = (all: CoinKind[]) => {
    let bag: CoinKind[] = [];
    return () => {
      if (!bag.length) bag = [...all];
      return bag.splice(Math.floor(d(0, bag.length)), 1)[0];
    };
  };
  const kind = from(KINDS);
  const facing = from(FACING);
  const out: Piece[] = [];
  const put = (id: string, x: number, y: number, turn = 0) => out.push({ id, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, turn: Math.round(turn) });
  const high = (x: number) => Math.max(...HEAPS.map(([c, w, h]) => h * Math.exp(-(((x - c) / w) ** 2))));
  // Where a coin stands: the front row leaves these free, so no sign is cut in half.
  const stands: number[] = [];
  const row = (y: number, step: number, most: number, clear = false) => {
    for (let x = W + 20; x > -40; x -= step * d(0.84, 1.2)) {
      const n = Math.round(most * high(x) * d(0.6, 1.1));
      if (clear && stands.some((s) => Math.abs(s - x) < 50)) continue;
      const k = kind();
      for (let i = 0; i < n; i++) put(`flat-${d(0, 1) < 0.3 ? kind() : k}`, x + d(-3.4, 3.4), y - i * 7.8);
    }
  };
  row(LEDGE - 22, 49, 6.2);
  row(LEDGE - 7, 57, 5);
  for (let x = W + 10; x > -40; x -= d(92, 176)) {
    const roll = d(0, 1);
    if (high(x) < 0.22) continue;
    stands.push(x);
    if (roll < 0.62) put(`us-${facing()}`, x, LEDGE - 17 - high(x) * 12, d(-11, 11));
    else put(`${roll < 0.82 ? 'left' : 'right'}-${facing()}`, x, LEDGE - 14);
  }
  row(LEDGE + 9, 62, 2.2, true);
  return out;
}
const PILE = pile();
const USED = [...new Set(PILE.map((p) => p.id))];

/** The hero ends on a ledge: every coin the page takes, in heaps. Decorative. */
export default function EdgeCoins() {
  return (
    <div className="jln-edge" aria-hidden>
      <svg width={W} height="250" viewBox={`0 0 ${W} 250`}>
        <IsoDefs />
        <defs>
          {USED.map((id) => {
            const [way, kind] = id.split('-') as ['flat' | 'us' | 'left' | 'right', CoinKind];
            return (
              <g key={id} id={`jln-c-${id}`}>
                {way === 'flat' ? <Coin x={0} y={0} z={-4} r={22.5} h={7.5} kind={kind} /> : <Disc way={way} r={24.8} t={7} kind={kind} />}
              </g>
            );
          })}
        </defs>
        <path d={`M0 ${LEDGE + 8}H${W}V${LEDGE + 30}H0Z`} fill="var(--iso-pale-2)" />
        <path d={`M0 ${LEDGE - 26}H${W}V${LEDGE + 10}H0Z`} fill="var(--iso-pale-1)" />
        <path d={`M0 ${LEDGE - 26}H${W}M0 ${LEDGE + 10}H${W}M0 ${LEDGE + 30}H${W}`} stroke={INK} strokeWidth="1.8" />
        {PILE.map((p, k) => (
          <use key={k} href={`#jln-c-${p.id}`} transform={`translate(${p.x} ${p.y})${p.turn ? ` rotate(${p.turn})` : ''}`} />
        ))}
      </svg>
    </div>
  );
}
