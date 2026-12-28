'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

import MemWalBehaviorCard from '@/components/MemWalBehaviorCard';
import { MemWalStores, ZEKE_CARD, ZekeApprovals, ZekeCanDo, ZekeQuickLinks } from '@/components/oxwal/ZekeDeskCards';
import ZekeSuggestions from '@/components/oxwal/ZekeSuggestions';
import type { ZekeDeskSnapshot } from '@/lib/agent/zeke-desk';
import { cn } from '@/lib/utils';
import '@/styles/jade-zeke-phone.css';

/**
 * The pieces of the Zeke page that are different on a phone (v2 brief 5.10);
 * lib/oxwal/phone-desk.ts says which cards lead and which fold. The page keeps
 * the conversation, the composer and the numbers; these arrange them.
 */

export type PhoneStarter =
  | { title: string; body: string; icon: LucideIcon; prompt: string; href?: never }
  | { title: string; body: string; icon: LucideIcon; href: string; prompt?: never };

/**
 * What to start with. Two columns on any phone 360px or wider, so every card is
 * whole on screen (a row cut off at the edge read as broken); on a narrower
 * screen it falls back to a row to swipe. Each card is a 44px-plus target.
 */
export function PhoneStarters({ starters, disabled, onAsk }: { starters: PhoneStarter[]; disabled: boolean; onAsk: (prompt: string) => void }) {
  const card = 'zkp-starter min-h-[116px] focus-ring';
  return (
    <ul aria-label="Start with" className="zkp-starters snap-x snap-mandatory overflow-x-auto">
      {starters.map((starter) => {
        const Icon = starter.icon;
        const inner = (
          <>
            <span className="zkp-starter-icon">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <b>{starter.title}</b>
            <span>{starter.body}</span>
          </>
        );
        return (
          <li key={starter.title}>
            {starter.href ? (
              <Link href={starter.href} className={card}>{inner}</Link>
            ) : (
              <button type="button" className={card} disabled={disabled} onClick={() => onAsk(starter.prompt ?? starter.title)}>{inner}</button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Fold({ title, children, hint }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <details className={cn(ZEKE_CARD, 'zkp-fold group')}>
      <summary className="zkp-fold-summary">
        <span className="min-w-0">
          <b>{title}</b>
          {hint ? <span>{hint}</span> : null}
        </span>
        <ChevronDown className="zkp-fold-chev h-5 w-5 shrink-0" aria-hidden="true" />
      </summary>
      <div className="zkp-fold-body">{children}</div>
    </details>
  );
}

/** Every card that explains or links, folded under titles so none is dropped and none crowds the composer. */
export function PhoneMore({ assistantName, snapshot, disabled, onAsk }: { assistantName: string; snapshot: ZekeDeskSnapshot | null; disabled: boolean; onAsk: (prompt: string) => void }) {
  return (
    <div className="space-y-3">
      <Fold title="Approvals" hint="What waits for a decision">
        <ZekeApprovals snapshot={snapshot} />
      </Fold>
      <Fold title={`What ${assistantName} can do and remembers`}>
        <ZekeCanDo assistantName={assistantName} />
        <MemWalBehaviorCard variant="zeke" assistantName={assistantName} />
      </Fold>
      <Fold title="What gets saved" hint="And what never is">
        <MemWalStores />
      </Fold>
      <Fold title="Quick links">
        <ZekeQuickLinks />
      </Fold>
      <Fold title="Suggestions" hint="Drawn from your open invoices">
        <ZekeSuggestions onAsk={onAsk} disabled={disabled} />
      </Fold>
    </div>
  );
}
