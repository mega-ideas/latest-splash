'use client';

import type { Ref } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  FileText,
  ImageIcon,
  Mic,
  Paperclip,
  Pencil,
  Search,
  Send,
  Upload,
} from 'lucide-react';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { looksLikeSheet } from '@/lib/batch/sheet';
import { pastedSheet, readSheetFile, SheetFileError, type SheetPayload } from '@/lib/batch/file';
import { networkChip } from '@/lib/network-label';
import { cn } from '@/lib/utils';
import '@/styles/jade-zeke-phone.css';

export type OxWalComposerChip = {
  label: string;
  prompt?: string;
  icon?: 'file' | 'image' | 'search' | 'write';
};

type OxWalComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onChipSubmit?: (prompt: string) => void;
  /**
   * Called with a payout sheet: a file the person attached, or rows they pasted.
   * The server reads it and the thread shows it as a table to check (Zeke
   * prepares; the owners approve). A sheet is never put into the message.
   */
  onSheet?: (sheet: SheetPayload) => void | boolean | Promise<boolean | void>;
  chips?: OxWalComposerChip[];
  disabled?: boolean;
  title?: string;
  placeholder?: string;
  /** Mono desk context tag, the configured network (lib/network-label.ts). */
  deskTag?: string;
  compact?: boolean;
  className?: string;
  inputRef?: Ref<HTMLInputElement>;
  /**
   * `bar` is the payment-desk command bar (the invoice loop). `desk` is the
   * Zeke page's larger composer (board "Zeke page · start"): a three-line
   * field, the attach button, what Zeke can see, and "Ask Zeke". `reply` is
   * one line and a send arrow, for a conversation already under way and for
   * the floating Zeke. `dock` is the Zeke page's Jade composer (design
   * Dashboard-Zeke): the attach button, one growing line and a gold send
   * button, docked under the desk or the thread.
   */
  variant?: 'bar' | 'desk' | 'reply' | 'dock';
  /** `desk` only: the parts of the workspace Zeke reads, shown as plain chips. */
  canSee?: string[];
  /** The assistant's current name. An owner can rename it (lib/agent/assistant-name.ts). */
  assistantName?: string;
};

const chipIcons = {
  file: FileText,
  image: ImageIcon,
  search: Search,
  write: Pencil,
} as const;

