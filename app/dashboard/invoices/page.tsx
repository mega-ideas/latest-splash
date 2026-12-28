'use client';

/**
 * Invoices (v2 brief 5.8, Jade handoff 19 Dec 2026). The page opens on a hub:
 *   Get paid       invoices the business sends, with a pay link
 *   Pay invoices   invoices its suppliers send, read by Zeke, checked by a
 *                  person, paid to a verified recipient (the old "Inspection
 *                  loop", whose ?view=loop links land here)
 *   the list       both ways, Owed to you and You owe
 * with the three totals under them, each read from the server.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Download, FileText, Plus, Send, Upload } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import GetPaid, { HubStat, fetchInvoices, invoiceTotals, retryInvoices, usdc } from '@/components/invoices/GetPaid';
import PayInvoices from '@/components/invoices/PayInvoices';
import { formatMicros, toMicros } from '@/lib/bills/amount';
import type { BillView } from '@/lib/server/bills';

type View = 'hub' | 'get-paid' | 'pay' | 'list';
type ListTab = 'owed' | 'owe';

type BillsBody = { business?: { name?: string } | null; bills?: BillView[]; canWrite?: boolean };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : iso;
}

function fromUrl(): { view: View; tab: ListTab } {
  const params = new URLSearchParams(window.location.search);
  const v = params.get('view');
  const tab: ListTab = params.get('tab') === 'owe' ? 'owe' : 'owed';
  if (v === 'pay' || v === 'loop') return { view: 'pay', tab };
  if (v === 'get-paid') return { view: 'get-paid', tab };
  if (v === 'list') return { view: 'list', tab };
  return { view: 'hub', tab };
}

/** What the business owes its suppliers: open supplier invoices, summed in USD only (USDC pays USD one for one). */
function oweTotals(bills: BillView[]) {
  const open = bills.filter((b) => b.status === 'review' || b.status === 'scheduled' || b.status === 'approving');
  let micros = 0n;
  let otherCurrency = 0;
  let nextDue: string | null = null;
  for (const b of open) {
    const amount = b.confirmed?.amount ?? b.extraction.fields.amount.value;
    const currency = (b.confirmed?.currency ?? b.extraction.fields.currency.value ?? '').toUpperCase();
    const due = b.confirmed?.dueDate ?? b.extraction.fields.dueDate.value;
    if (due && (!nextDue || due < nextDue)) nextDue = due;
    if (!amount) continue;
    if (currency !== 'USD' && currency !== 'USDC') { otherCurrency += 1; continue; }
    try { micros += toMicros(amount); } catch { /* an amount not read cleanly is left out */ }
  }
  return { count: open.length, amount: formatMicros(micros, 'USD'), otherCurrency, nextDue };
}

