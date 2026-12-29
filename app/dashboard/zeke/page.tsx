'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  Globe,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ReceiptText,
  RotateCcw,
  Send,
  TrendingUp,
  Vault,
  type LucideIcon,
} from 'lucide-react';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { usePhone } from '@/components/dashboard/Device';
import OxWalComposer from '@/components/oxwal/OxWalComposer';
import { PhoneMore, PhoneStarters } from '@/components/oxwal/ZekePhone';
import SheetStatus from '@/components/oxwal/SheetStatus';
import ThreadRow, { StreamingRow, ThinkingRow, ZekeMark } from '@/components/oxwal/ThreadView';
import MemWalBehaviorCard from '@/components/MemWalBehaviorCard';
import { ZekeRulesCard, ZekeRulesView } from '@/components/oxwal/ZekeCountryRules';
import { MemWalStores, ZEKE_CARD, ZekeCanDo, ZekeRecent } from '@/components/oxwal/ZekeDeskCards';
import { ZEKE_LIMIT, deskSubtitle } from '@/lib/agent/zeke-desk';
import { takeForZeke } from '@/lib/oxwal/ask';
import { formatUsdc } from '@/lib/payments/stablecoin-lane';
import { useOxwalThread } from '@/lib/oxwal/use-oxwal-thread';
import { useWalletUsdc, useZekeDesk } from '@/lib/oxwal/use-zeke-desk';
import { cn } from '@/lib/utils';
import '@/styles/jade-zeke-phone.css';
// The thread's cards (ActionCard, SheetCard) are imported by node tests, so their CSS comes in here.
import '@/styles/jade-zeke-cards.css';

/**
 * The Zeke page (design: Dashboard-Zeke, the 19 Dec 2026 Jade handoff).
 *
 * On a desktop, three columns under the page title: the chats panel (a new
 * chat, this chat, and what Zeke prepared lately), the middle column (the
 * empty desk with its starters, the conversation, or the memory and country
 * rules views) with the composer docked under it, and beside them what Zeke
 * remembers, what it can do and the country rules card. Styles are in
 * styles/jade-zeke.css. A phone keeps its own arrangement (ZekePhone.tsx).
 *
 * Every number comes from the desk snapshot (GET /api/oxwal/desk) or the
 * wallet route, and is left out when it could not be read. The conversation
 * lives in `useOxwalThread`, the same hook as the floating Zeke, so the two
 * cannot disagree about what an approval window means; a conversation begun
 * in the floating panel continues here when its expand button is pressed
 * (resumeHandoff, lib/oxwal/thread-handoff.ts).
 *
 * The limit is said before anything is asked: under the composer on the
 * start view, and as the first line of every conversation (ZEKE_LIMIT), until
 * the intent classifier says it per request (brief 4.8, Phase 2).
 */

/** What Zeke reads. True of the tools it has; shown, not clickable. */
const CAN_SEE = ['Wallet', 'Recipients', 'Invoices', 'Treasury'];

type Starter =
  | { title: string; body: string; icon: LucideIcon; prompt: string; href?: never }
  | { title: string; body: string; icon: LucideIcon; href: string; prompt?: never };

/** The starter cards. The assistant can be renamed, so the name is passed in. */
const STARTERS = (name: string): Starter[] => [
  {
    title: 'Review an invoice',
    body: `${name} reads the payee, amount and due date.`,
    icon: FileText,
    prompt: 'Review my latest invoice',
  },
  {
    title: 'Prepare a payment',
    body: `${name} drafts it. Your approver signs.`,
    icon: Send,
    prompt: 'I want to prepare a payment. What do you need from me?',
  },
  {
    title: 'Build a batch',
    body: `Attach a payout sheet. ${name} checks every row.`,
    icon: Layers,
    prompt: 'I want to prepare a batch of payouts. What do you need from me?',
  },
  {
    title: 'Plan idle cash',
    body: 'See what idle USDC could earn in Treasury.',
    icon: TrendingUp,
    prompt: 'What could my idle USDC earn in treasury?',
  },
];

/** What the middle column shows when no conversation has the page. */
type DeskView = 'desk' | 'memory' | 'rules';

