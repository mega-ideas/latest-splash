'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Mail, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';

import LocalTime from '@/components/LocalTime';
import { BRAND } from '@/content/brand';
import { takeSupportDraft } from '@/lib/oxwal/support-draft';

type SupportTicket = {
  id: string;
  type: string;
  subject: string;
  message: string;
  email: string | null;
  status: string;
  priority: string;
  createdAt: string;
  updatedAt: string;
  replies: {
    id: string;
    actor: string;
    actorType: 'customer' | 'staff';
    message: string;
    createdAt: string;
  }[];
};

/** The four kinds POST /api/support/tickets accepts, in words a person would use. */
const issueTypes = [
  { id: 'bug', label: 'Something is broken' },
  { id: 'feature', label: 'An idea' },
  { id: 'complaint', label: 'A complaint' },
  { id: 'other', label: 'Something else' },
];

const TYPE_LABEL: Record<string, string> = Object.fromEntries(issueTypes.map((t) => [t.id, t.label]));

/** lib/server/support.ts SupportTicketStatus, said plainly. */
const STATUS: Record<string, { label: string; pill: string }> = {
  OPEN: { label: 'Waiting for Splashz', pill: 'jd-pill-wait' },
  IN_REVIEW: { label: 'Splashz is looking', pill: 'jd-pill-info' },
  REPLIED: { label: 'Splashz replied', pill: 'jd-pill-ok' },
  CLOSED: { label: 'Closed', pill: 'jd-pill-off' },
};

export type CommonQuestion = { question: string; answer: string; link?: { href: string; label: string } };

/**
 * Support (the sidebar's Support link): raise a ticket with Splashz staff and
 * follow its thread, or write to the support address. The ticket goes to the
 * staff console through /api/support/tickets, and the workspace's own tickets
 * and replies are read back from there, so a reload loses nothing. The common
 * questions are the help sheet's (content/help.ts), filled on the server.
 */
