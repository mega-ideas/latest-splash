import type { ReactNode } from 'react';
import Image from 'next/image';
import { ArrowUpRight, Check, Fingerprint, FileText, History, House, Layers, Link2, Send, Upload, Wallet, type LucideIcon } from 'lucide-react';

const L = (n: string) => `/jade/landing/${n}.webp`;
const MENU: [LucideIcon, string][] = [
  [House, 'Home'],
  [Send, 'Transfer'],
  [Layers, 'Batch payouts'],
  [FileText, 'Invoices'],
  [Wallet, 'Wallet'],
  [History, 'History'],
];

/**
 * The dashboard, drawn small (Sky, 25 Dec 2026): the same frame, words and
 * colours as the product, set in type instead of a photograph of it, so it is
 * sharp at every size. Everything inside is in em, and an em is a share of the
 * screen's width (.jln-app). Decorative: the job beside it says the same.
 */
function Frame({ at, title, sub, side, children }: { at: string; title: string; sub: string; side?: ReactNode; children: ReactNode }) {
  return (
    <div className="jln-app">
      <div className="jln-app-nav">
        <span className="jln-app-logo">
          <Image src="/jade/splash-logo-white.png" alt="" width={48} height={48} /> Splash
        </span>
        {MENU.map(([Icon, name]) => (
          <span key={name} data-on={name === at || undefined}>
            <Icon aria-hidden /> {name}
          </span>
        ))}
      </div>
      <div className="jln-app-page">
        <div className="jln-app-head">
          <span>
            <b>{title}</b>
            <small>{sub}</small>
          </span>
          {side}
        </div>
        {children}
      </div>
    </div>
  );
}
const Pill = ({ tone = 'ok', children }: { tone?: 'ok' | 'wait' | 'info'; children: ReactNode }) => (
  <i className="jln-app-pill" data-tone={tone}>
    {children}
  </i>
);
const Money = ({ v }: { v: string }) => (
  <>
    {v.split('.')[0]}
    <small>.{v.split('.')[1]} USDC</small>
  </>
);

export function SendScreen() {
  return (
    <Frame at="Transfer" title="Send a payment" sub="Nothing leaves your wallet until it is approved." side={<Pill tone="wait">1 more yes</Pill>}>
      <div className="jln-app-two">
        <div className="jln-app-card">
          <ol className="jln-app-steps">
            {['Who', 'Amount'].map((s) => (
              <li key={s}>
                <Check aria-hidden /> {s}
              </li>
            ))}
            <li data-on>Approve</li>
          </ol>
          <dl className="jln-app-rows">
            <div>
              <dt>To</dt>
              <dd>
                <span className="jln-app-ini">KT</span> Kinabalu Trading Co.
              </dd>
            </div>
            <div>
              <dt>For</dt>
              <dd>Steel order, INV-0988</dd>
            </div>
            <div>
              <dt>They get</dt>
              <dd>
                <Image src={L('coin-usdc')} alt="" width={40} height={40} /> USDC, in seconds
              </dd>
            </div>
            <div>
              <dt>Attached</dt>
              <dd>
                <FileText aria-hidden /> Invoice, packing list
              </dd>
            </div>
          </dl>
        </div>
        <div className="jln-app-card jln-app-teal">
          <small>This payment</small>
          <b className="jln-app-big">
            <Money v="26,500.00" />
          </b>
          <ul className="jln-app-yes">
            <li data-done>
              <span className="jln-app-ini">WJ</span> Wei Jie <Check aria-hidden />
            </li>
            <li>
              <span className="jln-app-ini">NA</span> Nurul <em>Waiting</em>
            </li>
          </ul>
          <span className="jln-app-btn">
            <Fingerprint aria-hidden /> Approve
          </span>
        </div>
      </div>
    </Frame>
  );
}

