'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChartLine,
  ChevronRight,
  CircleHelp,
  Clock,
  House,
  Info,
  KeyRound,
  Landmark,
  Link2,
  Loader2,
  Lock,
  PenLine,
  Plus,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  Vault,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '../../../lib/utils';
import MoneyPathPanel from '@/components/compliance/MoneyPathPanel';
import JadeStepper from '@/components/dashboard/JadeStepper';
import LocalTime from '@/components/LocalTime';
import FundReferralPanel from '@/components/treasury/FundReferralPanel';
import { INTEREST_LABEL, STATIC_PRODUCTS, type ProductId, type ProductStatus, type StaticProduct } from '@/components/treasury/products';
import { suiScanAccountUrlOn } from '@/lib/explorer';
import { friendlyError, SIGN_IN_HREF, SIGNED_OUT_TEXT } from '@/lib/ui/friendly-error';
import { formatUsdc, STABLECOIN_NETWORK } from '@/lib/payments/stablecoin-lane';
import { TREASURY_ACK_VERSION, TREASURY_ACKS } from '@/lib/payments/treasury-acknowledgements';
import { projectValue, usdcValueOfUsdy, usdyForUsdc } from '@/lib/payments/treasury-usdy';

/*
 * Treasury (v2 D9, brief 5.7), in the Jade design (handoff 19 Dec 2026,
 * Dashboard-Treasury): an overview, the products, a five-step subscribe flow,
 * and three-step flows to add money and take it out.
 *
 * What is real is unchanged. USDY sits in the business's own Splash Wallet:
 * the business swaps USDC for it and redeems it back from there, and the
 * wallet's owners sign every swap. Splash holds nothing and signs nothing.
 * Balances are the wallet's, read from Sui; a swap is quoted at the
 * redemption rate and on the Sui market, side by side; and nothing is shown
 * that did not come from the chain, the quote or this business's records.
 * The design's sample figures (balances, earnings, depositors) are not
 * drawn: where there is no data the page says so.
 *
 * Tokenized T-bills is the one product wired to the wallet. The vault,
 * lending and borrowing are described in the words the landing already uses
 * (components/treasury/products.ts) and open nothing.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

type Direction = 'swap' | 'redeem';
type Role = 'OWNER' | 'FINANCE_ADMIN' | 'APPROVER' | 'MAKER' | 'VIEWER' | string;

type Order = {
  id: string;
  intentId: string;
  direction: Direction;
  amountInMinor: string;
  minOutMinor: string;
  quotedOutMinor: string;
  status: 'awaiting_signatures' | 'executed' | 'failed' | 'expired' | 'cancelled';
  sandbox: boolean;
  txDigest: string | null;
  createdAt: string;
};

type Overview = {
  flags: { fundReferral: boolean; tokenizedStocks: boolean };
  /**
   * Whether an order would reach a swap route on this server, and which kind:
   * the server's own resolver, the one the order uses. The page follows this,
   * never the raw switch.
   */
  swapRoute: { ok: true; kind: 'sandbox' | 'live' } | { ok: false; reason: string };
  issuerConfirmed: boolean;
  issuer: string;
  fundManager: string;
  role: Role;
  /** Whether this member may hand a swap to the signers: the server's role list, not the page's. */
  canOrder: boolean;
  /** The business wallet as the server resolved it from the org's own account. */
  wallet: 'address' | 'none' | 'off' | 'network' | 'error';
  price: { status: 'LIVE' | 'STALE' | 'UNAVAILABLE'; priceMicros: string | null; asOf: string | null };
  apyPct: number;
  address: string | null;
  balances: { usdcMinor: string; usdyMinor: string } | { error: string } | null;
  orders: Order[] | null;
};

type Quote = {
  direction: Direction;
  allowed: boolean;
  mode: 'SANDBOX' | 'LIVE';
  reasons: string[];
  orderable: boolean;
  inMinor: string;
  outMinor: string | null;
  minOutMinor: string | null;
  atRedemptionMinor: string | null;
  shortfallBps: number | null;
  providers: string[];
  error?: string;
};

type WalletSource = 'loading' | 'address' | 'none' | 'pending' | 'off' | 'network' | 'no_access' | 'error';

type FlowKind = 'subscribe' | 'add' | 'out';
type View =
  | { kind: 'overview' }
  | { kind: 'products' }
  | { kind: 'detail'; product: StaticProduct['id'] }
  | { kind: FlowKind; step: number };

/** What the server answered when a swap was handed on. */
type Sent = { message: string; sandbox: boolean; direction: Direction; amountMinor: bigint; minOutMinor: string | null };

// ─── Helpers ──────────────────────────────────────────────────────────────────

const MINOR = /^\d{1,30}$/;
const minor = (s: string | null | undefined): bigint | null => (s && MINOR.test(s) ? BigInt(s) : null);

/** Six-decimal amounts, as a person types them. */
function parseAmountMinor(input: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{0,6}))?$/.exec(input.trim());
  if (!m) return null;
  const value = BigInt(m[1]) * 1_000_000n + BigInt(((m[2] ?? '') + '000000').slice(0, 6));
  return value > 0n ? value : null;
}

/** Two decimals, grouped, rounded down: how a balance is read. */
function money(value: bigint): string {
  const cents = value / 10_000n;
  return `${(cents / 100n).toLocaleString('en-US')}.${(cents % 100n).toString().padStart(2, '0')}`;
}

/** Two decimals, ungrouped: how an amount is typed. */
function plain(value: bigint): string {
  const cents = value / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}

function shortfallLabel(bps: number): string {
  if (bps <= 0) return 'no loss against the redemption value';
  const pct = bps / 100;
  return `${pct >= 10 ? pct.toFixed(0) : pct.toFixed(1)}% below the redemption value`;
}

