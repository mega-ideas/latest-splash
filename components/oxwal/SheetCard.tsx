'use client';

import Link from 'next/link';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, XCircle } from 'lucide-react';

import { SHEET_COPY, preparedLine } from '@/lib/agent/sheet-copy';
import { formatUsdc } from '@/lib/fees/copy';
import type { OxwalSheetState } from '@/lib/oxwal/use-oxwal-thread';
import type { SheetCardRow, SheetFlag } from '@/lib/server/zeke-batch-sheet';
import { cn } from '@/lib/utils';

/**
 * A payout sheet in the Zeke thread (v2 Phase 3).
 *
 * The rows the server read, as a plain table to check: recipient, amount,
 * currency, reference, and for each row whether it is clear, needs a look, or
 * cannot be paid, with the reason in words. Then one button, Prepare batch,
 * which makes the batch in the wallet batch flow, the same one Batch payouts
 * uses. Nothing here sends or approves anything, and nothing says it did.
 *
 * Text from the file is shown as React text, escaped, and only after the server
 * removed links, formulas and commands from it. On a narrow screen (and in the
 * floating Zeke) each row is a small block instead of a table row.
 */

const usdc = (minor: string) => formatUsdc(BigInt(minor));
const mask = (text: string) => (/^0x[0-9a-f]{40,}$/i.test(text) ? `${text.slice(0, 6)}…${text.slice(-4)}` : text);

const STATE = {
  ready: { label: SHEET_COPY.stateReady, Icon: CheckCircle2, text: 'text-[var(--ok-ink)]', row: '' },
  confirm: { label: SHEET_COPY.stateConfirm, Icon: AlertTriangle, text: 'text-[var(--warn-ink)]', row: 'bg-[var(--warn-bg)]' },
  blocked: { label: SHEET_COPY.stateBlocked, Icon: XCircle, text: 'text-[var(--error)]', row: 'bg-[var(--error-bg)]' },
} as const;

const FLAG_TONE: Record<SheetFlag['severity'], string> = {
  blocked: 'text-[var(--error)]',
  confirm: 'text-[var(--ink)]',
  owners: 'text-[var(--ink)]',
  note: 'text-[var(--ink-muted)]',
};

function StateLabel({ state }: { state: SheetCardRow['state'] }) {
  const { label, Icon, text } = STATE[state];
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-bold', text)}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {label}
    </span>
  );
}

