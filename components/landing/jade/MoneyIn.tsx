'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import Image from 'next/image';
import { Info } from 'lucide-react';

import '@/styles/jade-landing-c.css';

type Chain = {
  id: string;
  name: string;
  tokens: string[];
  coin: string;
  label: string;
};

// Bitcoin is left out on purpose: it is offered only once a live quote exists (BRIEF §6).
const CHAINS: Chain[] = [
  {
    id: 'eth',
    name: 'Ethereum',
    tokens: ['coin-usdc', 'coin-usdt', 'coin-eth'],
    coin: 'coin-usdt',
    label: 'From Ethereum, as USDT',
  },
  {
    id: 'sol',
    name: 'Solana',
    tokens: ['coin-usdc', 'coin-usdt', 'img-logo-solana'],
    coin: 'coin-usdc',
    label: 'From Solana, as USDC',
  },
  {
    id: 'tron',
    name: 'Tron',
    tokens: ['coin-usdt', 'coin-tron'],
    coin: 'coin-tron',
    label: 'From Tron, as USDT',
  },
];

type Line = { d: string; on?: boolean; off?: boolean; end: [number, number] };

/*
 * Lines from each way in (Ethereum, Solana, Tron, bank or card) into the
 * machine, and from the machine out to the three balance rows. Measured from
 * the laid-out boxes, drawn behind everything, redrawn on resize. Desktop
 * only (the stage stacks below 1101px); still under reduced motion (CSS).
 */
function useLines(stage: RefObject<HTMLDivElement | null>, active: string) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const draw = () => {
      const box = el.getBoundingClientRect();
      const machine = el.querySelector<HTMLElement>('.jl-mi-machine img');
      // On laptops styles/fit.css zooms the page, so measured sizes go back to the stage's own pixels.
      const k = box.width / el.offsetWidth || 1;
      if (!machine || el.offsetWidth < 1000) return setLines([]);
      const m = machine.getBoundingClientRect();
      const x = (v: number) => Math.round((v - box.left) / k);
      const y = (v: number) => Math.round((v - box.top) / k);
      // The hopper's mouth and the truck, as fractions of the artwork.
      const inX = x(m.left + m.width * 0.3);
      const inY = y(m.top + m.height * 0.42);
      const outX = x(m.left + m.width * 0.86);
      const outY = y(m.top + m.height * 0.86);
      const out: Line[] = [];
      el.querySelectorAll<HTMLElement>('.jl-chain').forEach((c) => {
        const r = c.getBoundingClientRect();
        const sx = x(r.right);
        const sy = y(r.top + r.height / 2);
        const mid = (sx + inX) / 2;
        out.push({
          d: `M${sx} ${sy} C${mid} ${sy} ${mid} ${inY} ${inX} ${inY}`,
          on: c.dataset.chain === active,
          off: c.classList.contains('jl-chain-off'),
          end: [sx, sy],
        });
      });
      el.querySelectorAll<HTMLElement>('.jl-bal-row').forEach((b) => {
        const r = b.getBoundingClientRect();
        const ex = x(r.left);
        const ey = y(r.top + r.height / 2);
        const mid = (outX + ex) / 2;
        out.push({
          d: `M${outX} ${outY} C${mid} ${outY} ${mid} ${ey} ${ex} ${ey}`,
          off: b.classList.contains('jl-bal-row-soon'),
          end: [ex, ey],
        });
      });
      setLines(out);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stage, active]);
  return lines;
}

/** "Hold dollars, not tokens.": the chain picker beside the settlement machine and a sample balance. */
export default function MoneyIn() {
  const [chain, setChain] = useState('tron');
  const active = CHAINS.find((c) => c.id === chain) ?? CHAINS[0];
  const stage = useRef<HTMLDivElement>(null);
  const lines = useLines(stage, chain);
  return (
    <div className="jl-mi-stage jlc-mi" ref={stage}>
      <svg className="jlc-mi-lines" aria-hidden focusable="false">
        {lines.map((l, k) => (
          <g key={k}>
            <path d={l.d} data-on={l.on ? 'true' : undefined} data-off={l.off ? 'true' : undefined} />
            <circle cx={l.end[0]} cy={l.end[1]} r={3.5} />
          </g>
        ))}
      </svg>
      <div className="jl-card jl-mi-panel jl-mi-pay">
        <span className="jl-kicker">Pay in from</span>
        <h3 className="jl-mi-title">Any wallet, any chain</h3>
        <div className="jl-chain-list" role="group" aria-label="Pick a chain to see how it lands">
          {CHAINS.map((c) => (
            <button key={c.id} type="button" className="jl-chain" data-chain={c.id} aria-pressed={chain === c.id} onClick={() => setChain(c.id)}>
              <span>
                <b>{c.name}</b>
                <span>Any wallet or exchange</span>
              </span>
              <span className="jl-chain-tokens" aria-hidden>
                {c.tokens.map((t) => (
                  <Image key={t} src={`/jade/landing/${t}.webp`} alt="" width={22} height={22} />
                ))}
              </span>
            </button>
          ))}
          <div className="jl-chain jl-chain-off">
            <span>
              <b>Bank or card</b>
              <span>Apple Pay, Google Pay too</span>
            </span>
            <span className="jl-pill jl-pill-coming" style={{ marginLeft: 'auto' }}>
              Coming
            </span>
          </div>
        </div>
        <p className="jl-mi-note">
          <Info size={14} aria-hidden style={{ flex: 'none', marginTop: 2 }} />
          Splash adds no fee. Anything that is not USDC becomes USDC on the way in.
        </p>
      </div>

      <div className="jl-mi-machine">
        <Image
          src="/jade/landing/art-settlement-machine.webp"
          alt="Splash settlement machine turning tokens into one dollar balance"
          width={1000}
          height={718}
          sizes="(max-width: 767px) 90vw, 560px"
          style={{ width: '100%', height: 'auto', maxWidth: 560 }}
        />
      </div>

      <div className="jl-card jl-mi-panel">
        <span className="jl-kicker">Your balance · Sample</span>
        <div className="jl-bal">
          $12,480<small>.20</small>
        </div>
        <div className="jl-bal-row">
          <Image src="/jade/landing/coin-usdc.webp" alt="" width={28} height={28} />
          <span>
            <b>USDC</b>
            <span>In your Splash wallet</span>
          </span>
          <span className="jl-mono">9,980.20</span>
        </div>
        <div className="jl-bal-row" aria-live="polite">
          <Image src={`/jade/landing/${active.coin}.webp`} alt="" width={28} height={28} />
          <span>
            <b>{active.label}</b>
            <span>Now held as USDC</span>
          </span>
          <span className="jl-mono">+2,500.00</span>
        </div>
        <div className="jl-bal-row jl-bal-row-soon">
          <Image src="/jade/landing/coin-myrc.webp" alt="" width={28} height={28} />
          <span>
            <b>MYRC · ringgit</b>
            <span>Malaysian ringgit stablecoin</span>
          </span>
          <span className="jl-pill jl-pill-next" style={{ marginLeft: 'auto' }}>
            Soon
          </span>
        </div>
        <p className="jl-mi-note">Fees paid in USDC. No gas token to buy.</p>
      </div>
    </div>
  );
}
