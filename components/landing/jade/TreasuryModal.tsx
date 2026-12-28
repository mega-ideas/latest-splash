'use client';

import Image from 'next/image';
import { ArrowRight, BellRing, Coins, KeyRound, Landmark, LineChart, LockKeyhole, ShieldAlert, Undo2, UserRoundX, UsersRound, type LucideIcon } from 'lucide-react';

import { INTEREST, Modal } from './Bits';
import { AskButton } from './Ask';
import { Island } from './TreasuryScene';

type Row = [LucideIcon, string, string];
const Rows = ({ rows }: { rows: Row[] }) => (
  <dl>
    {rows.map(([Icon, k, v]) => (
      <div key={k}>
        <i aria-hidden>
          <Icon size={19} strokeWidth={2.2} />
        </i>
        <dt>{k}</dt>
        <dd>{v}</dd>
      </div>
    ))}
  </dl>
);

const KNOW: [LucideIcon, string][] = [
  [BellRing, 'Both are being prepared. We’ll tell you when each one opens for your business.'],
  [LineChart, 'Yield and rates change with the market. They aren’t guaranteed.'],
  [ShieldAlert, 'Vaults and lending carry smart contract risk. You see the risks of each one before you move money.'],
  [UserRoundX, 'Treasury is not available to US persons.'],
];

/**
 * "How Treasury works" (Sky, 25 Dec 2026): a night harbour with the two
 * islands, each standing on its own container. Splash's own treasury first,
 * then Bulan for the bigger money.
 */
export default function TreasuryModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How Treasury works" className="jln-tm" onClose={onClose}>
      <p className="jln-tm-lead">Your business has two kinds of idle money: a little left over this month, and a reserve someone manages.</p>
      <div className="jln-tm-grid">
        <article data-side="splash">
          <Island of="splash" />
          <div>
            <h3>
              <small>
                <Image src="/jade/splash-logo-white.png" alt="" width={24} height={24} /> On Splashz
              </small>
              Dollars you don&apos;t need this month
            </h3>
            <p>Move USDC from your balance into the stablecoin vault, or borrow against what you hold when cash is tight. It stays in your business wallet, and your owners approve every move.</p>
            <Rows
              rows={[
                [Coins, 'You move', 'USDC from your balance'],
                [LineChart, 'Yield or rate', 'Shown before you approve'],
                [Undo2, 'Take it back', 'To your Splashz balance'],
              ]}
            />
            <span className="jl-modal-label">{INTEREST}</span>
          </div>
        </article>
        <article data-side="bulan">
          <Island of="bulan" />
          <div>
            <h3>
              <small>
                <Image src="/jade/landing/bulan.svg" alt="" width={24} height={24} unoptimized /> On Bulan
              </small>
              A treasury you run
            </h3>
            <p>Bulan is our own treasury house, made for bigger amounts. Vaults and lending sit on one side, funds and bonds on the other, and one wallet reaches both.</p>
            <Rows
              rows={[
                [UsersRound, 'Made for', 'Bigger amounts and a treasury team'],
                [LockKeyhole, 'Your amounts', 'Orders can be sealed, so the size stays private'],
                [KeyRound, 'Your keys', 'Your own wallet, as on Splashz'],
              ]}
            />
            <AskButton kind="talk" about="Treasury and Bulan" className="jl-btn jl-btn-gold jl-btn-sm">
              Ask about Bulan <ArrowRight size={16} aria-hidden />
            </AskButton>
          </div>
        </article>
      </div>
      <section className="jln-tm-know" aria-labelledby="jln-tm-k">
        <h3 id="jln-tm-k">
          <Landmark size={20} aria-hidden /> Good to know
        </h3>
        <ul>
          {KNOW.map(([Icon, t]) => (
            <li key={t}>
              <Icon size={20} aria-hidden /> {t}
            </li>
          ))}
        </ul>
      </section>
    </Modal>
  );
}
