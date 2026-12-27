'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import type { Prepared, WaitingBusiness } from '@/lib/server/governance-verify';

type Lists = { toSign: WaitingBusiness[]; toFinish: WaitingBusiness[]; unread: WaitingBusiness[]; from: string | null; problem: string | null };

async function call<T>(init?: RequestInit): Promise<T> {
  const response = await fetch('/api/admin/verify-accounts', { cache: 'no-store', ...init });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? 'That did not work. Try again.');
  return body;
}

const send = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/**
 * The last step for an approved business: its account marked verified on Sui.
 * The admin right is with Splashz's signers, so this page only makes the
 * transaction and later looks whether it is on the chain. It signs nothing.
 */
export default function AdminVerifyAccounts() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [made, setMade] = useState<Prepared | null>(null);
  const [busy, setBusy] = useState<'prepare' | 'check' | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await call<Lists>();
      setLists(next);
      setChosen((now) => now.filter((id) => next.toSign.some((b) => b.orgId === id)));
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The list could not be loaded.');
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function run(what: 'prepare' | 'check', work: () => Promise<void>) {
    setBusy(what);
    try {
      await work();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That did not work. Try again.');
    } finally {
      setBusy(null);
    }
  }

  const prepare = () => run('prepare', async () => setMade(await call<Prepared>(send({ action: 'prepare', orgIds: chosen }))));

  const check = () =>
    run('check', async () => {
      const { live, still } = await call<{ live: string[]; still: number }>(send({ action: 'check' }));
      if (live.length) toast.success(`${live.join(', ')} can move money now.`);
      else toast.message(still ? 'Not on Sui yet. Look again after the signers sent it.' : 'Nothing is waiting.');
      if (live.length) setMade(null);
      await load();
    });

  const nothing = lists && !lists.toSign.length && !lists.toFinish.length && !lists.unread.length;

  return (
    <section className="dash-surface mb-10 p-5" aria-labelledby="verify-accounts">
      <h2 id="verify-accounts" className="text-[19px] font-black text-[var(--jd-ink)]">Turn on approved accounts</h2>
      <p className="mb-3 max-w-[68ch] text-sm text-[var(--jd-sub)]">
        A business can move money once Splashz&apos;s signers mark its account as verified on Sui. This page makes the transaction for them to sign. It never signs or sends.
      </p>

      {problem && <p role="alert" className="font-bold text-[var(--error)]">{problem}</p>}
      {!lists && !problem && <p role="status" className="text-sm text-[var(--jd-sub)]">Loading…</p>}
      {lists?.problem && !nothing && <p role="alert" className="mb-3 text-sm font-bold text-[var(--error)] [overflow-wrap:anywhere]">{lists.problem}</p>}
      {nothing && <p className="text-sm text-[var(--jd-sub)]">No approved business is waiting.</p>}

      {lists && lists.toSign.length > 0 && (
        <fieldset className="mb-4">
          <legend className="mb-2 text-sm font-bold text-[var(--jd-ink)]">Waiting for the signers</legend>
          <ul className="space-y-2">
            {lists.toSign.map((b) => (
              <li key={b.orgId}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border-2 border-[var(--jd-line)] bg-white px-4 py-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-[var(--jd-teal)]"
                    checked={chosen.includes(b.orgId)}
                    onChange={(event) => {
                      setMade(null);
                      setChosen((now) => (event.target.checked ? [...now, b.orgId] : now.filter((id) => id !== b.orgId)));
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block font-bold text-[var(--jd-ink)]">{b.name}</span>
                    <span className="block font-mono text-xs text-[var(--jd-sub)] [overflow-wrap:anywhere]">{b.accountId}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {lists && lists.toFinish.length > 0 && (
        <p className="mb-3 text-sm text-[var(--jd-ink)]">Verified on Sui already: {lists.toFinish.map((b) => b.name).join(', ')}. Press the check button to turn them on.</p>
      )}
      {lists && lists.unread.length > 0 && (
        <p className="mb-3 text-sm text-[var(--jd-ink)]">Could not be read on Sui just now: {lists.unread.map((b) => b.name).join(', ')}.</p>
      )}

      {lists && !nothing && (
        <div className="flex flex-wrap gap-3">
          <button type="button" disabled={busy !== null || chosen.length === 0 || Boolean(lists.problem)} onClick={() => void prepare()} className="dash-btn dash-btn-gold">
            {busy === 'prepare' && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            Make it for signing
          </button>
          <button type="button" disabled={busy !== null} onClick={() => void check()} className="dash-btn dash-btn-ghost">
            {busy === 'check' && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            Check Sui and turn on
          </button>
        </div>
      )}

      {made && (
        <div className="mt-5 space-y-4 border-t border-[var(--jd-line)] pt-5">
          <p className="max-w-[68ch] text-sm text-[var(--jd-ink)]">
            For {made.businesses.map((b) => b.name).join(', ')}. Each signer checks on their own computer that the digest and the account numbers are the same as here, and only then signs.
            If the signing wallet&apos;s SUI is used before this is sent, make a new one.
          </p>
          <CopyLine label="Digest" value={made.digest} />
          <CopyLine label="Signing wallet" value={made.from} />
          <CopyLine label="Transaction (base64)" value={made.bytes} />
          <ol className="list-decimal space-y-3 pl-5 text-sm text-[var(--jd-ink)]">
            <Step what="Each signer reads it first." command="sui keytool decode-or-verify-tx --tx-bytes TRANSACTION" />
            <Step what="Each signer signs it with their own key." command="sui keytool sign --address YOUR_ADDRESS --data TRANSACTION" />
            <Step what="One person joins the signatures, in the same order as the keys." command="sui keytool multi-sig-combine-partial-sig --pks KEY_1 KEY_2 KEY_3 --weights 1 1 1 --threshold 2 --sigs SIGNATURE_A SIGNATURE_B" />
            <Step what="The same person sends it." command="sui client execute-signed-tx --tx-bytes TRANSACTION --signatures JOINED_SIGNATURE" />
          </ol>
          <p className="text-sm text-[var(--jd-sub)]">Then press Check Sui and turn on.</p>
        </div>
      )}
    </section>
  );
}

function Step({ what, command }: { what: string; command: string }) {
  return (
    <li>
      {what}
      <code className="mt-1 block rounded-lg bg-[var(--jd-mint-bg)] px-3 py-2 font-mono text-xs [overflow-wrap:anywhere]">{command}</code>
    </li>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="mb-1 text-sm font-bold text-[var(--jd-ink)]">{label}</p>
      <div className="flex items-start gap-2">
        <code className="max-h-28 min-w-0 flex-1 overflow-auto rounded-lg border border-[var(--jd-line)] bg-white px-3 py-2 font-mono text-xs text-[var(--jd-ink)] [overflow-wrap:anywhere]" tabIndex={0} aria-label={label}>{value}</code>
        <button
          type="button"
          className="dash-btn dash-btn-ghost ja-btn-sm shrink-0"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() => {
            void navigator.clipboard.writeText(value).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              },
              () => toast.error('Could not copy. Select the text instead.'),
            );
          }}
        >
          {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}