export function BatchScreen() {
  return (
    <Frame at="Batch payouts" title="Payroll, December" sub="One sheet, one approval, forty receipts." side={<Pill>All checked</Pill>}>
      <div className="jln-app-card jln-app-list" data-cols="batch">
        <p>
          <span>Pay</span>
          <span>To</span>
          <span>Amount</span>
          <span>Check</span>
        </p>
        {[
          ['SA', 'Siti Aminah', 'Splash wallet', '1,180.00'],
          ['CR', 'Carlo Reyes', 'Exchange account', '940.00'],
          ['LH', 'Lim Wei Han', 'Sui wallet', '1,320.00'],
          ['PN', 'Priya Nair', 'Splash wallet', '1,075.00'],
        ].map(([i, who, to, v]) => (
          <p key={i}>
            <b>
              <span className="jln-app-ini">{i}</span> {who}
            </b>
            <span>{to}</span>
            <b className="jln-app-num">{v}</b>
            <Pill>Checked</Pill>
          </p>
        ))}
        <div className="jln-app-foot">
          <span>
            <Upload aria-hidden /> 40 people
          </span>
          <b>
            <Money v="42,600.00" />
          </b>
          <span className="jln-app-btn">
            <Fingerprint aria-hidden /> Approve once
          </span>
        </div>
      </div>
    </Frame>
  );
}

export function InvoiceScreen() {
  return (
    <Frame at="Invoices" title="Invoices" sub="Send it with a payment link. It closes itself when it is paid." side={<span className="jln-app-btn">New invoice</span>}>
      <div className="jln-app-two" data-flip>
        <div className="jln-app-card jln-app-bill">
          <span>
            <b>Invoice INV-0318</b>
            <Pill>Paid</Pill>
          </span>
          <small>To Lumen Foods, due 28 Dec</small>
          <b className="jln-app-big">
            <Money v="4,200.00" />
          </b>
          <hr />
          <p>
            <span>Cold storage, 3 weeks</span>
            <b>3,600.00</b>
          </p>
          <p>
            <span>Delivery, Penang</span>
            <b>600.00</b>
          </p>
          <span className="jln-app-link">
            <Link2 aria-hidden /> Payment link sent <ArrowUpRight aria-hidden />
          </span>
        </div>
        <div className="jln-app-stack">
          <div className="jln-app-card jln-app-teal">
            <small>Owed to you</small>
            <b className="jln-app-big">
              <Money v="12,860.00" />
            </b>
            <span>4 open invoices</span>
          </div>
          <div className="jln-app-card">
            <small>They can pay with</small>
            <span className="jln-app-coins">
              {['coin-usdc', 'coin-usdt'].map((c) => (
                <Image key={c} src={L(c)} alt="" width={56} height={56} />
              ))}
              <b>USDC or USDT</b>
            </span>
            <span className="jln-app-nets">
              {['coin-tron', 'coin-eth', 'img-logo-solana', 'token-sui'].map((c) => (
                <Image key={c} src={L(c)} alt="" width={44} height={44} />
              ))}
            </span>
          </div>
        </div>
      </div>
    </Frame>
  );
}

export function HistoryScreen() {
  return (
    <Frame at="History" title="History" sub="Every payment and top-up, with its receipt." side={<span className="jln-app-tabs"><b>All</b><span>Paid out</span><span>Money in</span></span>}>
      <div className="jln-app-card jln-app-list" data-cols="history">
        <p>
          <span>Who</span>
          <span>What</span>
          <span>Amount</span>
          <span>Status</span>
          <span>Receipt</span>
        </p>
        {(
          [
            ['Kinabalu Trading', 'Steel order', '-26,500.00', 'ok', 'Settled'],
            ['Payroll, December', 'Batch of 40', '-42,600.00', 'ok', 'Settled'],
            ['Lumen Foods', 'Invoice 0318', '+4,200.00', 'ok', 'Paid'],
            ['Harbor Parts Ltd', 'Invoice 2211', '-12,400.00', 'wait', '1 more yes'],
            ['Added from Tron', 'Top-up', '+20,000.00', 'info', 'Arrived'],
          ] as const
        ).map(([who, what, v, tone, s]) => (
          <p key={who}>
            <b>{who}</b>
            <span>{what}</span>
            <b className="jln-app-num" data-in={v.startsWith('+') || undefined}>
              {v}
            </b>
            <Pill tone={tone}>{s}</Pill>
            <span className="jln-app-doc">{tone === 'wait' ? null : <FileText aria-hidden />}</span>
          </p>
        ))}
      </div>
    </Frame>
  );
}
