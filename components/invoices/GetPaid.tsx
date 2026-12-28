'use client';

/**
 * Get paid (v2 brief 5.8): invoices the business sends, each with a pay link,
 * a status that only moves forward (lib/invoices/status.ts) and a receipt
 * once paid. Two modes on the Jade page: the list (Owed to you) and the
 * create flow (CreateInvoiceDialog, inline). The hub's totals are drawn by
 * HubStat, below.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, ExternalLink, Loader2, ReceiptText, RefreshCw, Search, X, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';

import CreateInvoiceDialog from '@/components/invoices/CreateInvoiceDialog';
import LocalTime from '@/components/LocalTime';
import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { suiScanTxUrlOn } from '@/lib/explorer';
import { STABLECOIN_NETWORK } from '@/lib/payments/stablecoin-lane';
import { INVOICE_STATUS_LABEL, canMoveInvoice, invoiceOpen } from '@/lib/invoices/status';
import { totalsFigure } from '@/lib/invoices/totals-figure';
import type { InvoiceRecord, InvoiceStatusV2 } from '@/lib/server/operations';
import { cn } from '@/lib/utils';
import { friendlyError } from '@/lib/ui/friendly-error';
import LoadProblem from './LoadProblem';

/** Jade status pills (styles/jade-dashboard.css). */
const STATUS_PILL: Record<InvoiceStatusV2, string> = {
  draft: 'jd-pill-off',
  sent: 'jd-pill-info',
  viewed: 'jd-pill-info',
  reported: 'jd-pill-wait',
  overdue: 'jd-pill-bad',
  paid: 'jd-pill-ok',
  settled: 'jd-pill-ok',
};

const FILTERS: Array<'all' | 'open' | InvoiceStatusV2> = ['all', 'open', 'overdue', 'paid', 'reported', 'settled'];
const FILTER_LABEL: Record<string, string> = { all: 'All', open: 'Open', reported: 'Payer says paid', overdue: 'Overdue', paid: 'Paid', settled: 'Settled' };

export async function fetchInvoices() {
  const response = await fetch('/api/invoices', { cache: 'no-store' }).catch(() => null);
  if (!response) throw Object.assign(new Error('Could not reach Splashz. Check your connection and try again.'), { status: 0 });
  if (!response.ok) throw Object.assign(new Error(friendlyError('Invoices could not be loaded.', { status: response.status })), { status: response.status });
  return (await response.json()) as { invoices: InvoiceRecord[] };
}

/** One quiet retry for a blip; none when the session is gone or the role may not read invoices. The page then shows the error and Try again. */
export function retryInvoices(failures: number, error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return failures < 1 && status !== 401 && status !== 403;
}