export default function InvoicesPage() {
  const [view, setView] = useState<View>('hub');
  const [tab, setTab] = useState<ListTab>('owed');
  const [billId, setBillId] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ open: number | null; toReview: number | null }>({ open: null, toReview: null });
  const [issuerName, setIssuerName] = useState('');
  const [bills, setBills] = useState<BillView[] | null>(null);
  const [billsFailed, setBillsFailed] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const invoicesQuery = useQuery({ queryKey: ['invoices'], queryFn: fetchInvoices, retry: retryInvoices });

  const loadBills = useCallback(() => {
    // The business's name for a new invoice, the count on the Pay invoices door and the You owe total.
    void fetch('/api/bills', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: BillsBody | null) => {
        if (!body) { setBillsFailed(true); return; }
        setBillsFailed(false);
        if (body.business?.name) setIssuerName(body.business.name);
        setCanWrite(Boolean(body.canWrite));
        if (body.bills) {
          setBills(body.bills);
          setCounts((c) => ({ ...c, toReview: body.bills!.filter((b) => b.status === 'review').length }));
        }
      })
      .catch(() => setBillsFailed(true));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const at = fromUrl();
      setView(at.view);
      setTab(at.tab);
      loadBills();
    }, 0);
    return () => clearTimeout(t);
  }, [loadBills]);

  const go = useCallback((next: View, nextTab?: ListTab) => {
    setView(next);
    if (nextTab) setTab(nextTab);
    if (next !== 'pay') setBillId(null);
    const url = new URL(window.location.href);
    if (next === 'hub') url.searchParams.delete('view');
    else url.searchParams.set('view', next);
    if (next === 'list') url.searchParams.set('tab', nextTab ?? tab);
    else url.searchParams.delete('tab');
    window.history.replaceState(null, '', url);
    window.scrollTo({ top: 0 });
    if (next === 'hub') loadBills();
  }, [tab, loadBills]);

  const onOpenCount = useCallback(({ open }: { open: number }) => setCounts((c) => (c.open === open ? c : { ...c, open })), []);
  const onReviewCount = useCallback(({ toReview }: { toReview: number }) => setCounts((c) => (c.toReview === toReview ? c : { ...c, toReview })), []);

  const owed = useMemo(() => (invoicesQuery.data ? invoiceTotals(invoicesQuery.data.invoices) : null), [invoicesQuery.data]);
  const owe = useMemo(() => (bills ? oweTotals(bills) : null), [bills]);

  const doors = [
    {
      key: 'get-paid' as const,
      title: 'Get paid',
      body: 'Send an invoice with a pay link and see when it is paid.',
      action: 'Create an invoice',
      icon: Download,
      badge: counts.open === null ? null : `${counts.open} open`,
    },
    {
      key: 'pay' as const,
      title: 'Pay invoices',
      body: 'Zeke reads a supplier’s invoice. You check it, schedule it and approve it.',
      action: 'Add an invoice to pay',
      icon: Send,
      badge: counts.toReview === null ? null : `${counts.toReview} to review`,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5">
      <header className="dash-reveal">
        <h1 className="dash-title">Invoices</h1>
        <p className="dash-page-desc mt-2 max-w-[65ch] leading-6">Get paid with a pay link, or pay a supplier once you have checked their invoice.</p>
      </header>

      {view === 'hub' && (
        <div className="space-y-6">
          <div className="grid gap-5 md:grid-cols-2">
            {doors.map(({ key, title, body, action, icon: Icon, badge }) => (
              <button key={key} type="button" onClick={() => go(key)} className="jd-inv-door">
                <span className="flex w-full items-start justify-between gap-3">
                  <span className="jd-inv-door-icon"><Icon className="h-[26px] w-[26px]" aria-hidden="true" /></span>
                  {badge && <span className="jd-inv-badge dash-num">{badge}</span>}
                </span>
                <span>
                  <span className="jd-inv-door-title">{title}</span>
                  <span className="jd-inv-door-body">{body}</span>
                </span>
                <span className="jd-inv-door-go">{action} <ArrowRight className="h-4 w-4" aria-hidden="true" /></span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <h2 className="text-[20px] font-black tracking-[-0.02em] text-[var(--jd-ink)]">Where you stand</h2>
            <button type="button" onClick={() => go('list', 'owed')} className="dash-btn dash-btn-ghost"><FileText className="h-4 w-4" aria-hidden="true" />See all invoices</button>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            <HubStat
              icon={Download}
              label="Owed to you"
              value={owed ? usdc(owed.openAmount) : null}
              failed={Boolean(invoicesQuery.error)}
              onRetry={() => void invoicesQuery.refetch()}
              sub={owed ? `${owed.openCount} open invoice${owed.openCount === 1 ? '' : 's'} · ${owed.overdue} overdue` : null}
            />
            <HubStat
              icon={Send}
              label="You owe"
              value={owe ? owe.amount : null}
              failed={billsFailed}
              onRetry={loadBills}
              sub={owe ? `${owe.count} supplier invoice${owe.count === 1 ? '' : 's'}${owe.nextDue ? ` · next due ${shortDay(owe.nextDue)}` : ''}${owe.otherCurrency > 0 ? ` · ${owe.otherCurrency} in other currencies, not in this total` : ''}` : null}
            />
            <HubStat
              icon={Check}
              label="Paid this month"
              value={owed ? usdc(owed.paidMonth) : null}
              failed={Boolean(invoicesQuery.error)}
              onRetry={() => void invoicesQuery.refetch()}
              sub={owed ? `${owed.paidMonthCount} invoice${owed.paidMonthCount === 1 ? '' : 's'} paid to you` : null}
            />
          </div>
        </div>
      )}

      {view === 'get-paid' && (
        <GetPaid mode="create" issuerName={issuerName} onCounts={onOpenCount} onBack={() => go('hub')} onSeeAll={() => go('list', 'owed')} />
      )}

      {view === 'pay' && (
        <PayInvoices key={billId ?? 'new'} mode="flow" initialBillId={billId} onCounts={onReviewCount} onBack={() => go('hub')} onSeeAll={() => go('list', 'owe')} />
      )}

      {view === 'list' && (
        <div className="space-y-5">
          <section className="dash-block jd-inv-block p-4 sm:p-6" aria-label="List of invoices">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="Invoices" className="jd-inv-seg">
                {([['owed', 'Owed to you'], ['owe', 'You owe']] as const).map(([key, label]) => (
                  <button
                    key={key}
                    id={`tab-${key}`}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    aria-controls={`panel-${key}`}
                    tabIndex={tab === key ? 0 : -1}
                    onClick={() => go('list', key)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                        e.preventDefault();
                        const next = key === 'owed' ? 'owe' : 'owed';
                        go('list', next);
                        document.getElementById(`tab-${next}`)?.focus();
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {tab === 'owed' ? (
                <button type="button" onClick={() => go('get-paid')} className="dash-btn dash-btn-gold"><Plus className="h-4 w-4" aria-hidden="true" />New invoice</button>
              ) : canWrite ? (
                <button type="button" onClick={() => { setBillId(null); go('pay'); }} className="dash-btn dash-btn-gold"><Upload className="h-4 w-4" aria-hidden="true" />Upload an invoice</button>
              ) : null}
            </div>

            <div id="panel-owed" role="tabpanel" aria-labelledby="tab-owed" hidden={tab !== 'owed'} className="mt-4">
              {tab === 'owed' && <GetPaid mode="list" issuerName={issuerName} onCounts={onOpenCount} />}
            </div>
            <div id="panel-owe" role="tabpanel" aria-labelledby="tab-owe" hidden={tab !== 'owe'} className="mt-4">
              {tab === 'owe' && <PayInvoices mode="list" onCounts={onReviewCount} onOpenBill={(id) => { setBillId(id); go('pay'); }} />}
            </div>
          </section>
          <button type="button" onClick={() => go('hub')} className="jd-inv-back">
            <span className="jd-inv-back-dot"><ArrowLeft className="h-4 w-4" aria-hidden="true" /></span>Back to invoices
          </button>
        </div>
      )}
    </div>
  );
}