type DeskStarter =
  | { title: string; body: string; icon: LucideIcon; prompt: string; view?: never }
  | { title: string; body: string; icon: LucideIcon; view: DeskView; prompt?: never };

/** The desktop starters (design Dashboard-Zeke, the empty desk). The name is passed in. */
const DESK_STARTERS = (name: string): DeskStarter[] => [
  {
    title: "Pay this week's invoices",
    body: `${name} reads them and drafts the payments`,
    icon: FileText,
    prompt: 'Which invoices are due this week? Draft the payments for me to check.',
  },
  {
    title: 'What does Indonesia ask for?',
    body: 'Before you pay a new supplier',
    icon: Globe,
    view: 'rules',
  },
  {
    title: 'Find a receipt',
    body: 'By supplier, amount or date',
    icon: ReceiptText,
    prompt: 'Help me find a receipt. I can tell you the supplier, the amount or the date.',
  },
  {
    title: "Plan next month's cash",
    body: 'What to keep, what to move to Treasury',
    icon: Vault,
    prompt: "Plan next month's cash: what should we keep in the wallet, and what could move to Treasury?",
  },
];

/** Starter cards for pages a USDC-only launch does not open. */
const CLOSED_IN_USDC_LAUNCH: ReadonlySet<string> = new Set(['Build a batch', 'What does Indonesia ask for?', 'Plan idle cash', "Plan next month's cash"]);

