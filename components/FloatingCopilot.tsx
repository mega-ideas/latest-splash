'use client';

import '@/styles/jade-floating-zeke.css';
import '@/styles/jade-zeke-cards.css';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowRight, ChevronDown, Maximize2, Minus, Sparkles, X } from 'lucide-react';

import { cn } from '../lib/utils';
import { zekeGreeting } from '../lib/agent/zeke-desk';
import {
  readPendingProposals,
  subscribePendingProposals,
  type OxwalPendingSnapshot,
} from '../lib/oxwal-notify';
import { stashThreadHandoff } from '../lib/oxwal/thread-handoff';
import { useOxwalThread } from '../lib/oxwal/use-oxwal-thread';
import { useZekeDesk } from '../lib/oxwal/use-zeke-desk';
import { ASK_ZEKE_EVENT } from '../lib/oxwal/ask';
import { useLaunchScope } from './dashboard/CustodyPhaseContext';
import { useGuide } from './guide/Guide';
import SafetyReminder from './security/SafetyReminder';
import OxWalComposer from './oxwal/OxWalComposer';
import SheetStatus from './oxwal/SheetStatus';
import ThreadRow, { StreamingRow, ThinkingRow } from './oxwal/ThreadView';
import ZekeGreeting, { type ZekeGreetingChip } from './oxwal/ZekeGreeting';

/**
 * Zeke, reachable from anywhere in the dashboard (board "Floating Zeke").
 *
 * ─── One assistant, not a smaller different one ─────────────────────────────
 *
 * This panel used to run its own conversation: `/api/copilot/chat` with no
 * tools, falling back to a keyword matcher that answered "PHP rate today?" with
 * a hard-coded figure. So the same question got a real answer at the desk and
 * an invented one here, with nothing to tell them apart. It now runs the same
 * agent as every other surface.
 *
 * ─── How it opens ───────────────────────────────────────────────────────────
 *
 * With a greeting that says what is waiting, from the workspace's own desk
 * snapshot (GET /api/oxwal/desk), and asks what to look at. Its suggestions
 * are inside that first message (v2 brief 5.3), not a fixed row of buttons.
 * The limit is said in the conversation, in the greeting itself (ZEKE_LIMIT
 * in lib/agent/zeke-desk.ts), so it is the first thing anyone reads before
 * asking the panel to pay someone. Until something is asked, three starters
 * under it offer what the Zeke page's desk offers (STARTERS in
 * app/dashboard/zeke/page.tsx), each a question Zeke already answers.
 *
 * The count on the trigger and on the Approvals chip is what this person can
 * approve (snapshot.forViewer), not the workspace's: under maker-checker a
 * payment they asked for waits for someone else, and a badge that nags them
 * about it points at something they cannot do.
 *
 * It is not drawn on the Zeke page, which is the same assistant at full size:
 * two Zekes on one screen, one sitting on the other's composer, is one too
 * many. Its expand button takes the conversation along: the thread is handed
 * to the Zeke page (lib/oxwal/thread-handoff.ts), which continues it, and
 * this panel starts clean, so the conversation lives in one place.
 *
 * It is a non-modal panel: the page behind it stays usable, so there is no
 * focus trap. Opening it puts focus in the message field; Escape closes it
 * and gives focus back to its trigger, but only when focus is inside the
 * panel. Another dialog open on the page (the queue's reject confirmation,
 * the phone nav drawer) keeps its own Escape. Minimise folds it to its header
 * and keeps the conversation; close hides it, and the conversation is still
 * there when it opens again.
 *
 * ─── What it deliberately will not do ───────────────────────────────────────
 *
 * It will not approve a payment. 400px floating over another screen is not
 * enough room to read what you are signing, and an approval taken without
 * reading is the failure maker-checker exists to prevent. Prepared work shows
 * as a line and a link to the queue.
 *
 * The panel is also draggable by its header, because it otherwise covers the
 * bottom-right of whatever the operator is trying to read while asking about
 * it. Styles: styles/jade-floating-zeke.css.
 */