export default function SupportDesk({ faqs }: { faqs: CommonQuestion[] }) {
  const [type, setType] = useState('bug');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [replyMessage, setReplyMessage] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [listError, setListError] = useState(false);

  const loadTickets = useCallback(async () => {
    try {
      const response = await fetch('/api/support/tickets', { cache: 'no-store' });
      const body = await response.json() as { tickets?: SupportTicket[] };
      if (!response.ok || !body.tickets) throw new Error('not listed');
      setTickets(body.tickets);
      setListError(false);
    } catch {
      setListError(true);
    }
  }, []);

  useEffect(() => {
    // After the first paint: the server has no session storage to read.
    const timer = window.setTimeout(() => {
      // A ticket Zeke filled in. The person reads it and presses send.
      const draft = takeSupportDraft();
      if (draft) {
        setType('other');
        setSubject(draft.subject);
        setMessage(draft.message);
      }
      void loadTickets();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadTickets]);

  async function submit() {
    if (!subject.trim() || !message.trim()) {
      toast.error('Add a subject and a message, then send.');
      return;
    }

    setSending(true);
    try {
      const response = await fetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, subject, message, email }),
      });

      const body = await response.json() as { ticket?: SupportTicket; error?: string };

      if (!response.ok || !body.ticket) {
        throw new Error(body.error ?? 'Your ticket was not sent. Try again.');
      }

      setTicket(body.ticket);
      void loadTickets();
      toast.success('Ticket sent to Splashz support.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Your ticket was not sent. Try again.');
    } finally {
      setSending(false);
    }
  }

  async function refreshTicket() {
    if (!ticket) return;

    setRefreshing(true);
    try {
      const response = await fetch(`/api/support/tickets/${ticket.id}`, { cache: 'no-store' });
      const body = await response.json() as { ticket?: SupportTicket; error?: string };

      if (!response.ok || !body.ticket) {
        throw new Error(body.error ?? 'The thread could not be refreshed.');
      }

      setTicket(body.ticket);
      void loadTickets();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The thread could not be refreshed.');
    } finally {
      setRefreshing(false);
    }
  }

  async function sendFollowUp() {
    if (!ticket || !replyMessage.trim()) {
      toast.error('Write a message before sending.');
      return;
    }

    setSendingReply(true);

    try {
      const response = await fetch(`/api/support/tickets/${ticket.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: replyMessage, email }),
      });
      const body = await response.json() as { ticket?: SupportTicket; error?: string };

      if (!response.ok || !body.ticket) {
        throw new Error(body.error ?? 'Your message was not sent. Try again.');
      }

      setTicket(body.ticket);
      setReplyMessage('');
      void loadTickets();
      toast.success('Message sent to Splashz support.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Your message was not sent. Try again.');
    } finally {
      setSendingReply(false);
    }
  }

  function reset() {
    setType('bug');
    setSubject('');
    setMessage('');
    setEmail('');
    setTicket(null);
    setReplyMessage('');
  }

  const status = ticket ? STATUS[ticket.status] ?? { label: ticket.status, pill: 'jd-pill-off' } : null;

  return (
    <div className="jd-sp mx-auto w-full max-w-7xl space-y-5">
      <header className="jd-sp-head">
        <h1 className="dash-title">Support</h1>
        <p className="dash-page-desc">Tell Splashz staff what happened. Your ticket and every reply stay here.</p>
      </header>

      <div className="jd-sp-grid">
        <div className="min-w-0 space-y-5">
        {ticket ? (
          <section className="dash-block jd-sp-card" aria-labelledby="sp-ticket-title">
            <div className="jd-sp-row">
              <div className="min-w-0">
                <h2 id="sp-ticket-title" className="jd-sp-h2">{ticket.subject}</h2>
                <p className="jd-sp-sub">{TYPE_LABEL[ticket.type] ?? ticket.type}. Sent <LocalTime value={ticket.createdAt} />.</p>
              </div>
              {status ? <span className={`jd-pill ${status.pill}`}>{status.label}</span> : null}
            </div>
            <p className="jd-sp-ref">Ticket <span className="jd-sp-mono">{ticket.id}</span></p>

            <ol className="jd-sp-thread" aria-label="Messages">
              <li className="is-you">
                <p className="jd-sp-who">You</p>
                <p className="jd-sp-msg">{ticket.message}</p>
              </li>
              {ticket.replies.map((reply) => (
                <li key={reply.id} className={reply.actorType === 'staff' ? 'is-staff' : 'is-you'}>
                  <p className="jd-sp-who">
                    {reply.actorType === 'staff' ? `Splashz support, ${reply.actor}` : 'You'}
                    <span><LocalTime value={reply.createdAt} /></span>
                  </p>
                  <p className="jd-sp-msg">{reply.message}</p>
                </li>
              ))}
            </ol>
            {ticket.replies.length === 0 ? <p className="jd-sp-sub" role="status">No reply yet. You can add more detail below.</p> : null}

            <label className="jd-sp-field">
              <span>Add a message</span>
              <textarea value={replyMessage} onChange={(event) => setReplyMessage(event.target.value)} rows={3} className="jd-sp-input jd-sp-area" placeholder="Anything that helps Splashz support find it" />
            </label>

            <div className="jd-sp-actions">
              <button type="button" onClick={reset} className="dash-btn dash-btn-ghost jd-sp-btn">New ticket</button>
              <span className="jd-sp-actions-end">
                <button type="button" onClick={() => void refreshTicket()} disabled={refreshing} className="dash-btn dash-btn-ghost jd-sp-btn">
                  <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Check for replies
                </button>
                <button type="button" disabled={sendingReply} onClick={() => void sendFollowUp()} className="dash-btn dash-btn-gold jd-sp-btn">
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {sendingReply ? 'Sending…' : 'Send message'}
                </button>
              </span>
            </div>
          </section>
        ) : (
          <section className="dash-block jd-sp-card" aria-labelledby="sp-new-title">
            <h2 id="sp-new-title" className="jd-sp-h2">Raise a ticket</h2>

            <div role="group" aria-label="What is it about?" className="jd-sp-seg">
              {issueTypes.map(({ id, label }) => (
                <button key={id} type="button" aria-pressed={type === id} onClick={() => setType(id)} className="jd-sp-seg-btn">
                  {label}
                </button>
              ))}
            </div>

            <div className="jd-sp-two">
              <label className="jd-sp-field">
                <span>Subject</span>
                <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="A payout is still processing" className="jd-sp-input" />
              </label>
              <label className="jd-sp-field">
                <span>Email for replies (optional)</span>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" className="jd-sp-input" />
              </label>
            </div>

            <label className="jd-sp-field">
              <span>Message</span>
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What happened, when, and the payment or invoice it concerns" rows={5} className="jd-sp-input jd-sp-area" />
            </label>

            <div className="jd-sp-actions">
              <p className="jd-sp-sub">Do not include passwords, sign-in codes or wallet keys. Splashz never asks for them.</p>
              <button type="button" onClick={() => void submit()} disabled={sending} className="dash-btn dash-btn-gold jd-sp-btn">
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                {sending ? 'Sending…' : 'Send ticket'}
              </button>
            </div>
          </section>
        )}

        <section className="dash-block jd-sp-card" aria-labelledby="sp-list-title">
          <h2 id="sp-list-title" className="jd-sp-h2 is-small">Your tickets</h2>
          {listError ? (
            <div className="jd-sp-row" role="alert">
              <p className="jd-sp-sub">Your tickets could not be loaded.</p>
              <button type="button" onClick={() => void loadTickets()} className="dash-btn dash-btn-ghost jd-sp-btn">Try again</button>
            </div>
          ) : tickets.length === 0 ? (
            <p className="jd-sp-sub">No tickets yet. The ones you send stay here with their replies.</p>
          ) : (
            <ul className="space-y-2">
              {tickets.map((item) => {
                const state = STATUS[item.status] ?? { label: item.status, pill: 'jd-pill-off' };
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={ticket?.id === item.id}
                      onClick={() => { setTicket(item); setReplyMessage(''); }}
                      className="jd-sp-seg-btn flex w-full flex-wrap items-center justify-between gap-2 text-left"
                    >
                      <span className="min-w-0 break-words">{item.subject}</span>
                      <span className={`jd-pill ${state.pill}`}>{state.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        </div>

        <aside className="dash-block jd-sp-card" aria-labelledby="sp-other-title">
          <h2 id="sp-other-title" className="jd-sp-h2 is-small">Other ways to reach us</h2>
          <a href={`mailto:${BRAND.supportEmail}`} className="jd-sp-mail">
            <Mail className="h-4 w-4" aria-hidden="true" />
            <span className="min-w-0 break-all">{BRAND.supportEmail}</span>
          </a>

          <h2 className="jd-sp-h2 is-small">Common questions</h2>
          <div className="jd-sp-faq">
            {faqs.map((item) => (
              <details key={item.question}>
                <summary>{item.question}</summary>
                <p>
                  {item.answer}
                  {item.link ? <> <Link href={item.link.href} className="underline">{item.link.label}</Link></> : null}
                </p>
              </details>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
