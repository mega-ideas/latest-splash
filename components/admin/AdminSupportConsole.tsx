'use client';

import { useMemo, useState } from 'react';
import AdminPageHead, { AdminFigures } from '@/components/admin/AdminPageHead';
import { BRAND } from '@/content/brand';
import { Headphones, Loader2, Mail, MessageSquareReply, Send } from 'lucide-react';
import { toast } from 'sonner';

import LocalTime from '@/components/LocalTime';
import type { SupportTicketRecord, SupportTicketStatus } from '@/lib/server/support';

type Props = {
  initialTickets: SupportTicketRecord[];
};

const statusLabels: Record<SupportTicketStatus, string> = {
  OPEN: 'Open',
  IN_REVIEW: 'In review',
  REPLIED: 'Replied',
  CLOSED: 'Closed',
};

function statusClass(status: SupportTicketStatus) {
  if (status === 'REPLIED' || status === 'CLOSED') return 'border-[var(--jd-line)] bg-[var(--jd-mint-bg)] text-[var(--jd-sub)]';
  if (status === 'IN_REVIEW') return 'border-[var(--warn)] bg-[var(--warn-bg)] text-[var(--warn-ink)]';
  return 'border-[var(--error)] bg-[var(--error-bg)] text-[var(--error)]';
}