export function usdc(value: string | number): string {
  return Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Owed to you (every open invoice), how many are overdue, and what was paid this month. */
export function invoiceTotals(invoices: InvoiceRecord[]) {
  const month = new Date().toISOString().slice(0, 7);
  const open = invoices.filter((i) => invoiceOpen(i.status));
  const paidMonth = invoices.filter((i) => (i.status === 'paid' || i.status === 'settled') && (i.usdcPaidAt ?? i.updatedAt).slice(0, 7) === month);
  return {
    openAmount: open.reduce((s, i) => s + Number(i.amountUsd || 0), 0),
    openCount: open.length,
    overdue: invoices.filter((i) => i.status === 'overdue').length,
    paidMonth: paidMonth.reduce((s, i) => s + Number(i.amountUsd || 0), 0),
    paidMonthCount: paidMonth.length,
  };
}

const NO_BUSINESS_WALLET = 'Invoices are paid into your business wallet, and your business does not have one yet. Set it up in Wallet, then share the link.';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A calendar day (YYYY-MM-DD) as "19 Nov 2026". A day has no time zone, so none is applied. */
function dateLabel(iso?: string): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

/**
 * One hub total. A figure never wraps and is never cut: it stays on one line
 * and steps down in size by its length (lib/invoices/totals-figure.ts, and
 * --len in styles/jade-invoices.css) until it fits its card.
 */
export function HubStat({ icon: Icon, label, value, sub, failed, onRetry }: { icon: LucideIcon; label: string; value: string | null; sub: string | null; failed: boolean; onRetry?: () => void }) {
  const figure = value === null ? null : totalsFigure(value);
  const [whole, cents] = figure ? figure.full.split('.') : ['', ''];
  return (
    <section className="jd-inv-stat" aria-label={label}>
      <span className="jd-inv-stat-label"><Icon className="h-[15px] w-[15px]" aria-hidden="true" />{label}</span>
      {figure ? (
        <div className="jd-inv-stat-figure">
          <p className={cn('dash-num jd-inv-stat-num whitespace-nowrap tabular-nums', figure.className)} title={figure.full} style={{ '--len': figure.display.length } as CSSProperties}>
            {figure.display === figure.full
              ? <>{whole}{cents !== undefined && <span className="jd-inv-cents">.{cents}</span>}</>
              : <><span aria-hidden="true">{figure.display}</span><span className="sr-only">{figure.full}</span></>}
          </p>
          <span className="jd-inv-stat-unit">USDC</span>
        </div>
      ) : failed ? (
        // A failed total is a quiet line, not a headline: the card says what happened and offers the way forward.
        <div className="jd-inv-stat-off">
          <p role="status">Could not be read just now.</p>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="jd-inv-stat-retry">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          ) : null}
        </div>
      ) : (
        <p className="jd-inv-stat-num" style={{ '--len': 13 } as CSSProperties}>…</p>
      )}
      {figure || !failed ? <p className="jd-inv-stat-sub">{sub ?? 'Loading…'}</p> : null}
    </section>
  );
}

