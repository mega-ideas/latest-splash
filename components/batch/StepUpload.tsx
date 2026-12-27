'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Download, FileSpreadsheet, Plus, Upload, UsersRound } from 'lucide-react';

import { SHEET_COPY } from '@/lib/agent/sheet-copy';
import { BATCH_MAX_PAYMENTS, type SheetRow } from '@/lib/batch/sheet';
import { errorText, pastedSheet, readSheetFile, sampleSheetCsv, sendSheet, SheetFileError, type SheetPayload } from '@/lib/batch/file';
import { QuietButton } from '../transfer/ui';

/**
 * Step 1 of a batch (v2 brief 5.6): get the rows in. A file, rows pasted from a
 * spreadsheet, or one blank row to type into. The server reads a file or pasted
 * rows by fixed rules (lib/batch/ingest.ts; the same reader Zeke uses), then the
 * rows go to the review step, where Splash matches each one to a recipient the
 * business saved. A sheet names people; it never adds one, and nothing in a cell
 * is read as an instruction.
 */
type ReadBody = {
  rows?: SheetRow[];
  notes?: Array<{ text: string }>;
  mappedBy?: 'headers' | 'positions' | 'assistant';
  columns?: { recipient: string[]; amount: string; reference: string | null; currency: string | null };
  ignoredColumns?: string[];
};

/** What the reader did, in the order a person needs it: columns a model chose first, then columns left out, then cells it cleaned. */
function readNotes(body: ReadBody): string[] {
  const out: string[] = [];
  if (body.mappedBy === 'assistant' && body.columns) {
    const c = body.columns;
    const used = [`Recipient: ${c.recipient.join(' and ')}.`, `Amount: ${c.amount}.`, c.reference ? `Reference: ${c.reference}.` : '', c.currency ? `Currency: ${c.currency}.` : ''].filter(Boolean).join(' ');
    out.push(`${SHEET_COPY.mapped_by_assistant} ${used}`);
  }
  if (body.ignoredColumns && body.ignoredColumns.length > 0) out.push(`${SHEET_COPY.ignored_columns} ${body.ignoredColumns.join(', ')}.`);
  return [...out, ...(body.notes ?? []).map((n) => n.text)];
}

export default function StepUpload({ onRows }: { onRows: (rows: SheetRow[], notes: string[]) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function send(payload: SheetPayload) {
    setError(null);
    setBusy(true);
    try {
      const answer = await sendSheet<ReadBody>(payload, { review: false });
      if (answer.ok && Array.isArray(answer.body?.rows) && answer.body.rows.length > 0) {
        onRows(answer.body.rows, readNotes(answer.body));
      } else {
        setError(errorText(answer, 'That sheet could not be read just now. Nothing was sent.'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File) {
    try {
      await send(await readSheetFile(file));
    } catch (e) {
      setError(e instanceof SheetFileError ? e.message : 'That file could not be read. Upload a .csv or .xlsx file with the columns recipient, amount and reference.');
    } finally {
      if (input.current) input.current.value = '';
    }
  }

  async function readPasted() {
    const text = pasted.trim();
    if (!text) {
      setError('Paste the rows first, with a header line: recipient, amount, reference.');
      return;
    }
    await send(pastedSheet(text));
  }

  function downloadSample() {
    const blob = new Blob([sampleSheetCsv()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'splash-batch-sheet.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="jb-h2">Which payments go in this batch?</h2>
        <p className="mt-1.5 text-[16px] leading-6 text-[var(--jd-sub)]">Up to {BATCH_MAX_PAYMENTS} payments, all in USDC. Each row names a recipient you have saved, the amount, and a reference for your records.</p>
      </div>

      <label className="jb-drop relative flex min-h-[160px] cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl p-6 text-center transition-colors">
        <span className="jb-drop-icon" aria-hidden="true"><Upload className="h-6 w-6" /></span>
        <span className="mt-1 text-[17px] font-extrabold text-[var(--jd-ink)]">{busy ? 'Reading the file…' : 'Choose a CSV or Excel file'}</span>
        <span className="text-[15px] text-[var(--jd-sub)]">Columns: recipient, amount, reference</span>
        <input ref={input} type="file" accept=".csv,.xlsx" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} aria-label="Choose a CSV or Excel file" />
      </label>

      <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
        <label htmlFor="batch-paste" className="text-[15px] font-bold text-[var(--jd-ink)]">Or paste rows from a spreadsheet</label>
        <textarea
          id="batch-paste"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          rows={3}
          spellCheck={false}
          placeholder={'recipient,amount,reference\nName of a saved recipient,1500.00,INV-1001'}
          className="mt-2 w-full rounded-xl border-[1.5px] border-[var(--jd-sub)] bg-white p-3 font-mono text-[14px] leading-5 text-[var(--jd-ink)] outline-none placeholder:text-[var(--jd-sub)] focus:border-[var(--jd-ink)] focus:ring-2 focus:ring-[var(--jd-teal)]/25"
        />
        <div className="mt-3 flex flex-wrap gap-3">
          <QuietButton type="button" onClick={() => void readPasted()} disabled={busy}><FileSpreadsheet className="h-4 w-4" aria-hidden="true" />Use these rows</QuietButton>
          <QuietButton type="button" onClick={() => onRows([{ line: 1, recipient: '', amount: '', reference: '' }], [])}><Plus className="h-4 w-4" aria-hidden="true" />Start with one blank row</QuietButton>
          <QuietButton type="button" onClick={downloadSample}><Download className="h-4 w-4" aria-hidden="true" />Download a sample sheet</QuietButton>
        </div>
      </div>

      {error ? <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">{error}</p> : null}

      <details className="jb-fold rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-[var(--jd-mint-bg)]">
        <summary className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl px-4 py-2 text-[15px] font-extrabold text-[var(--jd-ink)]">
          <UsersRound className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">Who can be in a batch</span>
          <ChevronDown className="jb-fold-chev h-5 w-5 shrink-0" aria-hidden="true" />
        </summary>
        <ul className="list-disc space-y-1.5 px-4 pb-4 pl-9 text-[15px] leading-6 text-[var(--jd-text)]">
          <li>A recipient you saved and Splashz has screened: a wallet your supplier holds, or a business on Splashz by its registered name. These go in one transaction.</li>
          <li>An exchange account, or a bank account once bank payouts open (Q1 2027): each is paid on its own when the batch starts, with the same checks as in <Link href="/dashboard/transfer" className="font-bold text-[var(--jd-ink)] underline underline-offset-2">Payments</Link>.</li>
          <li>USDC on another chain is shown in the review but cannot be paid yet, in a batch or one at a time.</li>
          <li>Someone new? Save them first in <Link href="/dashboard/recipients" className="font-bold text-[var(--jd-ink)] underline underline-offset-2">Recipients</Link>.</li>
        </ul>
      </details>
    </div>
  );
}
