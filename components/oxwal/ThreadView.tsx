'use client';

import Image from 'next/image';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, Bot, CheckCircle2, Clock3, RotateCcw } from 'lucide-react';

import ActionCard from '@/components/oxwal/ActionCard';
import SheetCard from '@/components/oxwal/SheetCard';
import type { ActionCardProposal } from '@/lib/agent/action-card';
import type { OxwalChatApproval, OxwalThreadItem } from '@/lib/oxwal/use-oxwal-thread';
import { leaveSupportDraft } from '@/lib/oxwal/support-draft';
import { cn } from '@/lib/utils';

/**
 * How one turn of a Zeke conversation looks, everywhere it appears.
 *
 * ─── Why the activity lines are not decoration ──────────────────────────────
 *
 * Three of the six row kinds are not messages: activity, notice, proposal. They
 * are the record of what the assistant did, rendered between the turns it did
 * them in. That ordering carries the meaning — "Verifying counterparty"
 * directly above a prepared payment is how an operator sees that the
 * recommendation was built from a real lookup rather than asserted.
 *
 * They are also deliberately not styled like speech. Messages are bubbles;
 * everything the machine did is a monospace chip on the left rail. An operator
 * skimming for what happened should never have to read prose to find it.
 *
 * ─── Density ───────────────────────────────────────────────────────────────
 *
 * `compact` is for the floating widget: 380px of chrome floating over another
 * screen. A full action card there is a payment approved without room to read
 * it, so proposals collapse to a line and a link to the queue. The rule is the
 * surface's, not the operator's — the queue is the same either way.
 *
 * ─── Looks ─────────────────────────────────────────────────────────────────
 *
 * On the Zeke page (not compact) the rows take the Jade design
 * (Dashboard-Zeke): teal bubbles for the person, white cards with the ink
 * edge for the assistant, a teal square with the bot mark beside them. The
 * classes are in styles/jade-zeke.css. The floating panel (compact) is Jade
 * too, smaller: a grey-mint bubble beside Zeke's face, the person's turn in
 * teal, styles/jade-floating-zeke.css. Words there are 15px and read at 4.5:1
 * or better on the background they actually sit on.
 */
export function formatCountdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function BotAvatar({ size = 24 }: { size?: number }) {
  return (
    <div
      className="mt-0.5 grid shrink-0 place-items-center overflow-hidden rounded-full bg-[radial-gradient(circle_at_50%_35%,#eaf6f1,#cfe8e0)] ring-1 ring-[#0d6370]/25"
      style={{ height: size, width: size }}
    >
      {/* Intrinsic size tracks the rendered avatar (~2x for retina). Passing the
          full 512px source made Next request a 640px variant for a ~16px avatar. */}
      <Image
        src="/cinematic/agent-bot-cut.png"
        alt=""
        width={Math.round(size * 2)}
        height={Math.round(size * 2)}
        style={{ height: size * 0.66, width: 'auto' }}
      />
    </div>
  );
}

/** The Jade thread's assistant mark: a teal square with the bot glyph. */
export function ZekeMark() {
  return (
    <span className="zk-mark" aria-hidden="true">
      <Bot className="h-[18px] w-[18px]" />
    </span>
  );
}

/** The three dots shown while the agent is working but has emitted no text. */
export function ThinkingRow({ compact = false }: { compact?: boolean }) {
  if (!compact) {
    return (
      <div className="zk-turn" role="status">
        <ZekeMark />
        <div className="zk-bubble zk-thinking">
          <span className="sr-only">Working on it</span>
          <span aria-hidden="true" />
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </div>
      </div>
    );
  }
  return (
    <div className="fz-turn" role="status">
      <BotAvatar size={28} />
      <div className="fz-bubble fz-typing">
        <span className="sr-only">Zeke is working on it</span>
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        <span aria-hidden="true" />
      </div>
    </div>
  );
}

/** The turn currently arriving, token by token. */
export function StreamingRow({ text, compact = false }: { text: string; compact?: boolean }) {
  if (!compact) {
    return (
      <div className="zk-turn">
        <ZekeMark />
        <div className="zk-bubble">
          <span className="whitespace-pre-wrap">{text}</span>
          <span className="zk-caret" aria-hidden="true" />
        </div>
      </div>
    );
  }
  return (
    <div className="fz-turn">
      <BotAvatar size={28} />
      <div className="fz-bubble is-text">
        {text}
        <span className="fz-caret" aria-hidden="true" />
      </div>
    </div>
  );
}