export default function AdminSupportConsole({ initialTickets }: Props) {
  const [tickets, setTickets] = useState(initialTickets);
  const [selectedId, setSelectedId] = useState(initialTickets[0]?.id ?? '');
  const [replyMessage, setReplyMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const selected = useMemo(() => tickets.find((ticket) => ticket.id === selectedId) ?? tickets[0] ?? null, [selectedId, tickets]);

  async function refreshTickets() {
    setRefreshing(true);

    try {
      const response = await fetch('/api/admin/support', { cache: 'no-store' });
      const body = await response.json() as { tickets?: SupportTicketRecord[]; error?: string };

      if (!response.ok || !body.tickets) {
        throw new Error(body.error ?? 'Support inbox refresh failed');
      }

      setTickets(body.tickets);
      setSelectedId((current) => body.tickets?.some((ticket) => ticket.id === current) ? current : body.tickets?.[0]?.id ?? '');
      toast.success('Support inbox refreshed');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Support inbox refresh failed';
      toast.error(message);
    } finally {
      setRefreshing(false);
    }
  }

  async function updateTicket(status?: SupportTicketStatus) {
    if (!selected) return;
    setLoading(true);

    try {
      const response = await fetch(`/api/admin/support/${selected.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, replyMessage, assignedTo: BRAND.supportEmail }),
      });
      const body = await response.json() as { ticket?: SupportTicketRecord; error?: string };

      if (!response.ok || !body.ticket) {
        throw new Error(body.error ?? 'Ticket update failed');
      }

      const updatedTicket = body.ticket;
      setTickets((current) => current.map((ticket) => (ticket.id === updatedTicket.id ? updatedTicket : ticket)));
      setSelectedId(updatedTicket.id);
      setReplyMessage('');
      toast.success(status ? `Ticket marked ${String(statusLabels[status] ?? status).toLowerCase()}` : 'Reply saved');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ticket update failed';
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }

  const openCount = tickets.filter((ticket) => ticket.status === 'OPEN').length;
  const complaintCount = tickets.filter((ticket) => ticket.type === 'complaint').length;
  const repliedCount = tickets.filter((ticket) => ticket.status === 'REPLIED' || ticket.status === 'CLOSED').length;

  return (
    <div className="space-y-6">
      <AdminPageHead
        title="Feedback and complaints"
        aside={<AdminFigures items={[{ label: 'Open', value: openCount }, { label: 'Complaints', value: complaintCount }, { label: 'Handled', value: repliedCount }]} />}
      >
        Bugs, feature requests, complaints and questions that customers sent from their dashboard.
      </AdminPageHead>

      <section className="grid items-start gap-6 xl:grid-cols-[0.95fr_1.35fr]">
        <div className="dash-surface p-4">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Ticket inbox</h2>
            <button type="button" disabled={refreshing} onClick={() => void refreshTickets()} className="dash-btn dash-btn-ghost ja-btn-sm">
              {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Headphones className="h-4 w-4 text-[var(--jd-teal)]" />}
              Refresh
            </button>
          </div>
          <div className="space-y-3">
            {tickets.map((ticket) => (
              <button key={ticket.id} type="button" onClick={() => setSelectedId(ticket.id)} className={`w-full rounded-2xl border p-4 text-left transition ${selected?.id === ticket.id ? 'border-[var(--jd-teal)] bg-[var(--jd-mint-bg)]' : 'border-[var(--jd-line)] hover:border-[var(--jd-teal)]'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-bold text-[var(--jd-ink)]">{ticket.subject}</div>
                    <div className="mt-1 text-[13px] font-bold text-[var(--jd-sub)]">{plain(ticket.type)}, {ticket.priority.toLowerCase()} priority</div>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[13px] font-bold ${statusClass(ticket.status)}`}>{statusLabels[ticket.status]}</span>
                </div>
                <p className="mt-3 line-clamp-2 text-[13px] leading-5 text-[var(--jd-sub)]">{ticket.message}</p>
              </button>
            ))}
          </div>
        </div>

        {selected && (
          <div className="space-y-5">
            <section className="dash-surface p-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div>
                  <div className="text-[13px] font-bold text-[var(--jd-teal)]">{selected.id}</div>
                  <h2 className="mt-2 text-2xl font-black text-[var(--jd-ink)]">{selected.subject}</h2>
                  <p className="mt-1 text-sm text-[var(--jd-sub)]">{selected.email ?? 'No email supplied'} · <LocalTime value={selected.createdAt} /></p>
                </div>
                <span className={`self-start rounded-full border px-3 py-1 text-[13px] font-bold ${statusClass(selected.status)}`}>{statusLabels[selected.status]}</span>
              </div>

              <div className="mt-6 rounded-2xl bg-[var(--jd-mint-bg)] p-5 text-sm leading-6 text-[var(--jd-sub)]">{selected.message}</div>

              <div className="mt-5 grid gap-3 md:grid-cols-4">
                <Info label="Type" value={selected.type} />
                <Info label="Priority" value={plain(selected.priority)} />
                <Info label="Assigned" value={selected.assignedTo ?? 'Unassigned'} />
                <Info label="Replies" value={String(selected.replies.length)} />
              </div>
            </section>

            <section className="dash-surface p-5">
              <div className="mb-4 flex items-center gap-2 font-bold text-[var(--jd-ink)]"><MessageSquareReply className="h-5 w-5 text-[var(--jd-teal)]" /> Staff reply</div>
              <textarea value={replyMessage} onChange={(event) => setReplyMessage(event.target.value)} rows={6} aria-label="Reply to the customer" placeholder="Write a reply to the customer, or a note for the team" className="w-full resize-none rounded-xl border border-[var(--jd-sub)] bg-white px-4 py-3 text-sm outline-none focus:border-[var(--jd-teal)]" />
              <div className="mt-4 grid gap-2 sm:grid-cols-3">
                <button type="button" disabled={loading} onClick={() => void updateTicket('IN_REVIEW')} className="dash-btn dash-btn-ghost ja-btn-sm">Mark in review</button>
                <button type="button" disabled={loading || !replyMessage.trim()} onClick={() => void updateTicket('REPLIED')} className="dash-btn ja-btn-sm">
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Send reply
                </button>
                <button type="button" disabled={loading} onClick={() => void updateTicket('CLOSED')} className="dash-btn dash-btn-ghost ja-btn-sm">Close ticket</button>
              </div>
            </section>

            <section className="dash-surface p-5">
              <div className="mb-4 flex items-center gap-2 font-bold text-[var(--jd-ink)]"><Mail className="h-5 w-5 text-[var(--jd-teal)]" /> Reply history</div>
              <div className="space-y-3">
                {selected.replies.length === 0 && <div className="rounded-xl bg-[var(--jd-mint-bg)] p-4 text-sm text-[var(--jd-sub)]">No staff replies yet.</div>}
                {selected.replies.map((reply) => (
                  <div key={reply.id} className="rounded-xl bg-[var(--jd-mint-bg)] p-4 text-sm">
                    <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
                      <span className="font-bold text-[var(--jd-ink)]">{reply.actor}</span>
                      <span className="text-[13px] text-[var(--jd-sub)]"><LocalTime value={reply.createdAt} /></span>
                    </div>
                    <p className="mt-2 leading-6 text-[var(--jd-sub)]">{reply.message}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </section>
    </div>
  );
}

/** 'NORMAL' → 'Normal'. */
function plain(value: string) {
  const words = value.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[var(--jd-mint-bg)] p-3">
      <div className="text-[13px] font-bold text-[var(--jd-sub)]">{label}</div>
      <div className="mt-1 truncate text-sm font-bold capitalize text-[var(--jd-ink)]">{value}</div>
    </div>
  );
}