/** Catmull-Rom → cubic bézier: a smooth line through every data point. */
function smoothPath(pts: Array<[number, number]>) {
  if (pts.length < 2) return '';
  let d = `M ${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/** Chart geometry (viewBox units). */
const CH = { W: 560, H: 160, PL: 10, PR: 10, PT: 16, PB: 10 };

const ORDER_STATUS: Record<Order['status'], { label: string; pill: string }> = {
  awaiting_signatures: { label: 'Waiting for signatures', pill: 'jd-pill-wait' },
  executed: { label: 'Done', pill: 'jd-pill-ok' },
  failed: { label: 'Failed', pill: 'jd-pill-bad' },
  expired: { label: 'Expired', pill: 'jd-pill-off' },
  cancelled: { label: 'Cancelled', pill: 'jd-pill-off' },
};

const STATUS_PILL: Record<ProductStatus, string> = { Live: 'jd-pill-ok', 'Q1 2027': 'jd-pill-wait', Coming: 'jd-pill-off' };

const WALLET_NOTE: Record<Exclude<WalletSource, 'address' | 'loading'>, string> = {
  none: 'Your business has no Splashz Wallet yet. Set it up in Wallet, then hold USDY in it here.',
  pending: 'Your business wallet is being set up. Its balances appear here once its owners confirm it.',
  off: 'Business wallets are not available on this server, so no balance is shown. Quotes still work.',
  network: 'Treasury reads USDY on the Sui network it is issued on, and this server keeps business wallets on another one, so no balance is shown.',
  no_access: 'Your membership does not include the business wallet, so its balances are not shown.',
  error: 'The wallet balance could not be read just now.',
};

const SUBSCRIBE_STEPS = ['Product', 'Amount', 'Risks', 'Approve', 'Sent'] as const;
/** Where the browser remembers that the step guide was closed. */
const GUIDE_KEY = 'splash.treasury.stepGuide.hidden';
const MOVE_STEPS = ['Amount', 'Approve', 'Done'] as const;

const TBILLS_NAME = 'Tokenized T-bills';

const STATIC_ICON = { vault: Vault, lending: ArrowLeftRight, borrow: ChartLine } as const;

// ─── Small pieces ─────────────────────────────────────────────────────────────

function Amount({ value, unit, className }: { value: bigint; unit: string; className?: string }) {
  const [whole, cents] = money(value).split('.');
  return (
    <span className={cn('jd-tr-amt', className)}>
      <span className="tabular-nums">{whole}<small>.{cents}</small></span>
      <span className="jd-tr-unit">{unit}</span>
    </span>
  );
}

/** Whole and cents, for figures written out where they sit (the teal card). */
function split(value: bigint): [string, string] {
  const [whole, cents] = money(value).split('.');
  return [whole, cents];
}

function StatusPill({ status }: { status: ProductStatus }) {
  return <span className={cn('jd-pill', STATUS_PILL[status])}>{status}</span>;
}

function InterestPill() {
  return <span className="jd-pill jd-pill-wait jd-tr-wrap">{INTEREST_LABEL}</span>;
}

/** Label on the left, value (and a line under it) on the right. */
function Row({ label, value, sub, mono }: { label: string; value: React.ReactNode; sub?: React.ReactNode; mono?: boolean }) {
  return (
    <div className="jd-tr-kv-row">
      <dt>{label}</dt>
      <dd>
        <span className={cn('jd-tr-kv-value', mono && 'jd-tr-mono')}>{value}</span>
        {sub ? <span className="jd-tr-kv-sub">{sub}</span> : null}
      </dd>
    </div>
  );
}

function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="jd-tr-back">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {label}
    </button>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function TreasuryPage() {
  // Nothing is shown as a figure until the chain or the business's records
  // answer: the earlier page rendered a seeded yield series and constant
  // balances as if they were the business's.
  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [walletSource, setWalletSource] = useState<WalletSource>('loading');
  const [view, setView] = useState<View>({ kind: 'overview' });
  const [direction, setDirection] = useState<Direction>('swap');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [intentId, setIntentId] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [risks, setRisks] = useState<boolean[]>([false, false, false, false]);
  const [chartRange, setChartRange] = useState<'30d' | '1y'>('30d');
  const [hovered, setHovered] = useState<number | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Focus moves to a new screen only after the first move, never on page load.
  const [moved, setMoved] = useState(false);
  // The step guide (the "Step 1 of 5" bar) can be closed for good; this browser remembers it.
  const [guideHidden, setGuideHidden] = useState(false);

  const load = useCallback(async () => {
    setOverviewError(null);
    // The server resolves the business wallet from the org's own account; the
    // page names no address, so what it shows is always the business's.
    try {
      const res = await fetch('/api/treasury/wallet', { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) {
        setWalletSource(res.status === 403 ? 'no_access' : 'error');
        setOverviewError(friendlyError((body as { error?: string } | null)?.error ?? 'Treasury could not be loaded.', { status: res.status, body }));
        return;
      }
      setOverview(body as Overview);
      setWalletSource((body as Overview).wallet);
    } catch {
      setWalletSource('error');
      setOverviewError('Treasury could not be loaded.');
    }
  }, []);

  useEffect(() => {
    // The first read happens when the page opens; later reads follow actions.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    try {
      // Read once on open: localStorage is not there during the server render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (window.localStorage.getItem(GUIDE_KEY) === '1') setGuideHidden(true);
    } catch { /* storage blocked: the guide stays */ }
  }, []);

  function toggleGuide(hide: boolean) {
    setGuideHidden(hide);
    try {
      if (hide) window.localStorage.setItem(GUIDE_KEY, '1');
      else window.localStorage.removeItem(GUIDE_KEY);
    } catch { /* storage blocked: it holds for this visit only */ }
    // The control that brings it back (or closes it) takes focus, so the keyboard is not lost.
    requestAnimationFrame(() => document.getElementById('tr-guide-toggle')?.focus());
  }

  // A new screen takes focus at its heading, so a screen reader hears where it is.
  useEffect(() => {
    if (!moved) return;
    headingRef.current?.focus();
  }, [view, moved]);

  const balances = overview?.balances && 'usdcMinor' in overview.balances ? overview.balances : null;
  const balanceError = overview?.balances && 'error' in overview.balances ? overview.balances.error : null;
  const usdcMinor = minor(balances?.usdcMinor);
  const usdyMinor = minor(balances?.usdyMinor);
  const priceMicros = minor(overview?.price.priceMicros);
  const usdyValueMinor = usdyMinor !== null && priceMicros !== null ? usdcValueOfUsdy(usdyMinor, priceMicros) : null;
  const apy = overview?.apyPct ?? 0;
  const rateLabel = overview ? (apy > 0 ? `Variable, modeled at ${apy}% a year` : 'Variable') : overviewError ? 'Rate unavailable' : 'Rate loading…';
  const toTreasury = direction === 'swap';
  const amountMinor = parseAmountMinor(amount);
  const sourceMinor = toTreasury ? usdcMinor : usdyMinor;
  const overBalance = amountMinor !== null && sourceMinor !== null && amountMinor > sourceMinor;
  const canOrder = overview?.canOrder === true;
  const holdsUsdy = usdyMinor !== null && usdyMinor > 0n;

  function go(next: View) {
    setMoved(true);
    setView(next);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
  }

  function changeDirection(next: Direction) {
    setDirection(next);
    setAmount('');
    setQuote(null);
    setIntentId(null);
    setSendError(null);
  }

  function startFlow(kind: FlowKind) {
    changeDirection(kind === 'out' ? 'redeem' : 'swap');
    setSent(null);
    setRisks([false, false, false, false]);
    setHovered(null);
    go({ kind, step: 1 });
  }

  /** Add money: into what the business already holds, or the subscribe flow (with its risks) when it holds nothing yet. */
  function addMoney() {
    startFlow(holdsUsdy ? 'add' : 'subscribe');
  }

  function setTypedAmount(v: string) {
    setAmount(v);
    setQuote(null);
    setIntentId(null);
  }

  async function requestQuote() {
    if (amountMinor === null) return;
    setQuoting(true);
    setQuote(null);
    setSendError(null);
    try {
      const res = await fetch('/api/treasury/wallet/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction, amount: amount.trim() }),
      });
      const body = (await res.json().catch(() => ({ error: 'The quote could not be read.' }))) as Quote;
      setQuote(res.ok ? body : { ...body, error: body.error ?? 'The quote could not be made.' });
      // One intent per quote: a retried or double-clicked send is the same order.
      setIntentId(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : null);
    } catch {
      setQuote({ error: 'The quote could not be made.' } as Quote);
    } finally {
      setQuoting(false);
    }
  }

  function toApprove(kind: FlowKind) {
    go({ kind, step: kind === 'subscribe' ? 4 : 2 });
    void requestQuote();
  }

  async function sendToSigners(kind: FlowKind) {
    if (!quote?.orderable || !quote.minOutMinor || !intentId || amountMinor === null) return;
    setSending(true);
    setSendError(null);
    try {
      const res = await fetch('/api/treasury/wallet/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intentId,
          direction,
          amount: amount.trim(),
          minOutMinor: quote.minOutMinor,
          // A swap carries the statements ticked, by id and version; the server refuses it without every one.
          ...(direction === 'swap'
            ? { acknowledgements: { version: TREASURY_ACK_VERSION, ids: TREASURY_ACKS.filter((_, i) => risks[i]).map((a) => a.id) } }
            : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; order?: { sandbox?: boolean } };
      if (!res.ok) {
        setSendError(body.error ?? 'It could not be sent to your signers.');
        return;
      }
      // Said from the order the server made: a sandbox order reached no one.
      const sandbox = body.order?.sandbox !== false;
      setSent({
        message: body.order?.sandbox === false ? "Sent to your wallet's owners to sign" : 'Recorded in the sandbox. Nothing was sent to your owners.',
        sandbox,
        direction,
        amountMinor,
        minOutMinor: quote.minOutMinor,
      });
      setAmount('');
      setQuote(null);
      setIntentId(null);
      go({ kind, step: kind === 'subscribe' ? 5 : 3 });
      await load();
    } catch {
      setSendError('It could not be sent to your signers. Try again.');
    } finally {
      setSending(false);
    }
  }

  // ── Projection: one series, one hue. From the amount being swapped in, or
  // the USDY held when nothing is typed. A projection, labelled so.
  const basisMinor = toTreasury && amountMinor ? amountMinor : usdyValueMinor && usdyValueMinor > 0n ? usdyValueMinor : null;
  // Plain computations: the React Compiler memoizes them.
  const projection = basisMinor === null || apy <= 0
    ? null
    : (chartRange === '30d' ? Array.from({ length: 31 }, (_, i) => i) : Array.from({ length: 13 }, (_, i) => Math.round((i * 365) / 12)))
      .map((days, i) => ({
        days,
        label: chartRange === '30d' ? `Day ${days}` : `Month ${i}`,
        valueMinor: projectValue(basisMinor, apy, days),
      }));

  const chart = (() => {
    if (!projection) return null;
    const values = projection.map((p) => Number(p.valueMinor) / 1e6);
    const lo = values[0];
    const hi = values[values.length - 1];
    const span = hi - lo || Math.max(lo * 0.001, 0.01);
    const dMin = lo - span * 0.25;
    const dMax = hi + span * 0.15;
    const cx = (i: number) => CH.PL + (i / (values.length - 1)) * (CH.W - CH.PL - CH.PR);
    const cy = (v: number) => CH.PT + (1 - (v - dMin) / (dMax - dMin)) * (CH.H - CH.PT - CH.PB);
    const pts = values.map((v, i) => [cx(i), cy(v)] as [number, number]);
    const line = smoothPath(pts);
    const area = `${line} L ${cx(values.length - 1).toFixed(1)},${CH.H - CH.PB} L ${cx(0).toFixed(1)},${CH.H - CH.PB} Z`;
    return { pts, line, area, cy, lo, hi };
  })();

  const focus = projection && hovered !== null ? projection[hovered] : null;
  const endValue = projection ? projection[projection.length - 1].valueMinor : null;
  const gain = projection && endValue !== null ? endValue - projection[0].valueMinor : null;

  const issuer = overview?.issuer ?? 'the issuer';
  const route = overview?.swapRoute ?? null;
  const sandboxRoute = route?.ok === true && route.kind === 'sandbox';
  const statusLine = !overview || !route
    ? null
    : !route.ok
      ? { tone: 'quiet' as const, title: 'Quotes only on this server', detail: `${route.reason} Every quote below is live.` }
      : !overview.issuerConfirmed
        ? { tone: 'quiet' as const, title: 'Preview', detail: `Eligibility with ${issuer} is not confirmed for your business yet, so quotes are a preview and nothing is sent to your owners.` }
        : route.kind === 'sandbox'
          ? { tone: 'quiet' as const, title: 'Sandbox', detail: 'Orders on this server are recorded in the sandbox. Nothing is sent to your owners and nothing is swapped.' }
          : { tone: 'ok' as const, title: "Swaps go to your wallet's owners to sign", detail: 'Splashz signs nothing and holds nothing. The wallet threshold your owners set applies to every swap.' };

  // Live only when a real order would reach the owners; until then Treasury is the preview the brief dates (Q1 2027).
  const tbillsStatus: ProductStatus = route?.ok === true && route.kind === 'live' && overview?.issuerConfirmed ? 'Live' : 'Q1 2027';
  const unit = { in: toTreasury ? 'USDC' : 'USDY', out: toTreasury ? 'USDY' : 'USDC' };
  const disabledReason = !overview || !route
    ? null
    : !route.ok
      ? 'This server sends no swap to your signers.'
      : !canOrder
        ? 'Your role does not include asking the wallet to swap. An owner, finance admin, approver or maker can.'
        : quote && !quote.error && quote.mode === 'SANDBOX'
          ? 'Preview only: nothing is swapped until issuer eligibility is confirmed.'
          : quote && !quote.error && !quote.orderable
            ? 'This quote cannot be sent to your signers.'
            : null;
  const sendDisabled = sending || !quote?.orderable || disabledReason !== null || overBalance || !intentId;
  const flowBlocked = !overview ? (overviewError ? 'Treasury could not be read, so nothing can be started.' : 'Reading Treasury…') : null;

  // The statements and their ids come from one list the server checks against.
  const RISKS = TREASURY_ACKS.map((a) => a.text);
  const allTicked = risks.every(Boolean);
  const someTicked = risks.some(Boolean);

  // ── Screens ────────────────────────────────────────────────────────────────

  const walletLine = walletSource === 'loading'
    ? 'Reading the wallet…'
    : walletSource === 'address'
      ? (balanceError ?? 'Reading the wallet…')
      : WALLET_NOTE[walletSource];

  function heroCard() {
    return (
      <section className="dash-block jd-wallet-card jd-tr-hero flex min-w-0 flex-col gap-2.5 p-5" aria-labelledby="in-treasury">
        <h2 id="in-treasury" className="jd-tr-kick jd-tr-kick-light"><Vault className="h-4 w-4" aria-hidden="true" />In Treasury</h2>
        {usdyValueMinor !== null ? (
          <p className="jd-tr-amt jd-tr-amt-xl jd-tr-amt-light">
            <span className="tabular-nums">{split(usdyValueMinor)[0]}<small>.{split(usdyValueMinor)[1]}</small></span>
            <span className="jd-tr-unit jd-tr-unit-light">USDC</span>
          </p>
        ) : (
          <p className="jd-tr-amt jd-tr-amt-xl jd-tr-amt-light" aria-label="No balance shown">—</p>
        )}
        {overviewError && !overview ? (
          <div role="alert" className="jd-tr-locked">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-extrabold">{walletSource === 'no_access' ? 'Not shown to your role' : 'Treasury could not be read'}</p>
              <p className="mt-1">{walletSource === 'no_access' ? WALLET_NOTE.no_access : overviewError}</p>
              {overviewError === SIGNED_OUT_TEXT ? (
                <Link href={SIGN_IN_HREF} className="jd-tr-linkbtn jd-tr-linkbtn-light mt-1">Sign in again</Link>
              ) : (
                <button type="button" onClick={() => void load()} className="jd-tr-linkbtn jd-tr-linkbtn-light mt-1">
                  <RefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
                </button>
              )}
            </div>
          </div>
        ) : (
          <dl className="jd-tr-rows">
            <div><dt>{TBILLS_NAME}</dt><dd>{usdyMinor !== null ? `${formatUsdc(usdyMinor)} USDY` : (walletSource === 'address' && !balanceError) || !overview ? 'Reading…' : 'Not shown'}</dd></div>
            <div>
              <dt>USDY price</dt>
              <dd>
                {priceMicros !== null
                  ? <>{formatUsdc(priceMicros)} USDC{overview?.price.status === 'STALE' ? ' (stale)' : ''}</>
                  : overview ? 'Unavailable' : 'Reading…'}
              </dd>
            </div>
            <div><dt>Rate</dt><dd>{rateLabel}</dd></div>
          </dl>
        )}
        {usdyMinor === null && overview ? <p className="jd-tr-hero-note">{walletLine}</p> : null}
        <div className="mt-2 flex flex-wrap gap-3">
          <button type="button" onClick={addMoney} disabled={!overview} className="dash-btn dash-btn-gold jd-tr-btn">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add money
          </button>
          <button type="button" onClick={() => startFlow('out')} disabled={!holdsUsdy} className="jd-tr-glass jd-tr-btn">
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> Withdraw
          </button>
        </div>
      </section>
    );
  }

  function cashCard() {
    return (
      <section className="dash-block flex min-w-0 flex-col gap-2.5 p-5" aria-labelledby="operating-cash">
        <h2 id="operating-cash" className="jd-tr-kick"><Wallet className="h-4 w-4" aria-hidden="true" />Operating cash</h2>
        {usdcMinor !== null ? <Amount value={usdcMinor} unit="USDC" className="jd-tr-amt-lg" /> : <p className="jd-tr-amt jd-tr-amt-lg">—</p>}
        <p className="text-[14px] leading-6 text-[var(--jd-text)]">
          Operating cash is the USDC in your Splashz Wallet that isn&rsquo;t earning.{usdcMinor !== null ? ' It is ready to pay.' : ''}
        </p>
        {usdcMinor === null ? (
          <p className="text-[14px] text-[var(--jd-sub)]">
            {overview ? walletLine : overviewError ? 'Not shown until Treasury can be read.' : 'Reading the wallet…'}
          </p>
        ) : null}
        <Link href="/dashboard/wallet" className="jd-tr-linkbtn self-start">
          Go to Wallet <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <div className="jd-tr-note mt-1">
          <span className="jd-tr-tile jd-tr-tile-sm" aria-hidden="true">
            {statusLine?.tone === 'ok' ? <ShieldCheck className="h-5 w-5" /> : <Info className="h-5 w-5" />}
          </span>
          <div className="min-w-0">
            <p className="jd-tr-note-title">{statusLine ? statusLine.title : 'What this server allows'}</p>
            <p className="jd-tr-note-text">
              {statusLine ? statusLine.detail : overviewError ? 'Shown once Treasury can be read.' : 'Reading…'}
            </p>
          </div>
        </div>
      </section>
    );
  }

  function positionsCard() {
    return (
      <section className="dash-block min-w-0 p-5" aria-labelledby="positions-title">
        <h2 id="positions-title" className="jd-tr-h3">Your positions</h2>
        {holdsUsdy ? (
          <div className="mt-4 overflow-x-auto">
            <table className="jd-table jd-tr-table w-full">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col" className="jd-tr-num">Held</th>
                  <th scope="col" className="jd-tr-num">Worth now</th>
                  <th scope="col">Withdraw</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <span className="flex items-center gap-3">
                      <span className="jd-initials" aria-hidden="true">TB</span>
                      <span>
                        <span className="block text-[15px] font-extrabold text-[var(--jd-ink)]">{TBILLS_NAME}</span>
                        <span className="block text-[13px] text-[var(--jd-sub)]">USDY · interest-based</span>
                      </span>
                    </span>
                  </td>
                  <td className="jd-tr-num jd-tr-mono">{formatUsdc(usdyMinor as bigint)} USDY</td>
                  <td className="jd-tr-num jd-tr-mono">{usdyValueMinor !== null ? `${money(usdyValueMinor)} USDC` : '—'}</td>
                  <td><span className="jd-pill jd-pill-wait">Any time, at the market price</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <p className="jd-tr-empty mt-4">
            {walletSource === 'loading' || (walletSource === 'address' && !balances && !balanceError)
              ? 'Reading the wallet…'
              : usdyMinor === 0n
                ? 'Nothing in Treasury yet. Pick a product below to start.'
                : overview ? walletLine : 'Positions show once Treasury can be read.'}
          </p>
        )}
        {overview?.address ? (
          <a href={suiScanAccountUrlOn(STABLECOIN_NETWORK, overview.address)} target="_blank" rel="noopener noreferrer" className="jd-tr-linkbtn mt-3">
            The wallet on Sui Explorer <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </a>
        ) : null}
      </section>
    );
  }

  function activityCard() {
    if (!overview) return null;
    return (
      <section className="dash-block min-w-0 p-5" aria-labelledby="activity-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="activity-title" className="jd-tr-h3">Treasury activity</h2>
          <span className="text-[13px] text-[var(--jd-sub)]">USDC to USDY and back, signed in your wallet</span>
        </div>
        {overview.orders && overview.orders.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="jd-table jd-tr-table w-full">
              <thead>
                <tr><th scope="col">Move</th><th scope="col">When</th><th scope="col">Status</th></tr>
              </thead>
              <tbody>
                {overview.orders.slice(0, 10).map((o) => {
                  const swap = o.direction === 'swap';
                  const style = ORDER_STATUS[o.status];
                  // A sandbox order was never shown to the signers, so it is not "waiting" for them.
                  const label = o.sandbox && o.status === 'awaiting_signatures' ? 'Sandbox, not sent' : style.label;
                  return (
                    <tr key={o.id}>
                      <td className="text-[14px] text-[var(--jd-ink)]">
                        <b>{swap ? 'Add money' : 'Withdraw'}</b>{' '}
                        <span className="jd-tr-mono">{formatUsdc(BigInt(o.amountInMinor))} {swap ? 'USDC' : 'USDY'}</span>
                        <span className="block text-[13px] text-[var(--jd-sub)]">for at least {formatUsdc(BigInt(o.minOutMinor))} {swap ? 'USDY' : 'USDC'}</span>
                      </td>
                      <td className="text-[13px] text-[var(--jd-sub)]">
                        <LocalTime value={o.createdAt} locale="en-US" options={{ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }} />
                        {o.sandbox ? ' · sandbox' : ''}
                      </td>
                      <td><span className={cn('jd-pill', o.sandbox && o.status === 'awaiting_signatures' ? 'jd-pill-off' : style.pill)}>{label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="jd-tr-empty mt-4">
            {overview.orders === null ? 'Activity needs the database, and this server has none.' : 'No moves yet. A quote you send to your owners to sign appears here.'}
          </p>
        )}
      </section>
    );
  }

  function productCard(id: ProductId, wide = false) {
    if (id === 'tbills') {
      return (
        <article key={id} className="dash-block jd-tr-card" aria-labelledby="card-tbills">
          <span className="flex items-start justify-between gap-3">
            <span className="jd-tr-tile" aria-hidden="true"><Landmark className="h-[22px] w-[22px]" /></span>
            <StatusPill status={tbillsStatus} />
          </span>
          <span className="flex flex-col gap-1">
            <h3 id="card-tbills" className="jd-tr-card-title">{TBILLS_NAME}</h3>
            <span className="jd-tr-sub"><Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{overview ? `USDY by ${issuer}, native on Sui` : 'USDY, native on Sui'}</span>
          </span>
          <p className="jd-tr-body">USDY, backed by US Treasury bills, held in your own Splashz Wallet. Swap USDC in and back on Sui.</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="jd-tr-stat"><span>Backed by</span><b>T-bills</b></div>
            <div className="jd-tr-stat"><span>Holders</span><b>Non-US</b></div>
          </div>
          <dl className="jd-tr-kv">
            <Row label="Rate" value={overview ? (apy > 0 ? `Variable, ${apy}% modeled` : 'Variable') : 'Variable'} />
            <Row label="Who can hold" value="Non-US, after an eligibility check" />
          </dl>
          <span className="flex-1" aria-hidden="true" />
          <InterestPill />
          <button type="button" onClick={() => startFlow('subscribe')} disabled={!overview} className="dash-btn dash-btn-gold jd-tr-btn w-full">
            <Plus className="h-4 w-4" aria-hidden="true" /> Subscribe
          </button>
          {flowBlocked ? <p className="text-[13px] text-[var(--jd-sub)]">{flowBlocked}</p> : null}
        </article>
      );
    }
    const p = STATIC_PRODUCTS[id];
    const Icon = STATIC_ICON[id];
    return (
      <article key={id} className={cn('dash-block jd-tr-card', wide && 'jd-tr-card-wide', p.status === 'Coming' && 'jd-tr-card-quiet')} aria-labelledby={`card-${id}`}>
        <span className="flex items-start justify-between gap-3">
          <span className={cn('jd-tr-tile', p.status === 'Coming' && 'jd-tr-tile-quiet')} aria-hidden="true"><Icon className="h-[22px] w-[22px]" /></span>
          <StatusPill status={p.status} />
        </span>
        <span className="flex flex-col gap-1">
          <h3 id={`card-${id}`} className="jd-tr-card-title">{p.name}</h3>
          <span className="jd-tr-sub"><Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{p.sub}</span>
        </span>
        <p className="jd-tr-body">{p.body}</p>
        <dl className="jd-tr-kv">
          {p.rows.slice(0, 2).map((r) => <Row key={r.label} label={r.label} value={r.value} />)}
        </dl>
        <span className="flex-1" aria-hidden="true" />
        <InterestPill />
        <button type="button" onClick={() => go({ kind: 'detail', product: id })} className="dash-btn dash-btn-ghost jd-tr-btn w-full">
          <CircleHelp className="h-4 w-4" aria-hidden="true" /> See details
        </button>
      </article>
    );
  }

  function amountField(id: string, label: string) {
    const picks = sourceMinor !== null && sourceMinor > 0n
      ? ([25, 50, 75] as const).map((pct) => ({ pct, value: (sourceMinor * BigInt(pct)) / 100n })).filter((p) => p.value >= 10_000n)
      : [];
    // The whole balance, to the last unit: nothing left behind by rounding.
    const full = sourceMinor !== null && sourceMinor > 0n ? formatUsdc(sourceMinor).replace(/,/g, '') : null;
    return (
      <div>
        <label htmlFor={id} className="jd-tr-label">{label}</label>
        <div className={cn('jd-tr-amount mt-2', overBalance && 'is-bad')}>
          <input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => {
              const v = e.target.value;
              if (v === '' || /^\d{0,12}(\.\d{0,6})?$/.test(v)) setTypedAmount(v);
            }}
            placeholder="0.00"
            aria-describedby={`${id}-help`}
            aria-invalid={overBalance || undefined}
          />
          <span className="jd-tr-amount-unit">{unit.in}</span>
        </div>
        {full !== null ? (
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
            {picks.map((p) => (
              <button
                key={p.pct}
                type="button"
                onClick={() => setTypedAmount(plain(p.value))}
                aria-pressed={amountMinor !== null && plain(amountMinor) === plain(p.value)}
                aria-label={`Use ${p.pct}% of the ${unit.in} balance`}
                className="jd-tr-chip"
              >
                {money(p.value)}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setTypedAmount(full)}
              aria-pressed={amount === full}
              aria-label={`Use the full ${unit.in} balance`}
              className="jd-tr-chip min-h-11"
            >
              Max
            </button>
          </div>
        ) : null}
        <p id={`${id}-help`} className={cn('mt-2 text-[13px]', overBalance ? 'font-bold jd-tr-error' : 'text-[var(--jd-sub)]')}>
          {overBalance
            ? `More than the ${unit.in} in the wallet.`
            : sourceMinor !== null
              ? `${formatUsdc(sourceMinor)} ${unit.in} in the wallet`
              : 'Quote any amount; balances show once the wallet is read.'}
        </p>
      </div>
    );
  }

  function projectionSection() {
    return (
      <section className="jd-tr-panel" aria-labelledby="projection-title">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h3 id="projection-title" className="text-[15px] font-extrabold text-[var(--jd-ink)]">Projected value</h3>
              <span className="jd-pill jd-pill-wait">variable</span>
            </div>
            <p className="mt-1 text-[13px] text-[var(--jd-sub)]" aria-live="polite">
              {focus
                ? <>At <b className="text-[var(--jd-ink)]">{focus.label}</b></>
                : toTreasury && amountMinor
                  ? `The amount you are swapping in, at the modeled ${apy}% a year. A projection, not a promise.`
                  : usdyValueMinor && usdyValueMinor > 0n
                    ? `The USDY you hold, at the modeled ${apy}% a year. USDY's price moves; this is not a promise.`
                    : 'A projection at the modeled rate, once there is an amount.'}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            {projection && (
              <div className="text-right">
                <div className="jd-tr-mono text-[18px] font-extrabold text-[var(--jd-ink)]">
                  {formatUsdc(focus ? focus.valueMinor : (endValue as bigint))} USDC
                </div>
                <div className="text-[13px] text-[var(--jd-sub)]">{focus ? 'projected' : gain !== null ? `+${formatUsdc(gain)} over ${chartRange === '30d' ? '30 days' : 'a year'}` : ''}</div>
              </div>
            )}
            <div className="jd-tr-seg" role="group" aria-label="Projection range">
              {(['30d', '1y'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={chartRange === r}
                  onClick={() => { setChartRange(r); setHovered(null); }}
                >
                  {r === '30d' ? '30D' : '1Y'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {projection && chart ? (
          <>
            <div
              // Keyboard and touch reach every point: focus the plot, then step with the arrow keys.
              tabIndex={0}
              role="group"
              aria-label="Projected value chart. Use the left and right arrow keys to step through the points."
              className="jd-tr-plot relative mt-4 cursor-crosshair select-none"
              onFocus={() => setHovered((h) => h ?? projection.length - 1)}
              onBlur={() => setHovered(null)}
              onKeyDown={(e) => {
                const last = projection.length - 1;
                const step: Record<string, (h: number) => number> = {
                  ArrowRight: (h) => Math.min(last, h + 1),
                  ArrowLeft: (h) => Math.max(0, h - 1),
                  Home: () => 0,
                  End: () => last,
                };
                const move = step[e.key];
                if (!move) return;
                e.preventDefault();
                setHovered((h) => move(h ?? last));
              }}
              onMouseLeave={() => setHovered(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const frac = (e.clientX - rect.left) / rect.width;
                const plotFrac = (frac * CH.W - CH.PL) / (CH.W - CH.PL - CH.PR);
                setHovered(Math.max(0, Math.min(projection.length - 1, Math.round(plotFrac * (projection.length - 1)))));
              }}
            >
              <svg viewBox={`0 0 ${CH.W} ${CH.H}`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label={`Projected value over ${chartRange === '30d' ? '30 days' : 'a year'} at ${apy}% a year: from ${formatUsdc(projection[0].valueMinor)} to ${formatUsdc(projection[projection.length - 1].valueMinor)} USDC`}>
                <defs>
                  <linearGradient id="usdyFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" className="jd-tr-stop-top" />
                    <stop offset="100%" className="jd-tr-stop-bottom" />
                  </linearGradient>
                </defs>
                <line className="jd-tr-grid" x1={CH.PL} x2={CH.W - CH.PR} y1={chart.cy(chart.hi)} y2={chart.cy(chart.hi)} vectorEffect="non-scaling-stroke" />
                <line className="jd-tr-grid" x1={CH.PL} x2={CH.W - CH.PR} y1={chart.cy(chart.lo)} y2={chart.cy(chart.lo)} vectorEffect="non-scaling-stroke" />
                <path d={chart.area} fill="url(#usdyFill)" />
                <path className="jd-tr-line" d={chart.line} fill="none" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                {hovered !== null && (
                  <g>
                    <line className="jd-tr-cursor" x1={chart.pts[hovered][0]} x2={chart.pts[hovered][0]} y1={CH.PT} y2={CH.H - CH.PB} vectorEffect="non-scaling-stroke" />
                    <circle className="jd-tr-dot" cx={chart.pts[hovered][0]} cy={chart.pts[hovered][1]} r="4.5" strokeWidth="2" />
                  </g>
                )}
              </svg>
              <span className="jd-tr-axis right-1" style={{ top: `${(chart.cy(chart.hi) / CH.H) * 100}%` }}>{formatUsdc(projection[projection.length - 1].valueMinor)}</span>
              <span className="jd-tr-axis left-1" style={{ top: `${(chart.cy(chart.lo) / CH.H) * 100}%` }}>{formatUsdc(projection[0].valueMinor)}</span>
            </div>
            <div className="mt-1 flex justify-between px-1 text-[13px] text-[var(--jd-sub)]">
              <span>Today</span>
              <span>{chartRange === '30d' ? '15 days' : '6 months'}</span>
              <span>{chartRange === '30d' ? '30 days' : '1 year'}</span>
            </div>
          </>
        ) : (
          <p className="jd-tr-empty mt-4 text-center">
            {overview && apy <= 0 ? 'No modeled rate is set, so nothing is projected.' : 'Enter an amount to see a projection.'}
          </p>
        )}
      </section>
    );
  }

  function quoteRows(into: string) {
    if (quoting) {
      return <p role="status" className="jd-tr-empty flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Getting a quote…</p>;
    }
    if (!quote) return null;
    if (quote.error) {
      return (
        <div role="alert" className="jd-tr-alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p>{quote.error}</p>
            <button type="button" onClick={() => void requestQuote()} className="jd-tr-linkbtn mt-1"><RefreshCw className="h-4 w-4" aria-hidden="true" /> Get a new quote</button>
          </div>
        </div>
      );
    }
    return (
      <>
        {quote.atRedemptionMinor ? <Row label="At the redemption rate" value={`${formatUsdc(BigInt(quote.atRedemptionMinor))} ${unit.out}`} mono /> : null}
        {quote.outMinor ? (
          <Row
            label="On Sui right now"
            value={`${formatUsdc(BigInt(quote.outMinor))} ${unit.out}`}
            sub={quote.shortfallBps !== null ? shortfallLabel(quote.shortfallBps) : undefined}
            mono
          />
        ) : null}
        {quote.minOutMinor && quote.orderable ? (
          <Row label={toTreasury ? 'You get at least' : 'Back to your wallet, at least'} value={`${formatUsdc(BigInt(quote.minOutMinor))} ${unit.out}`} sub={`Into ${into}`} mono />
        ) : null}
        <Row label="Splashz fee" value="No Splashz fee on a swap" sub="The route’s cost is in the market figure above." />
      </>
    );
  }

  function quoteReasons() {
    if (!quote || quote.error || quote.reasons.length === 0) return null;
    return (
      <div className="jd-tr-warn">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="space-y-1">{quote.reasons.map((r) => <p key={r}>{r}</p>)}</div>
      </div>
    );
  }

  function ownersBox() {
    return (
      <div className="jd-tr-note">
        <span className="jd-tr-tile jd-tr-tile-sm" aria-hidden="true"><KeyRound className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="jd-tr-note-title">Approvals</p>
          <p className="jd-tr-note-text">
            {statusLine?.tone === 'ok'
              ? "Your wallet's owners sign this. The threshold your owners set applies, and nothing moves until it is met."
              : statusLine ? statusLine.detail : 'Your wallet’s owners sign every swap.'}
          </p>
        </div>
      </div>
    );
  }

  function sendBar(kind: FlowKind) {
    return (
      <>
        {(disabledReason || sendError) && (
          <p role={sendError ? 'alert' : undefined} className={cn('mt-4 text-[14px] leading-6', sendError ? 'font-bold jd-tr-error' : 'text-[var(--jd-sub)]')}>
            {sendError ?? disabledReason}
          </p>
        )}
        <div className="jd-tr-actions">
          <button type="button" onClick={() => go({ kind, step: kind === 'subscribe' ? 3 : 1 })} className="dash-btn dash-btn-ghost jd-tr-btn">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
          </button>
          <span className="flex flex-wrap items-center justify-end gap-4">
            <button type="button" onClick={() => go({ kind, step: kind === 'subscribe' ? 2 : 1 })} className="jd-tr-linkbtn">Change amount</button>
            <button type="button" onClick={() => void sendToSigners(kind)} disabled={sendDisabled} className="dash-btn dash-btn-gold jd-tr-btn">
              {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <PenLine className="h-4 w-4" aria-hidden="true" />}
              {sandboxRoute ? 'Record a sandbox order' : 'Send to owners to sign'}
            </button>
          </span>
        </div>
      </>
    );
  }

  /** The risk statements, each ticked on its own or all at once with the last box. */
  function riskChecklist() {
    return (
      <fieldset className="space-y-3">
        <legend className="sr-only">Risks of {TBILLS_NAME}</legend>
        {RISKS.map((text, i) => (
          <label key={text} className="jd-tr-check">
            <input
              type="checkbox"
              checked={risks[i]}
              onChange={(e) => {
                const on = e.target.checked;
                setRisks((r) => r.map((v, j) => (j === i ? on : v)));
              }}
            />
            <span>{text}</span>
          </label>
        ))}
        {/* Ticks (or clears) every statement above; part-ticked shows as a dash. */}
        <label className="jd-tr-check is-all">
          <input
            type="checkbox"
            checked={allTicked}
            ref={(el) => { if (el) el.indeterminate = someTicked && !allTicked; }}
            onChange={(e) => {
              const on = e.target.checked;
              setRisks((r) => r.map(() => on));
            }}
          />
          <span>I have read and agree to all of the above</span>
        </label>
      </fieldset>
    );
  }

  /** The step guide, with a close button; once closed, only a link to bring it back. */
  function stepGuide(steps: readonly string[], step: number) {
    const complete = step === steps.length;
    if (guideHidden) {
      return (
        <p className="flex flex-wrap items-center gap-x-3">
          <span className="sr-only">{complete ? `All ${steps.length} steps done` : `Step ${step} of ${steps.length}: ${steps[step - 1]}`}</span>
          <button id="tr-guide-toggle" type="button" onClick={() => toggleGuide(false)} className="jd-tr-linkbtn jd-tr-linkbtn-sm">Show the guide</button>
        </p>
      );
    }
    return (
      <JadeStepper
        steps={steps}
        step={step}
        complete={complete}
        aside={(
          <button id="tr-guide-toggle" type="button" onClick={() => toggleGuide(true)} className="jd-tr-guide-x" aria-label="Close the step guide" title="Close the step guide">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      />
    );
  }

  function doneHead(title: string) {
    return (
      <>
        <span className="jd-tr-done" aria-hidden="true"><Check className="h-6 w-6" strokeWidth={3} /></span>
        <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2 mt-4">{title}</h2>
      </>
    );
  }

  function tbillsDetail() {
    return (
      <>
        <div className="mt-6 flex items-start gap-4">
          <span className="jd-tr-tile jd-tr-tile-lg" aria-hidden="true"><Landmark className="h-6 w-6" /></span>
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2">{TBILLS_NAME}</h2>
            <div className="mt-2 flex flex-wrap gap-2"><StatusPill status={tbillsStatus} /><InterestPill /></div>
          </div>
        </div>
        <p className="jd-tr-lede mt-4">
          A place for USDC your business does not need this month. It is swapped for USDY, a token backed by US Treasury bills, and held in your own Splashz Wallet the whole time. Splashz never holds it.
        </p>

        <section className="jd-tr-today mt-5" aria-labelledby="today-title">
          <div className="jd-tr-today-head">
            <h3 id="today-title" className="text-[16px] font-extrabold">USDY today</h3>
            <span className="text-[13px] text-white/85">Read from Sui when this page opened.</span>
          </div>
          <div className="jd-tr-today-grid">
            <div><span>USDY price</span><b>{priceMicros !== null ? formatUsdc(priceMicros) : '—'}</b><small>{priceMicros !== null ? `USDC${overview?.price.status === 'STALE' ? ', stale' : ''}` : overview ? 'Unavailable' : 'Reading…'}</small></div>
            <div><span>Modeled rate</span><b>{overview && apy > 0 ? `${apy}%` : '—'}</b><small>a year, variable</small></div>
            <div>
              <span>Price feed</span>
              <b className="jd-tr-today-time">{overview ? { LIVE: 'Live', STALE: 'Stale', UNAVAILABLE: 'Unavailable' }[overview.price.status] : '—'}</b>
              <small>{overview?.price.status === 'STALE' ? 'last reading is old' : 'read from Sui'}</small>
            </div>
            <div><span>You hold</span><b>{usdyMinor !== null ? formatUsdc(usdyMinor) : '—'}</b><small>USDY</small></div>
          </div>
          <div className="jd-tr-today-foot">
            <span className="jd-tr-tile jd-tr-tile-mint" aria-hidden="true"><Link2 className="h-5 w-5" /></span>
            <div>
              <span className="block text-[13px] text-[var(--jd-sub)]">Issued by</span>
              <b className="block text-[16px] text-[var(--jd-ink)]">{issuer.charAt(0).toUpperCase() + issuer.slice(1)}</b>
              <p className="mt-1 text-[14px] leading-6 text-[var(--jd-sub)]">USDY is native on Sui and is not offered to US persons. Splashz connects your wallet to the Sui market; your owners approve every move.</p>
              {overview?.price.asOf ? (
                <p className="mt-1 text-[13px] text-[var(--jd-sub)]">Price read <LocalTime value={overview.price.asOf} /></p>
              ) : null}
            </div>
          </div>
        </section>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {[
            { icon: ChartLine, label: 'Rate', value: 'Variable', note: 'It moves with US Treasury yields. You see the quote before you sign.' },
            { icon: Clock, label: 'Withdraw', value: 'Any time', note: 'Swap USDY back to USDC on Sui, at the price the market pays then.' },
            { icon: ReceiptText, label: 'Splashz fee', value: 'None on a swap', note: 'The route’s cost is in the market figure on every quote.' },
            { icon: ShieldCheck, label: 'Who holds it', value: 'Your business', note: 'Your own Splashz Wallet. Splashz has no key to it.' },
          ].map((t) => (
            <div key={t.label} className="jd-tr-fact">
              <span className="jd-tr-tile jd-tr-tile-mint" aria-hidden="true"><t.icon className="h-5 w-5" /></span>
              <div>
                <span className="block text-[13px] text-[var(--jd-sub)]">{t.label}</span>
                <b className="block text-[16px] text-[var(--jd-ink)]">{t.value}</b>
                <span className="block text-[13px] leading-5 text-[var(--jd-sub)]">{t.note}</span>
              </div>
            </div>
          ))}
        </div>

        <h3 className="mt-6 text-[15px] font-extrabold text-[var(--jd-ink)]">How it works</h3>
        {/* A real sequence, so the steps are numbered. */}
        <ol className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { title: 'Quote', desc: 'Splashz prices the swap at the redemption rate and on the Sui market, side by side.', icon: Zap },
            { title: 'Owners sign', desc: "The swap goes to your wallet's owners. It runs only at your wallet's threshold.", icon: KeyRound },
            { title: 'USDY in your wallet', desc: 'Backed by short-dated US Treasury bills. Its price moves; the rate is variable.', icon: Landmark },
            { title: 'Take it back any time', desc: 'Swap USDY back to USDC on Sui, at the price the market pays then.', icon: ArrowLeft },
          ].map((s, i) => (
            <li key={s.title} className="jd-tr-how">
              <span className="jd-tr-how-n" aria-hidden="true">{i + 1}</span>
              <b className="mt-2 block text-[15px] text-[var(--jd-ink)]">{s.title}</b>
              <span className="mt-1 block text-[13px] leading-5 text-[var(--jd-sub)]">{s.desc}</span>
            </li>
          ))}
        </ol>

        <div className="jd-tr-note mt-4">
          <ArrowUpRight className="mt-0.5 h-5 w-5 shrink-0 text-[var(--jd-ink)]" aria-hidden="true" />
          <div>
            <p className="jd-tr-note-title">When you withdraw</p>
            <p className="jd-tr-note-text">Your USDY swaps back to USDC on Sui at what the market pays that day, and lands in your Splashz Wallet. You see the quote, and the least you will get, before your owners sign.</p>
          </div>
        </div>
      </>
    );
  }

  function staticDetail(p: StaticProduct) {
    const Icon = STATIC_ICON[p.id];
    return (
      <>
        <div className="flex items-start gap-4">
          <span className={cn('jd-tr-tile jd-tr-tile-lg', p.status === 'Coming' && 'jd-tr-tile-quiet')} aria-hidden="true"><Icon className="h-6 w-6" /></span>
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2">{p.name}</h2>
            <div className="mt-2 flex flex-wrap gap-2"><StatusPill status={p.status} /><InterestPill /></div>
          </div>
        </div>
        <p className="jd-tr-lede mt-4">{p.body}</p>
        <dl className="jd-tr-kv mt-4">
          {p.rows.map((r) => <Row key={r.label} label={r.label} value={r.value} />)}
        </dl>
        {p.risk ? (
          <div className="jd-tr-warn mt-4">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{p.risk}</p>
          </div>
        ) : null}
        <div className="jd-tr-note mt-4">
          <span className="jd-tr-tile jd-tr-tile-sm" aria-hidden="true"><Clock className="h-5 w-5" /></span>
          <div>
            <p className="jd-tr-note-title">{p.status === 'Q1 2027' ? 'Opens in Q1 2027' : 'Coming'}</p>
            <p className="jd-tr-note-text">There is nothing to subscribe to yet, and nothing to do until it opens. It shows here, with its rate and its risks, when it does.</p>
          </div>
        </div>
        <div className="jd-tr-actions">
          <button type="button" onClick={() => go({ kind: 'products' })} className="dash-btn dash-btn-ghost jd-tr-btn">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
          </button>
          <button type="button" onClick={() => go({ kind: 'overview' })} className="dash-btn dash-btn-gold jd-tr-btn">Back to Treasury</button>
        </div>
      </>
    );
  }

  function subscribeFlow(step: number) {
    return (
      <section className="dash-block min-w-0 p-5 sm:p-6" aria-label={`Subscribe: ${SUBSCRIBE_STEPS[step - 1]}`}>
        {step < 5 ? <BackLink label={step === 1 ? 'All products' : 'Back'} onClick={() => (step === 1 ? go({ kind: 'products' }) : go({ kind: 'subscribe', step: step - 1 }))} /> : null}
        <div className={step < 5 ? 'mt-3' : ''}>{stepGuide(SUBSCRIBE_STEPS, step)}</div>

        {step === 1 ? (
          <>
            {tbillsDetail()}
            <div className="jd-tr-actions">
              <button type="button" onClick={() => go({ kind: 'overview' })} className="dash-btn dash-btn-ghost jd-tr-btn"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back</button>
              <button type="button" onClick={() => go({ kind: 'subscribe', step: 2 })} className="dash-btn dash-btn-gold jd-tr-btn"><ArrowRight className="h-4 w-4" aria-hidden="true" /> Choose an amount</button>
            </div>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2 mt-6">How much?</h2>
            <p className="mt-1 text-[15px] text-[var(--jd-sub)]">Into {TBILLS_NAME}.</p>
            <div className="mt-5">{amountField('subscribe-amount', 'Amount')}</div>
            <dl className="jd-tr-kv mt-4">
              <Row label="From" value="Splashz Wallet" sub={usdcMinor !== null ? `${money(usdcMinor)} USDC to spend` : 'Balance not shown'} />
              {usdcMinor !== null && amountMinor !== null && !overBalance ? <Row label="Left to spend after" value={`${money(usdcMinor - amountMinor)} USDC`} /> : null}
              {amountMinor !== null && priceMicros !== null ? (
                <Row label="You get about" value={`${formatUsdc(usdyForUsdc(amountMinor, priceMicros))} USDY`} sub="At the redemption rate. The quote shows the Sui market." />
              ) : null}
            </dl>
            <div className="mt-5">{projectionSection()}</div>
            <div className="jd-tr-actions">
              <button type="button" onClick={() => go({ kind: 'subscribe', step: 1 })} className="dash-btn dash-btn-ghost jd-tr-btn"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back</button>
              <button type="button" onClick={() => go({ kind: 'subscribe', step: 3 })} disabled={amountMinor === null || overBalance} className="dash-btn dash-btn-gold jd-tr-btn"><ArrowRight className="h-4 w-4" aria-hidden="true" /> Continue</button>
            </div>
          </>
        ) : null}

        {step === 3 ? (
          <>
            <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2 mt-6">Before you subscribe</h2>
            <p className="mt-1 text-[15px] text-[var(--jd-sub)]">Read these and tick each one.</p>
            <div className="mt-5">{riskChecklist()}</div>
            <div className="jd-tr-actions">
              <button type="button" onClick={() => go({ kind: 'subscribe', step: 2 })} className="dash-btn dash-btn-ghost jd-tr-btn"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back</button>
              <span className="flex flex-wrap items-center justify-end gap-3">
                {!allTicked ? <span className="text-[14px] text-[var(--jd-sub)]">Tick each one to continue</span> : null}
                <button type="button" onClick={() => toApprove('subscribe')} disabled={!allTicked || amountMinor === null} className="dash-btn dash-btn-gold jd-tr-btn"><ArrowRight className="h-4 w-4" aria-hidden="true" /> Continue</button>
              </span>
            </div>
          </>
        ) : null}

        {step === 4 ? (
          <>
            <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2 mt-6">Check and approve</h2>
            <p className="mt-1 text-[15px] text-[var(--jd-sub)]">This is exactly what goes to your wallet&rsquo;s owners to sign.</p>
            <div className="jd-tr-sign mt-5">
              <div className="jd-tr-sign-head">
                <span className="jd-tr-tile jd-tr-tile-mint" aria-hidden="true"><Landmark className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] text-white/85">You are subscribing to</span>
                  <b className="block text-[18px]">{TBILLS_NAME}</b>
                </span>
                <span className="text-right">
                  <span className="block text-[14px] text-white/85">Amount</span>
                  {amountMinor !== null ? (
                    <span className="jd-tr-amt jd-tr-amt-md jd-tr-amt-light">
                      <span className="tabular-nums">{split(amountMinor)[0]}<small>.{split(amountMinor)[1]}</small></span>
                      <span className="jd-tr-unit jd-tr-unit-light">USDC</span>
                    </span>
                  ) : null}
                </span>
              </div>
              <dl className="jd-tr-kv jd-tr-sign-rows">
                <Row label="From" value="Splashz Wallet" sub={usdcMinor !== null && amountMinor !== null && !overBalance ? `${money(usdcMinor - amountMinor)} USDC left to spend after` : undefined} />
                <Row label="Rate now" value="Variable" sub={apy > 0 ? `Modeled at ${apy}% a year. It can go down as well as up.` : 'It can go down as well as up.'} />
                {quoteRows('your Splashz Wallet')}
                <Row label="Withdraw" value="Any time" sub="At the price the market pays then" />
                <Row label="Risks you ticked" value={`${risks.filter(Boolean).length} of ${risks.length}`} sub="Rate changes, market depth, interest-based, Splashz never holds it" />
              </dl>
            </div>
            {quoteReasons()}
            <div className="mt-4">{ownersBox()}</div>
            {sendBar('subscribe')}
          </>
        ) : null}

        {step === 5 && sent ? (
          <>
            <div className="mt-6">{doneHead(sent.sandbox ? 'Recorded in the sandbox' : 'Sent to your owners')}</div>
            <p role="status" className="mt-2 text-[15px] text-[var(--jd-sub)]">{sent.message}</p>
            <dl className="jd-tr-kv jd-tr-boxed mt-5">
              <Row label="Product" value={TBILLS_NAME} />
              <Row label="Amount" value={`${money(sent.amountMinor)} USDC`} />
              {sent.minOutMinor ? <Row label="You get at least" value={`${formatUsdc(BigInt(sent.minOutMinor))} USDY`} mono /> : null}
              <Row label="Status" value={sent.sandbox ? 'Sandbox, not sent' : 'Waiting for signatures'} sub={sent.sandbox ? 'Nothing was swapped.' : 'It runs once your wallet’s threshold is met.'} />
              <Row label="Withdraw" value="Any time" sub="At the price the market pays then" />
            </dl>
            <div className="mt-5 flex flex-wrap gap-3">
              <button type="button" onClick={() => go({ kind: 'overview' })} className="dash-btn dash-btn-gold jd-tr-btn">Back to Treasury</button>
              <Link href="/dashboard" className="dash-btn dash-btn-ghost jd-tr-btn"><House className="h-4 w-4" aria-hidden="true" /> Go to Home</Link>
            </div>
          </>
        ) : null}
      </section>
    );
  }

  function moveFlow(kind: 'add' | 'out', step: number) {
    const adding = kind === 'add';
    return (
      <section className="dash-block min-w-0 p-5 sm:p-6" aria-label={`${adding ? 'Add money' : 'Withdraw'}: ${MOVE_STEPS[step - 1]}`}>
        {step < 3 ? <BackLink label={step === 1 ? 'Treasury' : 'Back'} onClick={() => (step === 1 ? go({ kind: 'overview' }) : go({ kind, step: 1 }))} /> : null}
        <div className={step < 3 ? 'mt-3' : ''}>{stepGuide(MOVE_STEPS, step)}</div>

        {step === 1 ? (
          <>
            <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2 mt-6">{adding ? 'Add money to Treasury' : 'Withdraw from Treasury'}</h2>
            <p className="mt-1 text-[15px] text-[var(--jd-sub)]">{adding ? 'From your Splashz Wallet into what you already hold.' : 'Back to your Splashz Wallet.'}</p>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor={`${kind}-product`} className="jd-tr-label">{adding ? 'Into' : 'From'}</label>
                <select id={`${kind}-product`} className="jd-tr-field mt-2" defaultValue="tbills">
                  <option value="tbills">{adding ? TBILLS_NAME : `${TBILLS_NAME} · ${usdyMinor !== null ? formatUsdc(usdyMinor) : '—'} USDY`}</option>
                </select>
              </div>
              {amountField(`${kind}-amount`, `Amount (${unit.in})`)}
            </div>
            {adding ? (
              <>
                <dl className="jd-tr-kv mt-4">
                  <Row label="From" value="Splashz Wallet" sub={usdcMinor !== null ? `${money(usdcMinor)} USDC to spend` : 'Balance not shown'} />
                </dl>
                <h3 className="mt-6 text-[15px] font-extrabold text-[var(--jd-ink)]">Before you add money</h3>
                <p className="mt-1 text-[14px] text-[var(--jd-sub)]">Read these and tick each one.</p>
                <div className="mt-3">{riskChecklist()}</div>
              </>
            ) : (
              <p className="mt-3 flex items-start gap-2 text-[14px] text-[var(--jd-sub)]">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--jd-mint-ink)]" aria-hidden="true" />
                USDY swaps back to USDC on Sui at the price the market pays then. The quote shows it before your owners sign.
              </p>
            )}
            <div className="jd-tr-actions">
              <button type="button" onClick={() => go({ kind: 'overview' })} className="dash-btn dash-btn-ghost jd-tr-btn"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back</button>
              <span className="flex flex-wrap items-center justify-end gap-3">
                {adding && !allTicked ? <span className="text-[14px] text-[var(--jd-sub)]">Tick each one to continue</span> : null}
                <button type="button" onClick={() => toApprove(kind)} disabled={amountMinor === null || overBalance || (adding && !allTicked)} className="dash-btn dash-btn-gold jd-tr-btn"><ArrowRight className="h-4 w-4" aria-hidden="true" /> Continue</button>
              </span>
            </div>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <h2 ref={headingRef} tabIndex={-1} className="jd-tr-h2 mt-6">Approve</h2>
            <dl className="jd-tr-kv mt-4">
              {adding ? <Row label="Into" value={TBILLS_NAME} /> : <><Row label="From" value={TBILLS_NAME} /><Row label="To" value="Splashz Wallet" /></>}
              <Row label="Amount" value={amountMinor !== null ? `${formatUsdc(amountMinor)} ${unit.in}` : '—'} />
              {quoteRows(adding ? 'your Splashz Wallet, as USDY' : 'your Splashz Wallet')}
              <Row label="Approval" value="Your wallet’s owners" sub="At the threshold your owners set" />
            </dl>
            {quoteReasons()}
            {statusLine && statusLine.tone !== 'ok' ? <div className="mt-4">{ownersBox()}</div> : null}
            {sendBar(kind)}
          </>
        ) : null}

        {step === 3 && sent ? (
          <>
            {doneHead(sent.sandbox ? 'Recorded in the sandbox' : adding ? 'Sent to your owners' : 'Sent to your owners to sign')}
            <p role="status" className="mt-2 text-[15px] text-[var(--jd-sub)]">
              {sent.message}{' '}
              {sent.sandbox
                ? ''
                : adding
                  ? `Once they sign, ${money(sent.amountMinor)} USDC goes into ${TBILLS_NAME}.`
                  : `Once they sign, the USDC lands in your Splashz Wallet. You will see it in Wallet.`}
            </p>
            <div className="mt-5">
              <button type="button" onClick={() => go({ kind: 'overview' })} className="dash-btn dash-btn-gold jd-tr-btn">Back to Treasury</button>
            </div>
          </>
        ) : null}
      </section>
    );
  }

  function productsView() {
    return (
      <section className="dash-block min-w-0 p-5 sm:p-6" aria-labelledby="products-title">
        <BackLink label="Treasury" onClick={() => go({ kind: 'overview' })} />
        <h2 id="products-title" ref={headingRef} tabIndex={-1} className="jd-tr-h2 mt-3">Products</h2>
        <p className="mt-1 text-[15px] text-[var(--jd-sub)]">Rates move. You see the quote and every risk before you approve.</p>
        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          {productCard('tbills')}
          {productCard('vault')}
          {productCard('lending')}
        </div>
        <div className="mt-5">{productCard('borrow', true)}</div>
      </section>
    );
  }

  // Bottom room at phone width, so the floating Zeke button never covers the last lines.
  return (
    <div className="jd-tr mx-auto w-full max-w-7xl space-y-5 pb-24 sm:pb-0">
      <header className="dash-reveal">
        <h1 ref={view.kind === 'overview' ? headingRef : undefined} tabIndex={-1} className="dash-title">Treasury</h1>
        <p className="dash-page-desc mt-2 max-w-2xl leading-6">Earn on idle USDC; every product shows its rate, its risks and how to get out.</p>
      </header>

      {view.kind === 'overview' ? (
        <>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            {heroCard()}
            {cashCard()}
          </div>
          {positionsCard()}
          {activityCard()}

          <div className="flex items-center justify-between gap-3 pt-1">
            <h2 className="jd-tr-h2 jd-tr-h2-sm">What you can subscribe to</h2>
            <button type="button" onClick={() => go({ kind: 'products' })} className="jd-tr-linkbtn">Compare all</button>
          </div>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            {(['tbills', 'vault', 'lending', 'borrow'] as const).map((id) => productCard(id))}
          </div>

          {/* The fund manager: behind its flag until legal signs off the wording */}
          {overview && overview.flags.fundReferral && (
            <FundReferralPanel label={overview.fundManager} canAnswer={overview.role === 'OWNER'} />
          )}

          {/* Tokenized stocks: a later phase, hidden unless switched on */}
          {overview && overview.flags.tokenizedStocks && (
            <section className="dash-block p-5" aria-labelledby="stocks-title">
              <h2 id="stocks-title" className="jd-tr-h3">Tokenized stocks and ETFs</h2>
              <p className="mt-1 max-w-2xl text-[14px] leading-6 text-[var(--jd-sub)]">
                Held in a multisig of your own on Solana, with the same signers as your Splashz Wallet. USDC moves there by a cross-chain USDC transfer, and back the same way.
              </p>
              <Link href="/dashboard/customer-service" className="jd-tr-linkbtn mt-2">
                Ask about access <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </section>
          )}

          {/* W9.4: where your money sits, partner-of-record path, config-driven */}
          <div className="jd-tr-path">
            <MoneyPathPanel />
          </div>
        </>
      ) : null}

      {view.kind === 'products' ? productsView() : null}
      {view.kind === 'detail' ? (
        <section className="dash-block min-w-0 p-5 sm:p-6" aria-label={STATIC_PRODUCTS[view.product].name}>
          <BackLink label="All products" onClick={() => go({ kind: 'products' })} />
          <div className="mt-4">{staticDetail(STATIC_PRODUCTS[view.product])}</div>
        </section>
      ) : null}
      {view.kind === 'subscribe' ? subscribeFlow(view.step) : null}
      {view.kind === 'add' || view.kind === 'out' ? moveFlow(view.kind, view.step) : null}
    </div>
  );
}