export default function ThreadRow({
  item,
  onRetry,
  chatApprovals,
  clockMs,
  onApprove,
  sheetActions,
  compact = false,
}: {
  item: OxwalThreadItem;
  onRetry: (prompt: string) => void;
  chatApprovals: Record<string, OxwalChatApproval>;
  clockMs: number;
  onApprove: (proposal: ActionCardProposal) => void;
  /** What a payout sheet in the thread can do: prepare the batch, tick the box for rows to check, dismiss. */
  sheetActions?: { prepare: (id: string) => void; confirm: (id: string, confirmed: boolean) => void; dismiss: (id: string) => void };
  compact?: boolean;
}) {
  if (item.kind === 'sheet') {
    if (!sheetActions) return null;
    const card = <SheetCard id={item.id} sheet={item.sheet} compact={compact} onPrepare={sheetActions.prepare} onConfirm={sheetActions.confirm} onDismiss={sheetActions.dismiss} />;
    return compact ? card : <div className="zk-sheet">{card}</div>;
  }

  if (item.kind === 'user') {
    if (!compact) return <div className="zk-user">{item.text}</div>;
    return <div className="fz-user">{item.text}</div>;
  }

  if (item.kind === 'assistant') {
    if (!compact) {
      return (
        <div className="zk-turn">
          <ZekeMark />
          <div className="zk-bubble whitespace-pre-wrap">{item.text}</div>
        </div>
      );
    }
    return (
      <div className="fz-turn">
        <BotAvatar size={28} />
        <div className="fz-bubble is-text">{item.text}</div>
      </div>
    );
  }

  if (item.kind === 'activity') {
    if (!compact) {
      return (
        <div className="zk-aside-row">
          <span className={cn('zk-activity', item.tone === 'propose' && 'is-propose')}>{item.label}</span>
        </div>
      );
    }
    return (
      <div className="fz-activity-row">
        <span className={cn('fz-activity', item.tone === 'propose' && 'is-propose')}>{item.label}</span>
      </div>
    );
  }

  if (item.kind === 'notice') {
    if (!compact) {
      return (
        <div className="zk-aside-row">
          <span className="zk-notice">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {item.text}
          </span>
          {item.retryPrompt && (
            <button type="button" onClick={() => onRetry(item.retryPrompt!)} className="zk-chip-btn focus-ring">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          )}
        </div>
      );
    }
    return (
      <div className="fz-notice-row">
        <span className="fz-notice">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          {item.text}
        </span>
        {item.retryPrompt && (
          <button type="button" onClick={() => onRetry(item.retryPrompt!)} className="fz-btn fz-btn-white">
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Try again
          </button>
        )}
      </div>
    );
  }

  if (item.kind === 'session-expired' && !compact) {
    return (
      <div className="zk-aside-row">
        <span className="zk-notice">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Your session ended, so Zeke paused. Sign in again to pick up where you left off.
        </span>
        <Link href="/login" className="zk-chip-btn is-dark focus-ring">
          Sign in again
        </Link>
      </div>
    );
  }

  if (item.kind === 'session-expired') {
    return (
      <div className="fz-notice-row">
        <span className="fz-notice">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Your session ended, so Zeke paused. Sign in again to pick up where you left off.
        </span>
        <Link href="/login" className="fz-btn fz-btn-dark">
          Sign in again
        </Link>
      </div>
    );
  }

  if (item.kind === 'handoff') {
    // Only ever a link into Wallet (or the old Send USDC path, which
    // redirects there with its query). The server builds it; this refuses to
    // render anything else, so a stream cannot turn the card into a link out.
    const safe = item.handoff.href.startsWith('/dashboard/wallet?') || item.handoff.href.startsWith('/dashboard/send-usdc?');
    if (!compact) {
      return (
        <div className="zk-turn">
          <ZekeMark />
          <div className="zk-bubble">
            <b>{item.handoff.title}</b>
            <ul className="zk-handoff-lines">
              {item.handoff.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {safe ? (
              <span>
                <Link href={item.handoff.href} className="dash-btn dash-btn-gold zk-btn focus-ring">
                  {item.handoff.cta}
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </span>
            ) : null}
          </div>
        </div>
      );
    }
    return (
      <div className="fz-card">
        <p className="fz-card-title">{item.handoff.title}</p>
        <ul className="fz-card-lines">
          {item.handoff.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {safe ? (
          <Link href={item.handoff.href} className="fz-btn fz-btn-gold">
            {item.handoff.cta}
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    );
  }

  if (item.kind === 'help') {
    // Only ever a page of this site, and the support form filled in for the
    // person to read and send.
    const link = item.link && item.link.href.startsWith('/') && !item.link.href.startsWith('//') ? item.link : null;
    const draft = item.support;
    const buttons = (
      <>
        {link ? (
          <Link href={link.href} className={compact ? 'fz-btn fz-btn-gold' : 'dash-btn dash-btn-ghost zk-btn focus-ring'}>
            {link.label}
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
        {draft ? (
          <Link href="/dashboard/customer-service" onClick={() => leaveSupportDraft(draft)} className={compact ? 'fz-btn fz-btn-gold' : 'dash-btn dash-btn-gold zk-btn focus-ring'}>
            Contact support
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
      </>
    );
    return (
      <div className={compact ? 'fz-card' : 'zk-turn'}>
        {compact ? null : <ZekeMark />}
        <div className={compact ? 'contents' : 'zk-bubble'}>
          {draft ? <p className={compact ? 'fz-card-title' : undefined}>Your question is filled in. You press send.</p> : null}
          <div className="flex flex-wrap gap-2">{buttons}</div>
        </div>
      </div>
    );
  }

  const proposal = item.proposal;
  const approval = chatApprovals[proposal.id];
  const remainingMs = approval ? approval.expiresAt - clockMs : 0;

  // Compact surfaces state that something was prepared and send the operator
  // somewhere they can read it. Approving a payment from a floating panel means
  // approving it without the room to see what it is.
  if (compact) {
    return (
      <div className="fz-card is-proposal">
        <p className="fz-card-label">Unsigned proposal</p>
        <p className="fz-card-text">{proposal.explain.recommendation}</p>
        <Link href="/queue" className="fz-btn fz-btn-dark">
          Review and approve
        </Link>
      </div>
    );
  }

  // Unsigned proposal: approvable in the thread for two minutes by a person
  // (never by the assistant), then it waits in the maker-checker queue like
  // any other proposal.
  return (
    <div className="zk-proposal">
      <span className={cn('zk-activity is-gold', approval?.state === 'approved' && 'is-done')}>
        {approval?.state === 'approved' ? 'Signed · queued for settlement' : 'Unsigned proposal'}
      </span>
      <ActionCard key={proposal.id} proposal={proposal} readOnly />

      {approval?.state === 'waiting' && (
        <div className="zk-strip">
          <Clock3 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Approve here for the next{' '}
            <span className="zk-countdown">{formatCountdown(remainingMs)}</span>. After that it waits in the approval queue.
          </span>
          <div className="zk-strip-actions">
            <button type="button" onClick={() => onApprove(proposal)} className="dash-btn dash-btn-gold zk-btn focus-ring">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Approve now
            </button>
            <Link href="/queue" className="dash-btn dash-btn-ghost zk-btn focus-ring">
              Review in queue
            </Link>
          </div>
        </div>
      )}

      {/* No window was opened on this surface: the queue is the only route. */}
      {!approval && (
        <div className="zk-strip">
          <Clock3 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Prepared and waiting in the maker-checker queue.</span>
          <div className="zk-strip-actions">
            <Link href="/queue" className="dash-btn dash-btn-ghost zk-btn focus-ring">
              Open queue
            </Link>
          </div>
        </div>
      )}

      {approval?.state === 'approving' && (
        <div className="zk-strip" role="status">
          <span className="zk-spin" aria-hidden="true" />
          <span>Recording your signature…</span>
        </div>
      )}

      {approval?.state === 'approved' && (
        <div className="zk-strip is-ok" role="status">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Approved: signed and submitted for settlement. The receipt lands in History.</span>
        </div>
      )}

      {approval?.state === 'expired' && (
        <div className="zk-strip">
          <Clock3 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>The in-chat window passed, so this proposal now waits in the maker-checker queue.</span>
          <div className="zk-strip-actions">
            <Link href="/queue" className="dash-btn dash-btn-ghost zk-btn focus-ring">
              Open queue
            </Link>
          </div>
        </div>
      )}

      {approval?.state === 'blocked' && (
        <div className="zk-strip is-warn">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{approval.note ?? 'Policy requires this one to go through the approval queue.'}</span>
          <div className="zk-strip-actions">
            <Link href="/queue" className="dash-btn dash-btn-ghost zk-btn focus-ring">
              Open queue
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
