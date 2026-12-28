'use client';

import { useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, MoveRight } from 'lucide-react';

import { Near } from './Arrive';
import { DeskThings, KeysArt, TicketCoin } from './DeskArt';
import { useArrive } from './useNow';

import '@/styles/jade-desk.css';

export type DeskNote = { slug: string; title: string; minutes: number };

const PROVES = ['Who was paid', 'How much', 'Who approved it', 'The Sui transaction', 'The documents'];

/**
 * Notes from the desk (Sky, 26 Dec 2026): the desk itself, with every note as
 * the paper it is about. A letter on who holds the money, a ticket from Tron to
 * Sui, and a receipt with what a receipt should prove. They land on the desk
 * when it comes into view.
 */
export default function DeskNotes({ notes, word }: { notes: DeskNote[]; word: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const out = useArrive(root);
  const of = (slug: string) => notes.find((n) => n.slug === slug)!;
  const [letter, ticket, receipt] = [of('security'), of('routes'), of('records')];
  const read = (n: DeskNote) => (
    <span className="jld-read">
      Read it in {n.minutes} minutes <ArrowRight size={17} aria-hidden />
    </span>
  );
  return (
    <section id="notes" ref={root} className="jln-sec jld" data-out={out || undefined} aria-labelledby="notes-h">
      <div className="jl-wrap jld-desk">
        <h2 id="notes-h" className="jl-h2">
          {word} from the desk.
        </h2>
        <Link href={`/notes/${letter.slug}`} className="jld-paper jld-letter">
          <Near className="jld-art"><KeysArt /></Near>
          <h3>{letter.title}</h3>
          <p>Your owners hold the keys to the wallet. We have none.</p>
          {read(letter)}
        </Link>
        <Link href={`/notes/${ticket.slug}`} className="jld-paper jld-ticket">
          <div className="jld-trip" aria-hidden>
            <span>
              <TicketCoin kind="usdt" />
              <b>Tron</b>
            </span>
            <MoveRight size={44} strokeWidth={2.4} />
            <span>
              <TicketCoin kind="usdc" />
              <b>Sui</b>
            </span>
          </div>
          <div className="jld-stub">
            <h3>{ticket.title}</h3>
            <p>What happens on the way, and what you see.</p>
            {read(ticket)}
          </div>
        </Link>
        <Link href={`/notes/${receipt.slug}`} className="jld-paper jld-receipt">
          <h3>{receipt.title}</h3>
          <ul>
            {PROVES.map((w) => (
              <li key={w}>
                {w} <Check size={20} strokeWidth={3} aria-hidden />
              </li>
            ))}
          </ul>
          {read(receipt)}
        </Link>
        <Near className="jld-things"><DeskThings /></Near>
      </div>
    </section>
  );
}