export default function GetPaid({ mode, issuerName, onCounts, onBack, onSeeAll }: {
  mode: 'list' | 'create';
  issuerName: string;
  onCounts?: (counts: { open: number }) => void;
  onBack?: () => void;
  onSeeAll?: () => void;
}) {
  const queryClient = useQueryClient();
  const documentsOpen = useLaunchScope() !== 'stablecoin';
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [marking, setMarking] = useState<InvoiceRecord | null>(null);
  const [receipt, setReceipt] = useState<InvoiceRecord | null>(null);
  // A new invoice is a new form, with its own create key.
  const [round, setRound] = useState(0);
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ['invoices'], queryFn: fetchInvoices, retry: retryInvoices });
  const invoices = useMemo(() => data?.invoices ?? [], [data?.invoices]);

  useEffect(() => {
    // Only a loaded list is a count; an empty one while loading is not zero.
    if (data) onCounts?.({ open: data.invoices.filter((i) => invoiceOpen(i.status)).length });
  }, [data, onCounts]);

  const filtered = useMemo(() => invoices.filter((invoice) => {
    const q = search.trim().toLowerCase();
    const statusOk = filter === 'all' || (filter === 'open' ? invoiceOpen(invoice.status) : invoice.status === filter);
    return statusOk && (!q || invoice.payerOrgName?.toLowerCase().includes(q) || invoice.id.toLowerCase().includes(q) || invoice.memo?.toLowerCase().includes(q));
  }), [filter, invoices, search]);

  const statusMutation = useMutation({
    mutationFn: async ({ id, status, paymentReference }: { id: string; status: InvoiceStatusV2; paymentReference?: string }) => {
      const response = await fetch(`/api/invoices/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, ...(paymentReference ? { paymentReference } : {}) }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'The invoice was not updated.');
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['invoices'] }),
    onError: (e) => toast.error(e.message),
  });

  // Every open invoice against one read of the business's Splash Wallet on
  // Sui (lib/server/usdc-invoice-payments.ts). Reads and records; moves nothing.
  const usdcSync = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/invoices/usdc-sync', { method: 'POST' });
      const body = (await response.json().catch(() => ({}))) as { status?: string; paid?: Array<{ invoiceId: string }>; checked?: number; alreadyUsed?: string[]; reason?: string; error?: string };
      if (!response.ok) throw new Error(body.error ?? 'USDC payments could not be checked.');
      return body;
    },
    onSuccess: (body) => {
      if (body.status === 'NO_WALLET') toast.info(NO_BUSINESS_WALLET);
      else if (body.status === 'UNAVAILABLE') toast.error(`Sui could not be read just now: ${body.reason ?? 'try again shortly'}`);
      else {
        const paid = body.paid?.length ?? 0;
        toast.success(paid > 0 ? `${paid} invoice${paid === 1 ? '' : 's'} paid in USDC, recorded.` : `No new USDC payments across ${body.checked ?? 0} open invoice${body.checked === 1 ? '' : 's'}.`);
        if ((body.alreadyUsed?.length ?? 0) > 0) toast.warning('One transfer matched more than one invoice; it was recorded against the first only.');
      }
      void queryClient.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (e) => toast.error(e.message),
  });

  // A pay link pays the business wallet. With none yet there is nothing to share, and the list says why.
  const receive = useQuery({
    queryKey: ['invoice-receive-wallet'],
    queryFn: async () => {
      const response = await fetch('/api/invoices?receive=1', { cache: 'no-store' });
      if (!response.ok) return null;
      const body = (await response.json().catch(() => ({}))) as { receiveWallet?: { ready: boolean; reason?: string } };
      return body.receiveWallet ?? null;
    },
  });
  const noWallet = receive.data?.ready === false && receive.data.reason === 'no_wallet';

  async function copyPayLink(invoice: InvoiceRecord) {
    if (noWallet) {
      toast.info(NO_BUSINESS_WALLET);
      return;
    }
    await navigator.clipboard.writeText(`${window.location.origin}/pay/${invoice.payLinkSlug}`);
    toast.success('Pay link copied');
    if (invoice.status === 'draft') statusMutation.mutate({ id: invoice.id, status: 'sent' });
  }

  if (mode === 'create') {
    return (
      <CreateInvoiceDialog
        key={round}
        issuerName={issuerName || invoices[0]?.issuerOrg || ''}
        documentsOpen={documentsOpen}
        close={() => onBack?.()}
        onSeeAll={() => onSeeAll?.()}
        onNew={() => { setRound((r) => r + 1); window.scrollTo({ top: 0 }); }}
        onCreated={() => void queryClient.invalidateQueries({ queryKey: ['invoices'] })}
      />
    );
  }

  function actions(invoice: InvoiceRecord, compact = false) {
    return (
      <div className={cn('flex flex-wrap gap-2', !compact && 'justify-end')}>
        {invoiceOpen(invoice.status) && (
          <>
            <button type="button" onClick={() => void copyPayLink(invoice)} className="jd-inv-act"><Copy className="h-3.5 w-3.5" aria-hidden="true" /> Pay link</button>
            {canMoveInvoice(invoice.status, 'paid') && (
              <button type="button" onClick={() => setMarking(invoice)} className="jd-inv-act"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Mark as paid</button>
            )}
          </>
        )}
        {invoice.status === 'paid' && (
          <button type="button" onClick={() => statusMutation.mutate({ id: invoice.id, status: 'settled' })} className="jd-inv-act is-dark">Mark settled</button>
        )}
        {(invoice.status === 'paid' || invoice.status === 'settled') && (
          <button type="button" onClick={() => setReceipt(invoice)} className="jd-inv-act"><ReceiptText className="h-3.5 w-3.5" aria-hidden="true" /> Receipt</button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h2 className="sr-only">Invoices you sent</h2>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="jd-inv-chips" role="group" aria-label="Show">
          {FILTERS.map((value) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className="jd-inv-chip">
              {FILTER_LABEL[value]}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="jd-inv-search">
            <Search className="h-4 w-4 text-[var(--jd-sub)]" aria-hidden="true" />
            <span className="sr-only">Search invoices</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by payer or note" className="w-full md:w-52" />
          </label>
          <button type="button" onClick={() => usdcSync.mutate()} disabled={usdcSync.isPending} className="dash-btn dash-btn-ghost disabled:opacity-60">
            {usdcSync.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />} Check USDC payments
          </button>
        </div>
      </div>

      {noWallet ? <p role="status" className="jd-inv-note is-wait text-[15px] leading-6">{NO_BUSINESS_WALLET}</p> : null}

      {error ? (
        <LoadProblem message={(error as Error).message} onRetry={() => { if (!isFetching) void refetch(); }} className="py-2" />
      ) : isLoading ? (
        <div className="space-y-2" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-[var(--jd-mint-bg)]" />)}</div>
      ) : filtered.length === 0 ? (
        <div className="py-4 text-[15px] text-[var(--jd-sub)]">
          {invoices.length === 0 ? (
            <>
              <p className="font-bold text-[var(--jd-ink)]">No invoices yet.</p>
              <p className="mt-1">Create one, and your payer gets a pay link to pay you in USDC on Sui.</p>
            </>
          ) : <p>No invoices match.</p>}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="jd-table jd-inv-table">
              <thead>
                <tr><th>Invoice</th><th>Who</th><th className="text-right">Amount</th><th>Status</th><th>Due</th><th><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {filtered.map((invoice) => (
                  <tr key={invoice.id}>
                    <td><span className="jd-inv-num block max-w-[16ch] truncate text-[14px]" title={invoice.id}>{invoice.id}</span></td>
                    <td><strong className="font-extrabold text-[var(--jd-ink)]">{invoice.payerOrgName ?? 'Payer not named'}</strong>{invoice.memo && <span className="mt-0.5 block max-w-[28ch] truncate text-[13px] text-[var(--jd-sub)]">{invoice.memo}</span>}</td>
                    <td className="text-right"><span className="jd-inv-num dash-num">{usdc(invoice.amountUsd)} USDC</span></td>
                    <td>
                      <span className={cn('jd-pill', STATUS_PILL[invoice.status])}>{INVOICE_STATUS_LABEL[invoice.status]}</span>
                      {invoice.usdcTxDigest && <span className="mt-1 block text-[13px] text-[var(--jd-sub)]">Paid in USDC on Sui</span>}
                      {invoice.status === 'reported' && invoice.payerReportedReference && <span className="mt-1 block text-[13px] text-[var(--jd-sub)]">Their reference <span className="font-mono break-all">{invoice.payerReportedReference}</span></span>}
                    </td>
                    <td className="whitespace-nowrap">{dateLabel(invoice.dueDate)}</td>
                    <td>{actions(invoice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-[var(--jd-line)] md:hidden">
            {filtered.map((invoice) => (
              <li key={invoice.id} className="space-y-2 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-extrabold text-[var(--jd-ink)]">{invoice.payerOrgName ?? 'Payer not named'}</p>
                    <p className="text-[13px] text-[var(--jd-sub)]">Due {dateLabel(invoice.dueDate)}</p>
                  </div>
                  <p className="dash-num shrink-0 font-mono font-bold text-[var(--jd-ink)]">{usdc(invoice.amountUsd)} <span className="text-[12px] font-normal text-[var(--jd-sub)]">USDC</span></p>
                </div>
                <span className={cn('jd-pill', STATUS_PILL[invoice.status])}>{INVOICE_STATUS_LABEL[invoice.status]}</span>
                {invoice.status === 'reported' && invoice.payerReportedReference && <p className="text-[13px] text-[var(--jd-sub)]">Their reference <span className="font-mono break-all">{invoice.payerReportedReference}</span></p>}
                {actions(invoice, true)}
              </li>
            ))}
          </ul>
        </>
      )}

      {marking && (
        <MarkPaid
          invoice={marking}
          close={() => setMarking(null)}
          submit={(reference) => statusMutation.mutate({ id: marking.id, status: 'paid', paymentReference: reference }, { onSuccess: () => setMarking(null) })}
          busy={statusMutation.isPending}
        />
      )}
      {receipt && <InvoiceReceipt invoice={receipt} close={() => setReceipt(null)} />}
    </div>
  );
}

function Sheet({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, button')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [close]);
  // On document.body, so no stacking context in the page puts the floating
  // Zeke button over the sheet's own button. It carries the .jd scope with it.
  return createPortal(
    <div className="jd jd-inv-scrim fixed inset-0 z-[60] flex items-end justify-center backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="dash-surface w-full max-w-md rounded-b-none p-5 sm:rounded-b-2xl">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-black text-[var(--jd-ink)]">{title}</h2>
          <button type="button" onClick={close} aria-label="Close" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-transparent text-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function MarkPaid({ invoice, close, submit, busy }: { invoice: InvoiceRecord; close: () => void; submit: (reference: string) => void; busy: boolean }) {
  // Empty on purpose: the reference is the one the business finds on its own
  // bank statement, typed here. The payer's report is shown beside it, never
  // filled in for them.
  const [reference, setReference] = useState('');
  const payer = invoice.payerReportedName ?? invoice.payerOrgName ?? 'The payer';
  return (
    <Sheet title="Mark as paid" close={close}>
      <form onSubmit={(e) => { e.preventDefault(); if (reference.trim().length >= 4) submit(reference.trim()); }} className="mt-3 space-y-3">
        <p className="text-[15px] text-[var(--jd-text)]">Mark it paid once the payment of <span className="dash-num font-mono">{usdc(invoice.amountUsd)}</span> USD has reached your account. Enter the reference your bank shows for it.</p>
        {invoice.payerReportedReference && (
          <div className="jd-inv-note is-wait text-[14px]">
            <div>
              <p className="font-bold text-[var(--jd-ink)]">{payer} says they paid</p>
              <p className="mt-1">Their reference: <span className="font-mono break-all">{invoice.payerReportedReference}</span>{invoice.payerReportedAt ? <>, reported <LocalTime value={invoice.payerReportedAt} format="date" locale="en-GB" options={{ day: 'numeric', month: 'short', year: 'numeric' }} /></> : null}. Find it on your statement before you mark it paid.</p>
            </div>
          </div>
        )}
        <div>
          <label htmlFor="mark-ref" className="jd-inv-label">Reference on your statement<span className="jd-inv-req" aria-hidden="true">*</span></label>
          <input id="mark-ref" value={reference} onChange={(e) => setReference(e.target.value)} minLength={4} maxLength={64} autoComplete="off" aria-describedby="mark-ref-help" className="jd-inv-input font-mono" />
          <p id="mark-ref-help" className="jd-inv-hint">4 to 64 characters, as your bank shows it. It cannot be changed once the invoice is paid.</p>
        </div>
        <button type="submit" disabled={busy || reference.trim().length < 4} className="dash-btn w-full disabled:opacity-50">Mark as paid</button>
      </form>
    </Sheet>
  );
}

function InvoiceReceipt({ invoice, close }: { invoice: InvoiceRecord; close: () => void }) {
  const rows: Array<[string, React.ReactNode]> = [
    ['Receipt for', <span key="i" className="font-mono">{invoice.id}</span>],
    ['From', invoice.payerOrgName ?? 'Payer not named'],
    ['To', invoice.issuerOrg],
    ['Amount', <span key="a" className="dash-num font-mono">{usdc(invoice.amountUsd)} USDC</span>],
    ['Paid', <LocalTime key="p" value={invoice.usdcPaidAt ?? invoice.updatedAt} format="date" locale="en-GB" options={{ day: 'numeric', month: 'short', year: 'numeric' }} />],
    ['Method', invoice.usdcTxDigest ? 'USDC on Sui' : 'Bank transfer, confirmed by you'],
    ...(invoice.receivedReference
      ? [['Your reference', <span key="rr" className="font-mono break-all">{invoice.receivedReference}</span>] as [string, React.ReactNode]]
      : []),
    // The reference the pay link asked the payer to quote (app/pay/[slug]/page.tsx).
    ['Reference asked for', <span key="r" className="font-mono break-all">{invoice.paymentReference ?? `SPL-${invoice.payLinkSlug.toUpperCase()}-${invoice.id.slice(-4).toUpperCase()}`}</span>],
    ['Status', INVOICE_STATUS_LABEL[invoice.status]],
  ];
  return (
    <Sheet title="Receipt" close={close}>
      <dl className="jd-inv-rows mt-3">
        {rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        {invoice.usdcTxDigest && (
          <a href={suiScanTxUrlOn(STABLECOIN_NETWORK, invoice.usdcTxDigest)} target="_blank" rel="noreferrer" className="dash-btn dash-btn-ghost">Verify on Sui <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>
        )}
        <button type="button" onClick={() => window.print()} className="dash-btn dash-btn-ghost">Save as PDF</button>
      </div>
    </Sheet>
  );
}
