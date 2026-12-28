'use client';

import { useState } from 'react';
import { Fingerprint, Landmark, Plus, RefreshCw } from 'lucide-react';

import AddPersonForm from '@/components/team/AddPersonForm';
import ExchangeNames from '@/components/team/ExchangeNames';
import FewApprovers from '@/components/team/FewApprovers';
import FinanceLeadNote from '@/components/team/FinanceLeadNote';
import LeaveRequests from '@/components/team/LeaveRequests';
import LeaveSection from '@/components/team/LeaveSection';
import MemberDialog from '@/components/team/MemberDialog';
import OpenInvitations from '@/components/team/OpenInvitations';
import OwnTitle from '@/components/team/OwnTitle';
import TeamActivity from '@/components/team/TeamActivity';
import { PersonInCharge, type InCharge } from '@/components/wallet/Migration';
import { ADD_APPROVER_PATH } from '@/lib/approve/wait';
import { Card, Loading, Note } from '@/components/wallet/parts';
import { teamRows, type SpendWire } from '@/lib/team-rules/view';
import { EXISTING_MEMBERS_FUNDS_NOTE, FINANCE_LEAD_NAME, ROLE_NAME, ROLE_SENTENCE, rowControls, type TeamMemberWire, type TeamWire } from '@/lib/team/view';

type Load<T> = { data: T | null; loading: boolean; error: string | null };

/** The pill colour of each role: an owner holds a wallet key, the rest do not. */
const ROLE_PILL: Record<TeamMemberWire['role'], string> = { admin: 'jd-pill-ok', checker: 'jd-pill-info', maker: 'jd-pill-off', viewer: 'jd-pill-off' };

/** The four roles, in the order of authority, for the cards under the table. */
const ROLE_ORDER: Array<TeamMemberWire['role']> = ['admin', 'checker', 'maker', 'viewer'];

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

/**
 * Team and roles (v2 brief 5.9, Sky's decision of 31 Oct; the 19 Dec handoff's
 * table): the business's owners run the team here. An owner adds a person,
 * changes their role, takes it away, chooses who may use Add funds and
 * Withdraw, and may name one Finance lead who can do the adding and changing
 * for viewers, staff and approvers. It is not a Splash support request any more.
 *
 * What each person is offered is lib/team/view.ts's rowControls, which mirrors
 * the server's rules (lib/server/team-admin.ts); the server decides.
 * Someone who manages nothing sees who they are, what they may do with Add
 * funds and Withdraw, and who to ask. The page reads the team once and gives it
 * here, so a change refreshes the whole page.
 */