export default function OxWalComposer({
  value,
  onChange,
  onSubmit,
  onChipSubmit,
  onSheet,
  chips = [],
  disabled = false,
  title,
  assistantName = 'Zeke',
  placeholder,
  deskTag = networkChip().label,
  compact = false,
  className,
  inputRef,
  variant = 'bar',
  canSee = [],
}: OxWalComposerProps) {
  const fieldId = useId();
  // Only CSV and Excel payout sheets can be attached (accept below), and
  // nothing here takes a dropped file, so no default copy promises either.
  // Paying many at once is closed in a USDC-only launch, so no sheet is asked for or read there.
  const sheets = useLaunchScope() !== 'stablecoin';
  const fieldPlaceholder = placeholder ?? (sheets ? `Ask ${assistantName}, or attach a payout sheet` : `Ask ${assistantName} anything`);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const hasValue = value.trim().length > 0;
  // The box as it is now, for a read that finishes later; and whether a pasted sheet is being read.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  const [readingSheet, setReadingSheet] = useState(false);

  async function handleFile(file: File) {
    setParsing(true);
    setParseError(null);
    try {
      const payload = await readSheetFile(file);
      if (onSheet) onSheet(payload);
    } catch (error) {
      setParseError(error instanceof SheetFileError ? error.message : 'Could not read that file.');
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function submit() {
    // Rows pasted from a spreadsheet are a sheet, not a question: they go to the sheet reader, never to the model.
    if (sheets && onSheet && looksLikeSheet(value)) {
      if (readingSheet) return;
      // The text stays in the box until the sheet has been read: if it was a question after all, or the read failed, nothing the person typed is lost.
      const pasted = value;
      setReadingSheet(true);
      void Promise.resolve(onSheet(pastedSheet(pasted)))
        .then((read) => {
          if (read !== false && valueRef.current === pasted) onChange('');
        })
        .catch(() => undefined)
        .finally(() => setReadingSheet(false));
      return;
    }
    onSubmit();
  }

  const primaryLabel = 'Prepare';

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".csv,.xlsx"
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void handleFile(file);
      }}
    />
  );

  /* Reading the file, or why it could not be read. */
  const attachment = (parsing || parseError) && (
    <div className={variant === 'bar' ? 'px-3 pt-2.5' : 'px-3 pt-3'}>
      {parsing && (
        <div role="status" className="inline-flex items-center gap-2 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3 py-1.5 text-[13px] font-medium text-[var(--slate)]">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-[var(--teal)] border-t-transparent motion-reduce:animate-none" aria-hidden="true" />
          Reading file…
        </div>
      )}
      {parseError && !parsing && (
        <div role="alert" className="rounded-[var(--r-md)] border border-[var(--error)]/40 bg-[var(--error-bg)] px-3 py-1.5 text-[13px] font-medium text-[var(--error)]">
          {parseError}
        </div>
      )}
    </div>
  );

  /* The desk composer's attach button, in the Jade phone style. */
  const deskAttach = (
    <button
      type="button"
      aria-label="Attach a payout sheet (CSV or Excel)"
      title="Attach a payout sheet (CSV or Excel)"
      disabled={disabled}
      onClick={() => fileInputRef.current?.click()}
      className="zkp-icon-btn is-boxed focus-ring"
    >
      <Paperclip className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  );

  if (variant === 'desk') {
    return (
      <div className={cn('w-full', className)}>
        {fileInput}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className={cn('zkp-composer', disabled && 'is-busy')}
        >
          <label htmlFor={fieldId} className="sr-only">
            Ask {assistantName}
          </label>
          {attachment}
          <textarea
            id={fieldId}
            rows={3}
            value={value}
            maxLength={4000}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              // Enter asks; Shift+Enter is a new line, as in any chat.
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!disabled && (hasValue)) submit();
              }
            }}
            disabled={disabled}
            placeholder={fieldPlaceholder}
            className="zkp-composer-field"
          />
          <div className="zkp-composer-foot">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {sheets && deskAttach}
              {canSee.length > 0 && (
                <>
                  <span id={`${fieldId}-sees`} className="zkp-sees">
                    {assistantName} can see
                  </span>
                  <ul aria-labelledby={`${fieldId}-sees`} className="zkp-sees-list">
                    {canSee.map((item) => (
                      <li key={item}>
                        {item}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <button
              type="submit"
              disabled={disabled || (!hasValue)}
              className="zkp-ask focus-ring"
            >
              {`Ask ${assistantName}`}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (variant === 'dock') {
    return (
      <div className={cn('w-full', className)}>
        {fileInput}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className={cn('zk-composer', disabled && 'is-busy')}
        >
          {attachment}
          <div className="zk-composer-row">
            {sheets && (
              <button
                type="button"
                aria-label="Attach a payout sheet (CSV or Excel)"
                title="Attach a payout sheet (CSV or Excel)"
                disabled={disabled}
                onClick={() => fileInputRef.current?.click()}
                className="zk-composer-attach focus-ring"
              >
                <Upload className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
            <label htmlFor={fieldId} className="sr-only">
              Ask {assistantName}
            </label>
            <textarea
              id={fieldId}
              rows={1}
              value={value}
              maxLength={4000}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={(event) => {
                // Enter asks; Shift+Enter is a new line, as in any chat.
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!disabled && hasValue) submit();
                }
              }}
              disabled={disabled}
              placeholder={fieldPlaceholder}
              className="zk-composer-field"
            />
            <button
              type="submit"
              aria-label={`Send to ${assistantName}`}
              disabled={disabled || !hasValue}
              className="zk-composer-send focus-ring"
            >
              <Send className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (variant === 'reply') {
    return (
      <div className={cn('w-full', className)}>
        {fileInput}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className={cn('zkp-composer is-reply', disabled && 'is-busy')}
        >
          {attachment}
          <div className="zkp-reply-row">
            <label htmlFor={fieldId} className="sr-only">
              {fieldPlaceholder}
            </label>
            <input
              id={fieldId}
              ref={inputRef}
              value={value}
              maxLength={4000}
              onChange={(event) => onChange(event.target.value)}
              disabled={disabled}
              placeholder={fieldPlaceholder}
              className="zkp-reply-field"
            />
            {sheets && (
              <button
                type="button"
                aria-label="Attach a payout sheet (CSV or Excel)"
                title="Attach a payout sheet (CSV or Excel)"
                disabled={disabled}
                onClick={() => fileInputRef.current?.click()}
                className="zkp-icon-btn focus-ring"
              >
                <Paperclip className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
            <button
              type="submit"
              aria-label={`Send to ${assistantName}`}
              disabled={disabled || (!hasValue)}
              className="zkp-send focus-ring"
            >
              <ArrowRight className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className={cn('mx-auto w-full max-w-3xl', compact && 'max-w-none', className)}>
      {title && (
        <h2 className={cn('font-medium tracking-tight text-[var(--ink)]', compact ? 'text-base' : 'text-2xl')}>
          {title}
        </h2>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.xlsx"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
        }}
      />

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className={cn(
          'mt-6 rounded-[var(--r-lg)] border border-[var(--line-strong)] bg-[var(--surface)] shadow-[var(--shadow-2)]',
          compact && 'mt-3 shadow-[var(--shadow-1)]',
          disabled && 'opacity-75',
        )}
      >
        {/* Desk header: mono context tag — reads like a payment terminal. */}
        <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-1.5">
          <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--slate)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--teal)]" aria-hidden="true" />
            {deskTag}
          </span>
          <span className="font-mono text-[12px] font-medium uppercase tracking-[0.1em] text-[#326273]/90">
            {assistantName} prepares · you approve
          </span>
        </div>

        {attachment}

        {/* Input row. */}
        <div className={cn('flex items-center gap-2 px-2.5 py-2', compact && 'py-1.5')}>
          {sheets && (
            <button
              type="button"
              aria-label="Attach a payout sheet (CSV or Excel)"
              title="Attach a payout sheet (CSV or Excel)"
              disabled={disabled}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'grid shrink-0 place-items-center rounded-[var(--r-md)] border border-[var(--line-strong)] text-[var(--slate)] transition hover:border-[var(--teal)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-45',
                compact ? 'h-8 w-8' : 'h-9 w-9',
              )}
            >
              <Paperclip className={compact ? 'h-4 w-4' : 'h-[18px] w-[18px]'} />
            </button>
          )}

          <input
            ref={inputRef}
            value={value}
            maxLength={4000}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            placeholder={fieldPlaceholder}
            className={cn(
              'min-w-0 flex-1 bg-transparent text-left font-medium text-[var(--ink)] outline-none placeholder:text-[#326273]/90 disabled:cursor-not-allowed',
              compact ? 'text-[13px]' : 'text-sm',
            )}
          />

          <button
            type="button"
            aria-label="Voice input"
            disabled={disabled}
            className={cn(
              'grid shrink-0 place-items-center rounded-[var(--r-md)] text-[var(--slate)] transition hover:bg-[var(--surface-2)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-45',
              compact ? 'h-8 w-8' : 'h-9 w-9',
            )}
          >
            <Mic className={compact ? 'h-4 w-4' : 'h-[18px] w-[18px]'} />
          </button>

          <button
            type="submit"
            aria-label={`Prepare request for ${assistantName}`}
            disabled={disabled || (!hasValue)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-[var(--r-md)] bg-[var(--ink)] px-3.5 font-medium text-[var(--surface)] ring-1 ring-[var(--teal)]/40 shadow-[0_4px_0_var(--slate)] transition hover:bg-[var(--slate)] active:translate-y-0.5 active:shadow-[0_2px_0_var(--slate)] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none',
              compact ? 'h-9 text-[13px]' : 'h-10 text-sm',
            )}
          >
            <span>{primaryLabel}</span>
            <ArrowUpRight className={compact ? 'h-4 w-4' : 'h-[18px] w-[18px]'} />
          </button>
        </div>
      </form>

      {chips.length > 0 && (
        <div className={cn('mt-4 flex flex-wrap gap-2.5', compact && 'mt-3 gap-2')}>
          {chips.map((chip) => {
            const Icon = chipIcons[chip.icon ?? 'file'];
            const prompt = chip.prompt ?? chip.label;
            return (
              <button
                key={chip.label}
                type="button"
                disabled={disabled}
                onClick={() => {
                  if (onChipSubmit) onChipSubmit(prompt);
                  else onChange(prompt);
                }}
                className={cn(
                  'inline-flex items-center gap-2 rounded-[var(--r-pill)] border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2 font-medium text-[var(--slate)] shadow-[var(--shadow-1)] transition hover:border-[var(--teal)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-45',
                  compact ? 'px-3 py-1.5 text-[13px]' : 'text-sm',
                )}
              >
                <Icon className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                {chip.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