function Flags({ flags }: { flags: SheetFlag[] }) {
  if (flags.length === 0) return null;
  return (
    <ul className="mt-1 space-y-0.5">
      {flags.map((flag, i) => (
        <li key={`${flag.code}-${i}`} className={cn('text-[13px] leading-5', FLAG_TONE[flag.severity])}>
          {flag.text}
          {flag.detail ? <span className="block text-[var(--ink-muted)]">{flag.detail}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** The amount as it will be signed (1,200.00); the text as typed is the tooltip when it differs. */
function Amount({ row }: { row: SheetCardRow }) {
  if (!row.amountDisplay) return <>{row.amount || '–'}</>;
  const typed = row.amount.trim();
  return <span title={typed !== row.amountDisplay ? `Typed as ${typed}` : undefined}>{row.amountDisplay}</span>;
}

function Payee({ row }: { row: SheetCardRow }) {
  if (!row.payee) return null;
  const kind = row.payee.kind === 'splash_business' ? 'Business on Splashz' : 'Saved recipient';
  const same = row.payee.name.trim().toLowerCase() === row.recipient.trim().toLowerCase();
  return (
    <span className="block text-[13px] leading-5 text-[var(--ink-muted)]">
      {same ? kind : `${kind}: ${row.payee.name}`} <span className="inline-block whitespace-nowrap font-mono">{row.payee.masked}</span>
    </span>
  );
}

export default function SheetCard({
  id,
  sheet,
  compact = false,
  onPrepare,
  onConfirm,
  onDismiss,
}: {
  id: string;
  sheet: OxwalSheetState;
  compact?: boolean;
  onPrepare: (id: string) => void;
  onConfirm: (id: string, confirmed: boolean) => void;
  onDismiss: (id: string) => void;
}) {
  const indent = compact ? 'pl-7' : 'sm:pl-8';
  // The card is a table with reasons; it is kept out of the thread's live region and SheetStatus announces one line instead.

  if (sheet.phase === 'reading') {
    return (
      <div className={indent} aria-live="off">
        <p role="status" className="zc-sheet-reading">
          <span className="zk-spin motion-reduce:animate-none" aria-hidden="true" />
          {SHEET_COPY.reading}
        </p>
      </div>
    );
  }

  if (sheet.phase === 'failed') {
    return (
      <div className={indent} aria-live="off">
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--warn)] bg-[var(--warn-bg)] px-3 py-2.5 text-[13px] font-semibold leading-5 text-[var(--warn-ink)]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{sheet.text}</span>
          <button type="button" onClick={() => onDismiss(id)} className="zc-btn focus-ring">
            {SHEET_COPY.dismiss}
          </button>
        </div>
      </div>
    );
  }

  const { card } = sheet;
  const prepared = sheet.phase === 'prepared';
  const review = sheet.phase === 'review' ? sheet : null;
  const role = card.goesTo === 'owners_sign' ? 'OWNER' : 'MAKER';
  const canPrepare = !!review && card.ready && (!card.needsConfirmation || review.confirmed) && !review.preparing;
  // The totals are of the rows that can be paid; when some cannot, say so rather than let the count and the sum disagree.
  const payable = card.rows.length - card.blockedCount;
  const summary = [
    `${card.rows.length} ${card.rows.length === 1 ? 'row' : 'rows'}`,
    card.blockedCount > 0 ? `${usdc(card.totalMinor)} USDC in the ${payable} that can be paid` : `${usdc(card.totalMinor)} USDC`,
    BigInt(card.feeMinor) > 0n ? `Splashz fee ${usdc(card.feeMinor)} USDC` : null,
  ].filter(Boolean);

  return (
    <div className={indent} aria-live="off">
      <section aria-label={SHEET_COPY.title} className="zc-sheet">
        <header className="zc-sheet-head">
          <span className="zc-sheet-icon">
            <FileSpreadsheet className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div className="min-w-[11rem] flex-1">
            <h3 className="zc-sheet-name">{card.fileName ?? (card.source === 'file' ? SHEET_COPY.uploadedSheet : SHEET_COPY.pastedRows)}</h3>
            <p className="text-[13px] leading-5 text-[var(--ink-muted)] tabular-nums">{summary.join(' · ')}</p>
          </div>
          <p className={cn('rounded-md px-2 py-1 text-[13px] font-bold', card.blockedCount > 0 ? 'bg-[var(--error-bg)] text-[var(--error)]' : card.confirmCount > 0 || card.mappedBy === 'assistant' ? 'bg-[var(--warn-bg)] text-[var(--warn-ink)]' : 'bg-[var(--ok-bg)] text-[var(--ok-ink)]')}>
            {card.blockedCount > 0
              ? `${card.blockedCount} cannot be paid`
              : card.confirmCount > 0
                ? `${card.confirmCount} to check`
                : card.mappedBy === 'assistant'
                  ? 'Check the columns'
                  : `${card.readyCount} of ${card.rows.length} clear`}
          </p>
        </header>

        <p className="zc-sheet-limit">{card.limit}</p>

        <div className={cn(compact ? 'hidden' : 'hidden md:block')}>
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <caption className="sr-only">Rows read from the sheet</caption>
            <colgroup>
              <col className="w-9" />
              <col />
              <col className="w-28" />
              <col className="w-20" />
              <col className="w-36" />
              <col className="w-36" />
            </colgroup>
            <thead>
              <tr className="zc-sheet-th">
                <th scope="col" className="px-3.5 py-2 font-bold">#</th>
                <th scope="col" className="py-2 pr-3 font-bold">Recipient</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">Amount</th>
                <th scope="col" className="py-2 pr-3 font-bold">Currency</th>
                <th scope="col" className="py-2 pr-3 font-bold">Reference</th>
                <th scope="col" className="py-2 pr-3.5 font-bold">Status</th>
              </tr>
            </thead>
            {card.rows.map((row) => (
              <tbody key={row.line} className={cn('zc-sheet-tbody', STATE[row.state].row)}>
                <tr className="align-top">
                  <td className="px-3.5 pt-2.5 text-[13px] tabular-nums text-[var(--ink-muted)]">{row.line}</td>
                  <td className="break-words py-2.5 pr-3 font-semibold text-[var(--jd-ink)]">
                    {row.recipient ? <span title={row.recipient}>{mask(row.recipient)}</span> : <span className="font-medium text-[var(--ink-muted)]">No recipient</span>}
                    <Payee row={row} />
                  </td>
                  <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-[var(--jd-ink)]"><Amount row={row} /></td>
                  <td className="py-2.5 pr-3 text-[13px] font-semibold text-[var(--jd-ink)]">{row.currency}</td>
                  <td className="break-words py-2.5 pr-3 text-[13px] text-[var(--jd-text)]">{row.reference || <span className="text-[var(--ink-muted)]">None</span>}</td>
                  <td className="py-2.5 pr-3.5"><StateLabel state={row.state} /></td>
                </tr>
                {row.flags.length > 0 ? (
                  <tr>
                    <td />
                    <td colSpan={5} className="pb-2.5 pr-3.5"><Flags flags={row.flags} /></td>
                  </tr>
                ) : null}
              </tbody>
            ))}
          </table>
        </div>

        <ul className={cn('zc-sheet-list', compact ? 'block' : 'md:hidden')} aria-label="Rows read from the sheet">
          {card.rows.map((row) => (
            <li key={row.line} className={cn('px-3.5 py-3', STATE[row.state].row)}>
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 break-words text-sm font-semibold text-[var(--jd-ink)]">
                  <span className="mr-1.5 text-[13px] font-medium tabular-nums text-[var(--ink-muted)]">{row.line}.</span>
                  {row.recipient ? <span title={row.recipient}>{mask(row.recipient)}</span> : <span className="font-medium text-[var(--ink-muted)]">No recipient</span>}
                </p>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-[var(--jd-ink)]">
                  <Amount row={row} /> <span className="text-[13px]">{row.currency}</span>
                </p>
              </div>
              <Payee row={row} />
              <p className="mt-0.5 break-words text-[13px] text-[var(--jd-text)]">{row.reference || <span className="text-[var(--ink-muted)]">No reference</span>}</p>
              <div className="mt-1"><StateLabel state={row.state} /></div>
              <Flags flags={row.flags} />
            </li>
          ))}
        </ul>

        {card.notes.length > 0 || card.ignoredColumns.length > 0 ? (
          <ul className="zc-sheet-notes">
            {card.notes.map((note) => (
              <li key={note.code} className={cn('text-[13px] leading-5', FLAG_TONE[note.severity], note.severity === 'confirm' && 'font-semibold')}>
                {note.text}
                {note.detail ? <span className="text-[var(--ink-muted)]"> {note.detail}</span> : null}
              </li>
            ))}
            {card.ignoredColumns.length > 0 ? (
              <li className="text-[13px] leading-5 text-[var(--ink-muted)]">
                {SHEET_COPY.ignored_columns} {card.ignoredColumns.join(', ')}.
              </li>
            ) : null}
          </ul>
        ) : null}

        {prepared ? (
          <div role="status" className="zc-sheet-done">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ok-ink)]" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-[13px] font-semibold leading-5 text-[var(--jd-ink)]">{preparedLine({ role, rowCount: card.rows.length })}</p>
            <Link href="/dashboard/batch" className="zc-btn is-dark focus-ring">
              {SHEET_COPY.openBatchPayouts}
            </Link>
          </div>
        ) : review ? (
          <div className="zc-sheet-actions">
            <p className="text-[13px] leading-5 text-[var(--jd-text)]">
              {card.blockedCount > 0 || !card.ready ? SHEET_COPY.blockedHelp : card.goesTo === 'owners_sign' ? SHEET_COPY.readyHelp : SHEET_COPY.readyHelpStaff}
            </p>
            {card.needsConfirmation && card.ready ? (
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-[13px] font-medium leading-5 text-[var(--jd-ink)]">
                <input
                  type="checkbox"
                  checked={review.confirmed}
                  onChange={(event) => onConfirm(id, event.target.checked)}
                  className="zc-check-box"
                />
                {card.mappedBy === 'assistant' ? SHEET_COPY.confirmColumnsLabel : SHEET_COPY.confirmLabel}
              </label>
            ) : null}
            {review.error ? (
              <p role="alert" className="text-[13px] font-semibold leading-5 text-[var(--error)]">{review.error}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!canPrepare}
                onClick={() => onPrepare(id)}
                className="zc-btn is-dark focus-ring"
              >
                {review.preparing ? SHEET_COPY.preparing : SHEET_COPY.prepareButton}
              </button>
              <button
                type="button"
                onClick={() => onDismiss(id)}
                className="zc-btn focus-ring"
              >
                {SHEET_COPY.dismiss}
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