export default function TeamCard({
  people,
  charge,
  spend,
  walletReady,
  onChanged,
}: {
  people: Load<TeamWire> & { reload: () => void };
  charge: Load<InCharge>;
  spend: SpendWire | null;
  walletReady: boolean;
  onChanged: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);

  // Waiting is not failing: with neither an answer nor an error yet, the card says it is reading, never an empty alert.
  if (people.loading || (!people.data && !people.error)) return <Card id="team" title="Team and roles"><Loading label="Reading your team…" /></Card>;
  if (!people.data) {
    // The server's own words ("Business authentication required") are not for a person: say what happened and what to do.
    return (
      <Card id="team" title="Team and roles">
        <div className="space-y-3">
          <Note tone="error">Your team could not be loaded, so nothing is shown here. Nothing was changed. Try again, or sign in again if it keeps happening.</Note>
          <button type="button" className="dash-btn dash-btn-ghost jd-st-cta" onClick={people.reload}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </button>
        </div>
      </Card>
    );
  }
  const { you, members, activity, invitations, leaveRequests, leave } = people.data;
  const manager = you.manager;
  const refresh = () => {
    people.reload();
    onChanged();
  };

  if (!manager) {
    return (
      <Card id="team" title="Team and roles">
        <div className="space-y-3">
          <Note>Your owners manage the team. Your own rule, if you have one, is under Spending rules.</Note>
          <p className="flex items-start gap-2 text-[15px] leading-6 text-[var(--jd-text)]">
            <Landmark className="mt-0.5 h-4 w-4 shrink-0 text-[var(--jd-teal)]" aria-hidden="true" />
            <span>
              {you.addFunds && you.withdraw
                ? 'You can add funds and withdraw to the business bank account.'
                : you.addFunds
                  ? 'You can add funds. You cannot withdraw. Ask an owner if you need to.'
                  : you.withdraw
                    ? 'You can withdraw to the business bank account. You cannot add funds. Ask an owner if you need to.'
                    : 'You cannot add funds or withdraw. An owner can turn either on for you.'}
            </span>
          </p>
          {charge.data && charge.data.personsInCharge.length > 0 ? <p className="text-[15px] text-[var(--jd-sub)]">In charge: {charge.data.personsInCharge.map((p) => p.title ? `${p.name} (${p.title})` : p.name).join(', ')}.</p> : null}
          <OwnTitle userId={you.userId} title={you.title} role={you.role} financeLead={false} onChanged={refresh} />
          <ExchangeNames userId={you.userId} owner={false} />
          <LeaveSection leave={leave} onChanged={refresh} />
        </div>
      </Card>
    );
  }

  const rows = teamRows(
    { members: members.map((m) => ({ userId: m.userId, name: m.name, role: m.role })), personsInCharge: charge.data?.personsInCharge ?? [], rules: spend?.rules ?? [] },
    new Date(),
  );
  const ruleOf = new Map(rows.map((r) => [r.userId, r]));
  const lead = members.find((m) => m.financeLead) ?? null;
  const picked = members.find((m) => m.userId === selected) ?? null;

  const access = (m: TeamMemberWire) =>
    m.role === 'viewer' ? null : m.addFunds && m.withdraw ? 'Can add funds and withdraw.' : m.addFunds ? 'Can add funds.' : m.withdraw ? 'Can withdraw.' : 'Cannot add funds or withdraw.';

  return (
    <Card
      id="team"
      title="Team and roles"
      aside={<a href={ADD_APPROVER_PATH} className="dash-btn dash-btn-gold jd-st-cta"><Plus className="h-4 w-4" aria-hidden="true" />Invite someone</a>}
    >
      <div className="space-y-4">
        <p className="jd-st-sub">
          {manager === 'owner'
            ? 'You run the team: invite people, choose their role and decide who can add funds and withdraw.'
            : `You are the ${FINANCE_LEAD_NAME}: you can add people and change or remove viewers, staff and approvers.`}
        </p>
        <details className="jd-st-more">
          <summary>More about this</summary>
          <p className="jd-st-sub">
          {manager === 'owner'
            ? 'You run the team. Invite people or add them directly, choose their role, decide who can add funds and withdraw, and answer requests to leave. Owners sign for the business wallet; staff pay within the rule they hold, approvers approve, and viewers read.'
            : `You are the ${FINANCE_LEAD_NAME}. You can invite or add people, and change or remove viewers, staff and approvers. Owners, the wallet’s signers, bank accounts and Add funds or Withdraw access stay with the owners, and so do the people an owner put in charge or gave that access.`}
          </p>
        </details>
        {manager === 'owner' ? <p className="jd-st-sub">{EXISTING_MEMBERS_FUNDS_NOTE}</p> : null}
        {manager === 'owner' ? <FewApprovers /> : null}

        <div className="jd-st-table-wrap">
          <table className="jd-st-table" aria-label="Team">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Role</th>
                <th scope="col">What they can do</th>
                <th scope="col"><span className="sr-only">Manage</span></th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const row = ruleOf.get(m.userId);
                const controls = rowControls({ manager, youUserId: you.userId }, m);
                const can = controls.roles.length > 0 || controls.remove || controls.access || controls.exchangeAlone || controls.financeLead !== null;
                return (
                  <tr key={m.userId}>
                    <th scope="row">
                      <span className="jd-st-person">
                        <span className="jd-st-ini" aria-hidden="true">{initialsOf(m.name)}</span>
                        <span className="min-w-0">
                          <span className="block break-words font-bold">
                            {m.name}
                            {m.title ? <span className="font-normal"> ({m.title})</span> : null}
                            {m.userId === you.userId ? <span className="font-normal"> (you)</span> : null}
                          </span>
                          <span className="jd-st-email">{m.email}</span>
                        </span>
                      </span>
                    </th>
                    <td>
                      <span className="jd-st-pills">
                        <span className={`jd-pill ${ROLE_PILL[m.role]}`}>{ROLE_NAME[m.role]}</span>
                        {m.financeLead ? <span className="jd-pill jd-pill-wait">{FINANCE_LEAD_NAME}</span> : null}
                        {m.inCharge ? <span className="jd-pill jd-pill-info"><Fingerprint className="h-3 w-3" aria-hidden="true" />In charge</span> : null}
                      </span>
                    </td>
                    <td className="jd-st-can">
                      {access(m)}{' '}
                      {m.payExchangeAlone ? 'Can pay exchange accounts alone, inside their rule. ' : ''}
                      {walletReady && row?.rule ? `Up to ${row.rule.perPayment} a payment. ${row.rule.state.label}.` : walletReady && row?.canHaveRule ? 'No rule: each payment goes to the owners.' : m.role === 'admin' ? 'Signs for the business wallet once added as a signer.' : m.role === 'viewer' ? 'Reads only.' : ''}
                      {manager === 'finance_lead' && !can && m.userId !== you.userId && m.role !== 'admin' ? ' An owner changes or removes this person.' : ''}
                    </td>
                    <td className="is-end">
                      {can ? (
                        <button type="button" className="jd-st-link" onClick={() => setSelected(m.userId)} aria-label={`Manage ${m.name}`}>Manage</button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <ul className="jd-st-roles" aria-label="What each role can do">
          {ROLE_ORDER.map((role) => (
            <li key={role}>
              <b>{ROLE_NAME[role]}</b>
              <span>{ROLE_SENTENCE[role]}</span>
            </li>
          ))}
        </ul>

        <OwnTitle userId={you.userId} title={you.title} role={you.role} financeLead={manager === 'finance_lead'} onChanged={refresh} />
        <ExchangeNames userId={you.userId} owner={manager === 'owner'} />

        <div id="add-person" className="scroll-mt-24">
          <AddPersonForm manager={manager} onChanged={refresh} />
        </div>

        <OpenInvitations invitations={invitations} onChanged={refresh} />

        <LeaveRequests requests={leaveRequests} manager={manager} onChanged={refresh} />

        <FinanceLeadNote leadName={lead?.name ?? null} />

        {manager === 'owner' && walletReady && charge.data ? <PersonInCharge given={charge.data} onChanged={refresh} /> : null}

        <section aria-labelledby="team-activity" className="space-y-1">
          <h3 id="team-activity" className="text-[15px] font-extrabold text-[var(--jd-ink)]">Recent changes</h3>
          <TeamActivity activity={activity} />
        </section>

        <LeaveSection leave={leave} onChanged={refresh} />
      </div>

      <MemberDialog key={picked?.userId ?? 'none'} member={picked} manager={manager} youUserId={you.userId} onClose={() => setSelected(null)} onChanged={refresh} />
    </Card>
  );
}
