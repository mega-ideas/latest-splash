'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

import { BotAvatar } from '@/components/oxwal/ThreadView';

/**
 * Zeke's first message, with its suggestions inside it (board "Floating Zeke").
 *
 * The chips used to be a fixed row under the composer, there on every turn
 * whether or not they still made sense. Here they belong to the greeting: the
 * first thing Zeke says is a question, and the chips are the answers it
 * expects. A chip either asks Zeke (`prompt`) or opens the page that already
 * shows the answer (`href`), and the second kind says so with an arrow.
 */

export type ZekeGreetingChip =
  | { label: string; prompt: string; href?: never }
  | { label: string; href: string; prompt?: never };

export default function ZekeGreeting({
  text,
  chips,
  onAsk,
  onNavigate,
  disabled = false,
}: {
  text: string;
  chips: ZekeGreetingChip[];
  onAsk: (prompt: string) => void;
  /** Called when a chip opens a page, so a panel can close itself. */
  onNavigate?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="fz-turn">
      <BotAvatar size={28} />
      {/* Jade, styles/jade-floating-zeke.css: ink on the grey-mint bubble (13.6:1), chips ink on white. */}
      <div className="fz-bubble">
        <p>{text}</p>
        {chips.length > 0 && (
          <ul className="fz-chips" aria-label="Suggestions">
            {chips.map((chip) => (
              <li key={chip.label}>
                {chip.href ? (
                  <Link href={chip.href} onClick={onNavigate} className="fz-chip">
                    {chip.label}
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                ) : (
                  <button type="button" disabled={disabled} onClick={() => onAsk(chip.prompt ?? chip.label)} className="fz-chip">
                    {chip.label}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