/**
 * The greeting's suggestions. Approvals and Receipts open the pages that
 * already hold the answer; Balances and Treasury ask Zeke, which reads them.
 */
const GREETING_CHIPS: ZekeGreetingChip[] = [
  { label: 'Approvals', href: '/queue' },
  { label: 'Balances', prompt: 'What are my balances right now?' },
  { label: 'Receipts', href: '/dashboard/history' },
  { label: 'Treasury', prompt: 'What is my treasury position?' },
];

/** Three of the Zeke page's starters, word for word what that desk sends. */
const STARTERS = [
  { label: 'Prepare a payment', prompt: 'I want to prepare a payment. What do you need from me?' },
  { label: 'Build a batch from a payout sheet', prompt: 'I want to prepare a batch of payouts. What do you need from me?' },
  { label: 'Review my latest invoice', prompt: 'Review my latest invoice' },
];

export default function FloatingCopilot() {
  const usdcOnly = useLaunchScope() === 'stablecoin';
  const guide = useGuide();
  const pathname = usePathname();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [minimised, setMinimised] = useState(false);
  const [input, setInput] = useState('');
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [pending, setPending] = useState<OxwalPendingSnapshot>({
    count: 0,
    label: null,
    updatedAt: 0,
  });

  const {
    thread,
    streamingText,
    isSending,
    chatApprovals,
    clockMs,
    assistantName,
    threadRef,
    submitPrompt,
    attachSheet,
    confirmSheet,
    prepareSheet,
    dismissSheet,
    approveInChat,
    resetThread,
  } = useOxwalThread({
    // Shorter than the desk: this panel is for quick questions, and a long
    // replayed history on every turn costs latency the desk can absorb and a
    // floating widget cannot.
    historyTurns: 6,
    // See the note above: no signing from a floating panel.
    allowInlineApproval: false,
  });

  const { snapshot, refresh } = useZekeDesk();

  // What waits for this person: what they could approve when that was read.
  // Before it is read, what this tab has seen Zeke prepare stands in; once
  // it is, a new proposal re-reads it (below) rather than being added on.
  const forViewer = snapshot?.known ? (snapshot?.forViewer ?? null) : null;
  const waiting = forViewer ? forViewer.waiting : pending.count;
  const awayFromDesk = pathname !== '/queue';
  const hasReminder = waiting > 0 && awayFromDesk;

  const chips = GREETING_CHIPS.filter((chip) => !usdcOnly || chip.label !== 'Treasury').map((chip) =>
    chip.label === 'Approvals' && forViewer && forViewer.waiting > 0
      ? { ...chip, label: `Approvals (${forViewer.waiting})` }
      : chip,
  );

  // Something new was prepared in this tab: re-read who it waits for.
  useEffect(() => {
    if (pending.updatedAt > 0) void refresh();
  }, [pending.updatedAt, refresh]);

  // Escape from inside the panel closes it, and focus goes back to what
  // opened it. Scoped to the panel, so another dialog's Escape is its own.
  function onPanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    closePanel();
  }

  // The expand button: the conversation goes with it to the Zeke page.
  function expandToPage() {
    stashThreadHandoff({ thread, assistantName });
    resetThread();
    setOpen(false);
  }

  function closePanel() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function focusField() {
    panelRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
  }

  useEffect(() => {
    // Hydration-safe initial read, then live subscription.
    const timeout = setTimeout(() => setPending(readPendingProposals()), 0);
    const unsubscribe = subscribePendingProposals(setPending);
    return () => {
      clearTimeout(timeout);
      unsubscribe();
    };
  }, []);

  const dragRef = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Opening (or unfolding) puts focus in the message field.
  useEffect(() => {
    if (!open || minimised) return;
    const timeout = setTimeout(focusField, 60);
    return () => clearTimeout(timeout);
  }, [open, minimised]);

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest('button, a')) return;
    // A phone-width panel is a full-height sheet: nothing to drag.
    if (window.matchMedia('(max-width: 640px)').matches) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, offsetX: offset.x, offsetY: offset.y };
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    const nextX = dragRef.current.offsetX + event.clientX - dragRef.current.x;
    const nextY = dragRef.current.offsetY + event.clientY - dragRef.current.y;
    const maxX = Math.max(0, window.innerWidth - 90);
    const maxY = Math.max(0, window.innerHeight - 140);
    setOffset({
      x: Math.max(-maxX, Math.min(maxX, nextX)),
      y: Math.max(-maxY, Math.min(maxY, nextY)),
    });
  }

  function stopDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  }

  // The Zeke page is Zeke itself: no launcher there or on anything under it.
  const onZekePage = pathname === '/dashboard/zeke' || Boolean(pathname?.startsWith('/dashboard/zeke/'));

  // While the launcher shows, the page keeps room under its last row so the
  // pill never sits on a card or a button (Home's quick actions, Treasury's
  // borrow card). The class lives on body; styles/jade-floating-zeke.css
  // turns it into padding on the dashboard's main.
  useEffect(() => {
    if (onZekePage) return;
    document.body.classList.add('fz-clear');
    return () => document.body.classList.remove('fz-clear');
  }, [onZekePage]);

  function send(text: string) {
    void submitPrompt(text);
    setInput('');
  }

  // A question from another part of the dashboard (the guides): Zeke opens and answers it here.
  const takeQuestion = useEffectEvent((event: Event) => {
    event.preventDefault();
    setOpen(true);
    setMinimised(false);
    send((event as CustomEvent<string>).detail);
  });
  useEffect(() => {
    if (onZekePage) return;
    const onAsk = (event: Event) => takeQuestion(event);
    window.addEventListener(ASK_ZEKE_EVENT, onAsk);
    return () => window.removeEventListener(ASK_ZEKE_EVENT, onAsk);
  }, [onZekePage]);

  if (pathname === '/dashboard/zeke') return null;
  if (onZekePage) return null;

  const nothingAsked = thread.length === 0 && !isSending;

  return (
    <>
      {/* ── Chat panel (opens above the launcher) ── */}
      <div
        ref={panelRef}
        id={panelId}
        role="dialog"
        aria-label={`${assistantName} chat`}
        onKeyDown={onPanelKeyDown}
        aria-hidden={!open}
        inert={!open}
        className={cn('fz-panel', !open && 'is-closed', minimised && 'is-min')}
        style={{ translate: `${offset.x}px ${offset.y}px` }}
      >
        <div
          className="fz-head"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
        >
          <span className="fz-head-face" aria-hidden="true">
            <Image src="/cinematic/agent-bot-cut.png" alt="" width={80} height={80} className="h-[32px] w-auto" />
          </span>
          <div className="fz-head-text">
            <h2 className="fz-head-name">
              {assistantName}
              {/* The AI marker is separate from the name so that renaming the
                  assistant cannot remove it. */}
              <span className="fz-ai">
                <Sparkles size={9} /> AI
              </span>
            </h2>
          </div>
          <div className="fz-head-actions">
            <Link
              href="/dashboard/zeke"
              onClick={expandToPage}
              className="fz-icon-btn"
              aria-label={thread.length > 0 ? `Continue on the ${assistantName} page` : `Open the ${assistantName} page`}
              title={thread.length > 0 ? `Continue on the ${assistantName} page` : `Open the ${assistantName} page`}
            >
              <Maximize2 size={17} aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={() => setMinimised((current) => !current)}
              className="fz-icon-btn"
              aria-label={minimised ? `Show the ${assistantName} chat` : `Minimise ${assistantName}`}
              title={minimised ? `Show the ${assistantName} chat` : `Minimise ${assistantName}`}
            >
              {minimised ? <ChevronDown size={19} aria-hidden="true" className="rotate-180" /> : <Minus size={19} aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={closePanel}
              className="fz-icon-btn"
              aria-label={`Close ${assistantName}`}
              title={`Close ${assistantName}`}
            >
              <X size={19} aria-hidden="true" />
            </button>
          </div>
          <p className="fz-head-line">Looks things up and drafts payments for approval.</p>
        </div>

        {/* Messages. The greeting is the first of them, its chips inside it. */}
        <SheetStatus thread={thread} />
        <div ref={threadRef} className="fz-thread" aria-live="polite" hidden={minimised}>
          <ZekeGreeting
            text={zekeGreeting(snapshot)}
            chips={chips}
            onAsk={(prompt) => send(prompt)}
            onNavigate={() => setOpen(false)}
            disabled={isSending}
          />

          {nothingAsked && (
            <div className="fz-starters">
              <p className="fz-starters-label" id={`${panelId}-starters`}>Or start with</p>
              <ul aria-labelledby={`${panelId}-starters`}>
                {STARTERS.filter((starter) => !usdcOnly || !starter.label.startsWith('Build a batch')).map((starter) => (
                  <li key={starter.label}>
                    <button type="button" className="fz-starter" onClick={() => send(starter.prompt)}>
                      {starter.label}
                      <ArrowRight size={17} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {thread.map((item) => (
            <ThreadRow
              key={item.id}
              item={item}
              compact
              onRetry={(prompt) => send(prompt)}
              chatApprovals={chatApprovals}
              clockMs={clockMs}
              onApprove={(proposal) => void approveInChat(proposal)}
              sheetActions={{ prepare: (id) => void prepareSheet(id), confirm: confirmSheet, dismiss: dismissSheet }}
            />
          ))}

          {streamingText && <StreamingRow text={streamingText} compact />}
          {isSending && !streamingText && <ThinkingRow compact />}
        </div>

        <div className="fz-compose" hidden={minimised}>
          <OxWalComposer
            variant="dock"
            value={input}
            onChange={setInput}
            onSubmit={() => send(input)}
            onChipSubmit={(prompt) => send(prompt)}
            onSheet={(sheet) => attachSheet(sheet)}
            chips={[]}
            disabled={isSending}
            assistantName={assistantName}
            placeholder={usdcOnly ? `Ask ${assistantName} anything` : `Ask ${assistantName}, or attach a payout sheet`}
          />
        </div>
      </div>

      {/* ── Launcher: Zeke's face in the Jade pill (handoff 19 Dec 2026) ── */}
      {/* The guide's card takes this corner while it is open, and its offer comes before the safety reminder. */}
      <div className={cn('fz-dock', open && 'is-open')} hidden={guide?.showing && !open}>
        {!open && !guide?.offering && <SafetyReminder name={assistantName} />}
        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            const opening = !open;
            setOpen(opening);
            setMinimised(false);
            // Opening re-reads what is waiting, so the greeting is current.
            if (opening) void refresh();
          }}
          aria-expanded={open}
          aria-controls={panelId}
          className="fz-launch group"
        >
          {/* Rendered at ~40px, so the intrinsic size stays small: asking for
              the 512px source once made Next serve a 640px variant for a tiny
              avatar. */}
          <span className="fz-launch-face" aria-hidden="true">
            <Image
              src="/cinematic/agent-bot-cut.png"
              alt=""
              width={80}
              height={80}
              priority
              className="h-[34px] w-auto"
            />
          </span>
          <span>
            <b>{open ? `Close ${assistantName}` : `Ask ${assistantName}`}</b>
            <small>
              <span aria-hidden="true" className={cn('jd-dot', hasReminder && 'is-wait')} />
              {hasReminder ? `${waiting > 9 ? '9+' : waiting} waiting for you` : 'Ready to help'}
            </small>
          </span>
        </button>
      </div>
    </>
  );
}
