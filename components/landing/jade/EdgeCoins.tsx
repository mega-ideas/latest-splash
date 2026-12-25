import { Coin, Disc, INK, IsoDefs, type CoinKind } from './kit';

const W = 2808;
const LEDGE = 196;
const KINDS: CoinKind[] = ['usdc', 'usdt', 'usd', 'usdc', 'usdg', 'php', 'usdb', 'usd', 'idr', 'usde'];

/** The same "random" on the server and in the browser: a small counter that always starts from the same number. */
function dice(seed: number) {
  let n = seed;
  return (from: number, to: number) => {
    n = (n * 48271) % 2147483647;
    return from + ((to - from) * n) / 2147483647;
  };
}

/** The heaps: where each one is, how wide and how high. Between them the ledge is almost empty. */
const HEAPS = [[60, 150, 0.8], [600, 150, 0.9], [1090, 170, 1], [1420, 120, 0.6], [1700, 130, 0.85], [2150, 170, 1], [2560, 150, 0.8]];

type Piece = { id: string; x: number; y: number; turn?: number };
/** Heaps of coins from right to left, the later ones over the earlier, some of them turned to us. */
function pile(): Piece[] {
  const d = dice(20261225);
  const kind = () => KINDS[Math.floor(d(0, KINDS.length))];
  const out: Piece[] = [];
  const put = (id: string, x: number, y: number, turn = 0) => out.push({ id, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, turn: Math.round(turn) });
  const high = (x: number) => Math.max(...HEAPS.map(([c, w, h]) => h * Math.exp(-(((x - c) / w) ** 2))));
  const row = (y: number, step: number, most: number) => {
    for (let x = W + 20; x > -40; x -= step * d(0.84, 1.2)) {
      const n = Math.round(most * high(x) * d(0.6, 1.1));
      const k = kind();
      for (let i = 0; i < n; i++) put(`flat-${d(0, 1) < 0.24 ? kind() : k}`, x + d(-4.5, 4.5), y - i * 10.4);
    }
  };
  row(LEDGE - 24, 64, 7);
  row(LEDGE - 6, 74, 5);
  for (let x = W + 10; x > -40; x -= d(150, 290)) {
    const roll = d(0, 1);
    if (high(x) < 0.2) continue;
    if (roll < 0.5) put(`us-${kind()}`, x, LEDGE - 22 - high(x) * 14, d(-24, 24));
    else put(`${roll < 0.76 ? 'left' : 'right'}-${kind()}`, x, LEDGE - 20);
  }
  row(LEDGE + 12, 112, 2.2);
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
                {way === 'flat' ? <Coin x={0} y={0} z={-5} r={30} h={10} kind={kind} /> : <Disc way={way} r={33} kind={kind} />}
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
