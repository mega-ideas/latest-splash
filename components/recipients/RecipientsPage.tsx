'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CircleAlert, CircleCheck, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';

import { useExchangeOpen, useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { call, errorText } from '@/components/transfer/api';
import { useLoad } from '@/components/wallet/parts';
import type { Overview } from '@/components/wallet/types';
import { actionsFor, buildEntries, filterEntries, policyHolds, type BankAccount, type Entry, type RecipientKind } from '@/lib/recipients-page/view';
import { settingsWallet } from '@/lib/settings-page/wallet-gate';
import { friendlyError, SIGN_IN_HREF, SIGNED_OUT_TEXT } from '@/lib/ui/friendly-error';
import type { ClientRecipient } from '@/lib/recipients-page/wire';
import NewRecipient from './NewRecipient';
import RecipientCard, { countryName, initialsOf, pillClass, typeLabel, type PaidRow, type Payments } from './RecipientCard';

type Loaded = { saved: ClientRecipient[]; beneficiaries: BankAccount[]; transfers: PaidRow[]; paidOk: boolean };
type View = { at: 'list' } | { at: 'add' } | { at: 'open'; key: string; startWith: 'remove' | null };
type Filter = 'all' | 'splash' | 'exchange' | 'wallet' | 'bank';

const keyOf = (e: Pick<Entry, 'source' | 'id'>) => `${e.source}-${e.id}`;
const KINDS: Record<Exclude<Filter, 'all'>, RecipientKind[]> = { splash: ['splash_business'], exchange: ['exchange'], wallet: ['self_custody', 'cross_chain'], bank: ['bank'] };

/**
 * The payments made to one recipient. The payments list names its payee, not
 * the record, so a wallet is matched by name and shortened address, and a
 * business on Splash by the name and wallet of the payment its row came from.
 */
function paymentsTo(entry: Entry, data: Loaded): Payments {
  if (!data.paidOk) return null;
  const name = entry.name.trim().toLowerCase();
  if (entry.kind === 'splash_business') {
    const from = data.transfers.find((t) => t.id === entry.id);
    const masked = (from?.payeeMasked ?? '').toLowerCase();
    return data.transfers.filter((t) => t.payeeKind === 'splash_business' && t.payeeName.trim().toLowerCase() === name && (t.payeeMasked ?? '').toLowerCase() === masked);
  }
  if (entry.kind === 'bank' || !entry.masked) return [];
  return data.transfers.filter((t) => t.payeeKind === entry.kind && t.payeeName.trim().toLowerCase() === name && (t.payeeMasked ?? '').toLowerCase() === entry.masked.toLowerCase());
}

/**
 * Recipients (v2 brief 5.9; Jade handoff 19 Dec 2026): everyone this business
 * pays, by type, with where each one stands before it can be paid. A bank
 * account is verified with the bank; a self-custody wallet is proven by the
 * supplier; an exchange account and an address on another chain are screened
 * and approved by an owner; a business on Splash is found by name. Nothing here
 * pays anyone: that is Transfer's.
 *
 * Every list is the signed-in person's own business, read from the session.
 */
export default function RecipientsPage() {
  const overview = useLoad<Overview>('/api/wallet/overview', 'Your role could not be read.');
  const scope = useLaunchScope();
  const bankOpen = scope !== 'stablecoin';
  const exchangeOpen = useExchangeOpen();
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<View>({ at: 'list' });
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    // A viewer may not read payouts or the payments list; their own page is the saved recipients only.
    const [saved, banks, paid] = await Promise.all([
      call<ClientRecipient[]>('/api/recipients'),
      call<{ beneficiaries?: BankAccount[] }>('/api/wallet/payouts/beneficiaries'),
      call<{ transfers?: PaidRow[] }>('/api/wallet/transfers'),
    ]);
    if (!saved.ok || !Array.isArray(saved.body)) {
      setProblem(friendlyError(errorText(saved, 'Your recipients could not be loaded.'), saved));
      return;
    }
    setProblem(null);
    setData({ saved: saved.body, beneficiaries: banks.ok ? banks.body?.beneficiaries ?? [] : [], transfers: paid.ok ? paid.body?.transfers ?? [] : [], paidOk: paid.ok });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when the answers arrive
    void load();
  }, [load]);

  const role = overview.data?.role ?? 'VIEWER';
  // The spending policy is on the chain: taking a wallet off this list does not take it off the policy. An owner reads the policy to say so.
  const hasWallet = settingsWallet(overview.data?.walletState).manage;
  const policy = useLoad<{ policy: { recipients: Array<{ address: string }> } | null }>(role === 'OWNER' && hasWallet ? '/api/wallet/spending-rules' : null, 'The spending policy could not be read.');
  const onPolicyOf = (address: string): boolean | null => {
    if (role !== 'OWNER' || !hasWallet || address === '') return false;
    if (policy.loading || policy.error || !policy.data) return null;
    return policyHolds(policy.data.policy, address);
  };
  const entries = useMemo(() => (data ? buildEntries(data) : []), [data]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byName = new Set(filterEntries(entries, { kind: 'all', query }).map(keyOf));
    return entries.filter((e) => (filter === 'all' || KINDS[filter].includes(e.kind)) && (byName.has(keyOf(e)) || (q !== '' && e.country !== '' && (countryName(e.country).toLowerCase().includes(q) || e.country.toLowerCase() === q))));
  }, [entries, filter, query]);
  const canAdd = role === 'OWNER' || role === 'MAKER' || role === 'APPROVER';

  const filters: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'splash', label: 'Splashz business' },
    ...(bankOpen || exchangeOpen ? [{ id: 'exchange' as const, label: 'Exchange' }] : []),
    { id: 'wallet', label: 'Wallet' },
    ...(bankOpen ? [{ id: 'bank' as const, label: 'Bank' }] : []),
  ];

  const toList = () => {
    setView({ at: 'list' });
    window.scrollTo({ top: 0 });
  };
  const open = view.at === 'open' ? entries.find((e) => keyOf(e) === view.key) ?? null : null;

  let body;
  if (view.at === 'add') {
    body = (
      <NewRecipient
        bankOpen={bankOpen}
        exchangeOpen={exchangeOpen}
        onClose={toList}
        onSaved={() => void load()}
        onOpen={(id) => setView({ at: 'open', key: `saved-${id}`, startWith: null })}
      />
    );
  } else if (view.at === 'open' && open && data) {
    body = (
      <RecipientCard
        key={`${view.key}-${view.startWith ?? ''}`}
        entry={open}
        role={role}
        onPolicy={onPolicyOf(open.address)}
        payments={paymentsTo(open, data)}
        startWith={view.startWith}
        onBack={toList}
        onChanged={() => {
          void load();
          policy.reload();
        }}
        onRemoved={(name) => {
          setNotice(`${name} was deleted. Payments you have already made stay in History.`);
          toList();
          void load();
          policy.reload();
        }}
      />
    );
  } else {
    body = (
      <section className="dash-block jd-rc-card" aria-label="Recipients">
        {notice ? (
          <p role="status" className="jd-rc-status">
            <CircleCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{notice}</span>
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Type of recipient" className="jd-rc-seg">
            {filters.map((f) => {
              const on = filter === f.id;
              return (
                <button key={f.id} type="button" aria-pressed={on} onClick={() => setFilter(f.id)} className="jd-rc-seg-btn min-h-11">
                  {f.label}
                </button>
              );
            })}
          </div>
          {canAdd ? (
            <button type="button" onClick={() => { setNotice(null); setView({ at: 'add' }); }} className="dash-btn dash-btn-gold jd-rc-add">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add recipient
            </button>
          ) : null}
        </div>

        <label className="jd-rc-search">
          <span className="sr-only">Search recipients by name, country or address</span>
          <Search aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, country or address" className="jd-rc-input" />
        </label>

        {problem ? (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="jd-rc-error-box">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {problem}
            </p>
            {problem === SIGNED_OUT_TEXT ? (
              <Link href={SIGN_IN_HREF} className="dash-btn jd-rc-btn">Sign in again</Link>
            ) : (
              <button type="button" onClick={() => void load()} className="dash-btn dash-btn-ghost jd-rc-btn">
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Try again
              </button>
            )}
          </div>
        ) : !data ? (
          <p role="status" className="jd-rc-empty text-[14px] text-[var(--jd-sub)]">Reading your recipients…</p>
        ) : shown.length === 0 ? (
          <div className="jd-rc-empty" role="status">
            <b>{entries.length === 0 ? 'No recipients yet' : 'No recipient matches'}</b>
            <p>
              {entries.length === 0
                ? canAdd
                  ? 'Add your first supplier. Each one is checked before it can be paid.'
                  : 'An owner or a staff member saves the business’s recipients.'
                : 'Try another type or a shorter search.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="jd-rc-table">
              <thead>
                <tr>
                  <th scope="col">Recipient</th>
                  <th scope="col">Type</th>
                  <th scope="col">Country</th>
                  <th scope="col">Address</th>
                  <th scope="col">Check</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => {
                  const key = keyOf(entry);
                  const canRemove = actionsFor(entry, role).includes('remove');
                  return (
                    <tr key={key}>
                      <td>
                        <span className="flex items-center gap-2.5">
                          <span className="jd-rc-ini" aria-hidden="true">{initialsOf(entry.name)}</span>
                          <span className="jd-rc-name">{entry.name}</span>
                        </span>
                      </td>
                      <td className="is-tight">{typeLabel(entry)}</td>
                      <td className="is-tight">{entry.country ? countryName(entry.country) : '—'}</td>
                      <td>{entry.masked ? <span className="jd-rc-mono">{entry.masked}</span> : <span className="whitespace-nowrap text-[var(--jd-sub)]">Found by name</span>}</td>
                      <td><span className={pillClass(entry.state.tone)}>{entry.state.label}</span></td>
                      <td>
                        <span className="flex items-center justify-end gap-2.5">
                          <button type="button" onClick={() => setView({ at: 'open', key, startWith: null })} className="jd-rc-open" aria-label={`Open ${entry.name}`}>Open</button>
                          {canRemove ? (
                            <button type="button" onClick={() => setView({ at: 'open', key, startWith: 'remove' })} className="jd-rc-trash" aria-label={`Delete ${entry.name}`} title={`Delete ${entry.name}`}>
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5">
      <header className="jd-rc-head">
        <h1 className="dash-title">Recipients</h1>
        <p className="dash-page-desc">Everyone you pay, checked before they are saved.</p>
      </header>
      {body}
    </div>
  );
}