export default function OxwalDeskPage() {
  const usdcOnly = useLaunchScope() === 'stablecoin';
  const phone = usePhone();
  const [input, setInput] = useState('');
  const [view, setView] = useState<DeskView>('desk');
  const [chatsOpen, setChatsOpen] = useState(true);

  const {
    thread,
    streamingText,
    isSending,
    chatApprovals,
    clockMs,
    hasStarted,
    assistantName,
    threadRef,
    submitPrompt,
    attachSheet,
    confirmSheet,
    prepareSheet,
    dismissSheet,
    approveInChat,
    resetThread,
  } = useOxwalThread({ welcome: ZEKE_LIMIT, resumeHandoff: true });

  const { snapshot, state, refresh } = useZekeDesk();
  const walletUsdc = useWalletUsdc(formatUsdc);
  const firstName = snapshot?.firstName ?? null;
  const topic = thread.find((item) => item.kind === 'user');
  // One question on every screen size (the phone and the desk said it two ways).
  const agenda = firstName ? `What's on the agenda today, ${firstName}?` : "What's on the agenda today?";

  // A question the guides handed over on a phone: it waits in the box, and the person sends it.
  useEffect(() => {
    const question = takeForZeke();
    if (!question) return;
    const timer = window.setTimeout(() => setInput(question), 0);
    return () => window.clearTimeout(timer);
  }, []);

  function ask(prompt: string) {
    void submitPrompt(prompt);
    setInput('');
    setView('desk');
  }

  const sheetActions = { prepare: (id: string) => void prepareSheet(id), confirm: confirmSheet, dismiss: dismissSheet };

  function startOver() {
    resetThread();
    setInput('');
    setView('desk');
    // What was prepared in the conversation now shows under Recent.
    void refresh();
  }

  const composerProps = {
    value: input,
    onChange: setInput,
    onSubmit: () => ask(input),
    onChipSubmit: ask,
    onSheet: (sheet: Parameters<typeof attachSheet>[0]) => attachSheet(sheet),
    chips: [],
    disabled: isSending,
  };

  // A phone (v2 brief 5.10): the conversation fills the screen between the top bar and the tab bar, the thread scrolls and the composer stays under it.
  if (phone && hasStarted) {
    return (
      <section
        aria-label={`Conversation with ${assistantName}`}
        className="-mx-4 -mt-4 mb-[calc(-1*(env(safe-area-inset-bottom)+4.5rem))] flex h-[calc(100dvh-76px-3.5rem-env(safe-area-inset-bottom))] flex-col overflow-hidden bg-[var(--zeke-paper)]"
      >
        <header className="zkp-convo-head">
          <div className="flex min-w-0 items-center gap-2.5">
            <ZekeMark />
            <h1 className="zkp-convo-name">{assistantName}</h1>
            <span className="zkp-ai">AI assistant</span>
          </div>
          <button type="button" onClick={startOver} disabled={isSending} className="zkp-new focus-ring">
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            New
          </button>
        </header>
        <SheetStatus thread={thread} />
        <div ref={threadRef} className="zkp-thread min-h-0 flex-1 overflow-y-auto" aria-live="polite">
          {thread.map((item) => (
            <ThreadRow key={item.id} item={item} onRetry={(prompt) => ask(prompt)} chatApprovals={chatApprovals} clockMs={clockMs} onApprove={(proposal) => void approveInChat(proposal)} sheetActions={sheetActions} />
          ))}
          {streamingText && <StreamingRow text={streamingText} />}
          {isSending && !streamingText && <ThinkingRow />}
        </div>
        <div className="shrink-0 border-t zkp-dock">
          <OxWalComposer variant="reply" {...composerProps} assistantName={assistantName} placeholder={`Reply to ${assistantName}`} />
        </div>
      </section>
    );
  }

  if (phone) {
    return (
      <div className="zkp">
        <header className={cn(ZEKE_CARD, 'zkp-head')}>
          <div className="zkp-id">
            <span className="zkp-face">
              <Image src="/cinematic/agent-bot-cut.png" alt="" width={96} height={96} className="h-8 w-auto" />
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="zkp-title">{assistantName}</h1>
              {/* "AI assistant" sits beside the name, not in it, so a rename cannot remove it. */}
              <span className="zkp-ai">AI assistant</span>
            </div>
          </div>
          <div className="zkp-stats">
            <DeskStat label="Drafts" value={snapshot?.known ? snapshot.drafts : null} />
            <DeskStat label="To approve" value={snapshot?.forViewer?.waiting ?? null} caution />
            <DeskStat label="Alerts" value={snapshot?.alerts ?? null} caution />
          </div>
        </header>

        <section aria-labelledby="zeke-agenda" className={cn(ZEKE_CARD, 'zkp-agenda')}>
          <h2 id="zeke-agenda">{agenda}</h2>
          <p className="zkp-sub">{deskSubtitle(snapshot, walletUsdc)}</p>
          <OxWalComposer variant="desk" canSee={usdcOnly ? CAN_SEE.filter((x) => x !== 'Treasury') : CAN_SEE} {...composerProps} assistantName={assistantName} placeholder={usdcOnly ? `Ask ${assistantName} anything` : `Ask ${assistantName} anything, or attach a payout sheet`} />
          <p className="zkp-limit">{ZEKE_LIMIT}</p>
        </section>

        <PhoneStarters starters={STARTERS(assistantName).filter((s) => !usdcOnly || !CLOSED_IN_USDC_LAUNCH.has(s.title))} disabled={isSending} onAsk={ask} />
        <ZekeRecent snapshot={snapshot} state={state} assistantName={assistantName} />
        <PhoneMore assistantName={assistantName} snapshot={snapshot} disabled={isSending} onAsk={ask} />
      </div>
    );
  }

  const dockPlaceholder = `Ask ${assistantName} to draft a payment, read an invoice or find a receipt`;

  let middle;
  if (view === 'memory') {
    middle = (
      <section aria-labelledby="zeke-memory-title" className="zk-card zk-view">
        <button type="button" onClick={() => setView('desk')} className="zk-back focus-ring">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {assistantName}
        </button>
        <div className="zk-view-head">
          <h2 id="zeke-memory-title">Habits {assistantName} has learned</h2>
          <p>Kept for your business only. Habits that sharpen what {assistantName} drafts, never amounts or account numbers.</p>
        </div>
        <MemWalBehaviorCard variant="zeke-table" assistantName={assistantName} />
        <MemWalStores />
      </section>
    );
  } else if (view === 'rules') {
    middle = <ZekeRulesView assistantName={assistantName} onBack={() => setView('desk')} />;
  } else if (hasStarted) {
    middle = (
      <section aria-label={`Conversation with ${assistantName}`} className="zk-convo">
        <SheetStatus thread={thread} />
        <div ref={threadRef} className="zk-thread" aria-live="polite">
          {thread.map((item) => (
            <ThreadRow
              key={item.id}
              item={item}
              onRetry={(prompt) => ask(prompt)}
              chatApprovals={chatApprovals}
              clockMs={clockMs}
              onApprove={(proposal) => void approveInChat(proposal)} sheetActions={sheetActions}
            />
          ))}
          {streamingText && <StreamingRow text={streamingText} />}
          {isSending && !streamingText && <ThinkingRow />}
        </div>
      </section>
    );
  } else {
    middle = (
      <section aria-labelledby="zeke-agenda" className="zk-card zk-desk">
        <Image src="/cinematic/agent-bot-cut.png" alt="" width={220} height={220} loading="eager" className="zk-desk-bot" />
        <h2 id="zeke-agenda">{agenda}</h2>
        <p>{assistantName} reads your invoices, remembers how you work and drafts your payments. A person on your team always approves.</p>
        <ul className="zk-starters" aria-label="Start with">
          {DESK_STARTERS(assistantName).filter((s) => !usdcOnly || !CLOSED_IN_USDC_LAUNCH.has(s.title)).map((starter) => {
            const Icon = starter.icon;
            return (
              <li key={starter.title}>
                <button
                  type="button"
                  className="zk-starter focus-ring"
                  disabled={isSending}
                  onClick={() => (starter.view ? setView(starter.view) : ask(starter.prompt))}
                >
                  <Icon className="zk-starter-icon h-[18px] w-[18px]" aria-hidden="true" />
                  <span>
                    <b>{starter.title}</b>
                    <span>{starter.body}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  const newChat = (
    <button type="button" onClick={startOver} disabled={isSending} className={cn('zk-newchat focus-ring', !chatsOpen && 'is-light')}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      New chat
    </button>
  );

  return (
    <div className="zk">
      <header className="zk-head">
        <h1 className="zk-title">{assistantName}</h1>
        {/* "Your AI assistant" lives in the line, not the name, so renaming the assistant cannot remove it. */}
        <p className="zk-desc">Your AI assistant: it drafts payments and reads invoices, but never approves or sends money.</p>
      </header>

      <div className={cn('zk-grid', !chatsOpen && 'is-closed')}>
        {chatsOpen && (
          <aside aria-label="Chats" className="zk-chats">
            {newChat}
            {hasStarted && (
              <>
                <p className="zk-chats-label">This chat</p>
                <div className="zk-chat-item is-active" aria-current="true">
                  <b>{topic?.kind === 'user' ? topic.text : 'Payout sheet'}</b>
                  <span>Now</span>
                </div>
              </>
            )}
            <ZekeRecent snapshot={snapshot} state={state} assistantName={assistantName} variant="panel" />
            <span className="zk-spacer" aria-hidden="true" />
            <Link href="/queue" className="zk-panel-link focus-ring">
              Open approvals
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <button type="button" onClick={() => setChatsOpen(false)} className="zk-hide focus-ring">
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              Hide chats
            </button>
          </aside>
        )}

        <div className="zk-main">
          {!chatsOpen && (
            <div className="zk-toolbar">
              <button type="button" onClick={() => setChatsOpen(true)} className="zk-show focus-ring">
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                Show chats
              </button>
              {newChat}
            </div>
          )}
          {middle}
          <OxWalComposer variant="dock" {...composerProps} assistantName={assistantName} placeholder={dockPlaceholder} />
        </div>

        <aside className="zk-side" aria-label={`About ${assistantName}`}>
          <MemWalBehaviorCard variant="zeke" assistantName={assistantName} onManage={() => setView('memory')} />
          <ZekeCanDo assistantName={assistantName} />
          {/* The rules are for bank payouts, which the USDC launch does not have. */}
          {usdcOnly ? null : <ZekeRulesCard onOpen={() => setView('rules')} />}
        </aside>
      </div>
    </div>
  );
}

function DeskStat({ label, value, caution = false }: { label: string; value: number | null; caution?: boolean }) {
  const flagged = caution && value !== null && value > 0;
  return (
    <div className="zkp-stat">
      <p className={cn('zkp-stat-num', flagged && 'is-flagged')}>
        {value === null ? (
          <>
            <span aria-hidden="true">–</span><span className="sr-only">not read</span>
          </>
        ) : (
          value
        )}
        <span className="sr-only"> {label}</span>
      </p>
      <p aria-hidden="true" className="zkp-stat-label">{label}</p>
    </div>
  );
}
