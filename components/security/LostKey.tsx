'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { KeyRound, Smartphone } from 'lucide-react';

import ComesBack from '@/components/auth/ComesBack';
import LocalTime from '@/components/LocalTime';
import { call, errorText } from '@/components/transfer/api';
import type { SignLabels } from '@/components/transfer/SignPanel';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import { Loading, Note, Pill, Stepper, useLoad } from '@/components/wallet/parts';
import { PasskeyConfirm, signErrorText, usePasskeyConfirm } from '@/components/wallet/PasskeyConfirm';
import { InlineRequest } from '@/components/wallet/WalletSignPanel';
import { useKeys } from '@/components/wallet/keys/useKeys';
import { onPhone } from '@/lib/auth/this-device';
import { securityChanged } from '@/lib/security/use-security';
import type { LostKeyPage, LostKeyWire } from '@/lib/server/lost-key';
import { KEYS_HREF, LOST_NOTE_MAX, LOST_REASONS } from '@/lib/wallet/lost-key-words';
import { makeKey, signTextWith, type MadeKey } from '@/lib/wallet/other-key';

const URL = '/api/wallet/lost-key';
const STEPS = ['We check it is you', 'Someone says yes', 'Your new key', 'Into the wallet'];
const AT: Record<LostKeyWire['status'], number> = { checking: 0, approving: 1, ready: 2, changing: 3, done: 4, refused: 0, cancelled: 0 };

const ROTATE: SignLabels = { working: 'Sending the change', done: 'Signed', doneNote: 'The new keys confirm it next, right here.', deadNote: 'Nothing was changed. Open the change again.', restart: 'Open it again' };
const CONFIRM: SignLabels = { working: 'Sending the change', done: 'The new key is in', doneNote: 'The lost key is out of your wallet and signs nothing.', deadNote: 'Nothing was changed. Open the change again.', restart: 'Open it again' };
const MOVE: SignLabels = { working: 'Moving the money', done: 'The money has moved', doneNote: 'Everything is in your wallet at its new address.', deadNote: 'Nothing was moved. It opens again on the Wallet page.', restart: 'Look again' };

/** Three times a minute, and at once when the person comes back to the tab: well inside the hourly limit on wallet reads (lib/server/rate-limit.ts), which every page of theirs shares. */
const LOOK_AGAIN_MS = 20_000;

const NOT_OWNER = 'not-owner';
const NO_WALLET = 'no-wallet';
/** A business that has not opened its account on Sui yet (409): it has no wallet, so nothing can be locked. */
const NOTHING_YET: LostKeyPage = { you: 'no_wallet', requests: [], owners: [], holder: null, change: null, rpId: '', email: '', last: null };
const explain = (status: number, text: string) => (status === 403 ? NOT_OWNER : status === 409 ? NO_WALLET : text || 'This page could not be read just now.');

/**
 * An owner's lost key (lib/server/lost-key.ts): the one who lost it says so and
 * makes a new one here, and the other owners say yes, stop it and sign here.
 * Everything is on this one page, so nobody has to look for the next step.
 */
export default function LostKey() {
  const page = useLoad<LostKeyPage>(URL, 'This page could not be read just now.', explain);
  const { reload } = page;
  // One refresh that fails must not take the page away: a key may be half made on it, with 30 minutes to finish.
  const [kept, setKept] = useState<LostKeyPage | null>(null);
  if (page.data && page.data !== kept) setKept(page.data);
  const shown = page.data ?? kept;
  const waiting = (shown?.requests.length ?? 0) > 0;
  useEffect(() => {
    if (!waiting) return;
    // Somebody else's yes shows without a reload. A tab in the background does not ask, and asks when it is back in front.
    const look = () => {
      if (!document.hidden) reload();
    };
    const timer = window.setInterval(look, LOOK_AGAIN_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [waiting, reload]);

  if (page.loading && !shown) return <Card><Loading label="Reading your wallet’s keys…" /></Card>;
  if (!shown && page.error === NO_WALLET) return <Start p={NOTHING_YET} onChanged={reload} />;
  if (!shown) {
    return (
      <Card>
        {page.error === NOT_OWNER ? (
          <Note>Only owners sign for the business wallet, so there is no key of yours in it. Lost your own passkey? Set up a new one in <Go href="/dashboard/settings/security#passkey">Security</Go>.</Note>
        ) : (
          <div className="space-y-3">
            <Note tone="error">{page.error}</Note>
            <button type="button" className="jw-btn jw-btn-quiet" onClick={reload}>Try again</button>
          </div>
        )}
      </Card>
    );
  }
  const changed = () => {
    reload();
    securityChanged();
  };
  const p = shown;
  const mine = p.requests.find((r) => r.mine) ?? null;
  const others = p.requests.filter((r) => !r.mine);
  return (
    <>
      {others.map((r) => <Other key={r.id} r={r} change={p.change} onChanged={changed} />)}
      {mine ? <Mine r={mine} p={p} onChanged={changed} /> : null}
      {p.last && !mine ? <Ended status={p.last.status} /> : null}
      {p.requests.length === 0 && p.change?.purpose === 'rotation_transfer' ? (
        <Card title="Last step: move the money">
          <p className="jd-sec-text">Your wallet has a new address. The keys of the old wallet sign once more, and everything in it moves over.</p>
          <InlineRequest key={p.change.id} id={p.change.id} labels={MOVE} onExecuted={changed} onRestart={changed} />
        </Card>
      ) : null}
      {/* Somebody who came to answer a colleague, or who is done, is not met by a form. */}
      {mine ? null : others.length > 0 || p.last?.status === 'done' ? <Folded><Start p={p} onChanged={changed} /></Folded> : <Start p={p} onChanged={changed} />}
    </>
  );
}

function Card({ title, aside, children }: { title?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="dash-block jd-sec-card space-y-4" aria-label={title}>
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="jd-sec-h2">{title}</h2>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function Ended({ status }: { status: NonNullable<LostKeyPage['last']>['status'] }) {
  if (status === 'done') return <Card title="Your new key is in"><p className="jd-sec-text">The lost one is out of your wallet and signs nothing. Your wallet has a new address, so tell anyone who pays you straight to it.</p><p className="jd-sec-text">Does your business have a receiving account? It has its own keys. Change yours there too, on the <Go href="/dashboard/wallet">Wallet page</Go>.</p></Card>;
  if (status === 'refused') return <Card title="Your last request was closed"><p className="jd-sec-text">We could not make sure it was you. Nothing changed. Write to <Go href="/dashboard/support">Support</Go> if it was, or ask again below.</p></Card>;
  return null;
}

function Folded({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return open ? <>{children}</> : <button type="button" className="jw-link self-start" onClick={() => setOpen(true)}>My own key is lost</button>;
}

const Go = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="font-bold text-[var(--jd-ink)] underline underline-offset-2">{children}</Link>;
const Until = ({ at }: { at: string }) => <LocalTime value={at} format="time" options={{ timeStyle: 'short' }} />;

// ─── Nothing open for this person ───────────────────────────────────────────

function Start({ p, onChanged }: { p: LostKeyPage; onChanged: () => void }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function report() {
    setBusy(true);
    setError(null);
    const answer = await call(URL, { body: { reason, note } });
    setBusy(false);
    if (!answer.ok) {
      setError(errorText(answer, 'That was not sent. Try again.'));
      return;
    }
    onChanged();
  }

  return (
    <>
      <Card title="Look for it first">
        <p className="jd-sec-text">A passkey saved to your Google, Apple or Microsoft account, or to a password manager, comes back. Sign in to that account on the device you use now, then try your passkey on Splashz again. If it works, you are done.</p>
      </Card>

      {p.you === 'no_wallet' || p.you === 'not_a_signer' ? (
        <Card title="It is gone">
          <p className="jd-sec-text">
            {p.you === 'no_wallet' ? 'Your business has no wallet yet, so nothing is locked.' : 'Your key is not in the business wallet, so nothing is locked.'} Remove the old passkey in <Go href="/dashboard/settings/security#passkey">Security</Go> and set up a new one.
          </p>
        </Card>
      ) : p.you === 'not_replaceable' ? (
        <Card title="It is gone">
          <p className="jd-sec-text">The keys that are left are not enough to put a new one in. Splashz holds no key of yours, so we cannot open the wallet for you.</p>
          <p className="jd-sec-text">Do not delete any passkey. Write to <Go href="/dashboard/support">Support</Go> now, and we look for it together.</p>
          <p className="jd-sec-text">Not lost yet? Make the missing keys today in <Go href={KEYS_HREF}>Security</Go>.</p>
        </Card>
      ) : (
        <Card title="It is gone">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason && !busy) void report();
            }}
          >
            <fieldset className="space-y-1">
              <legend className="mb-1 text-base font-extrabold text-[var(--jd-ink)]">What happened?</legend>
              {LOST_REASONS.map((r) => (
                <label key={r.code} className="flex min-h-11 cursor-pointer items-center gap-3 text-base text-[var(--jd-ink)]">
                  <input type="radio" name="lost-reason" value={r.code} checked={reason === r.code} onChange={() => setReason(r.code)} className="h-5 w-5 shrink-0 accent-[var(--jd-teal)]" />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <div className="space-y-1.5">
              <label htmlFor="lost-note" className="text-base font-extrabold text-[var(--jd-ink)]">Anything we should know? <span className="font-medium text-[var(--jd-sub)]">You can leave this empty.</span></label>
              <textarea id="lost-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={LOST_NOTE_MAX} rows={3} className="w-full rounded-xl border-2 border-[var(--ink-faint)] bg-white px-3 py-2 text-base leading-6 text-[var(--jd-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--jd-teal)]" />
            </div>
            <Note tone="warn">When you send this, that key stops signing on Splashz at once, and every owner gets a message.</Note>
            <div aria-live="polite">{error ? <Note tone="error">{error}</Note> : null}</div>
            <PrimaryButton type="submit" disabled={!reason || busy}>{busy ? 'Sending…' : 'My key is lost'}</PrimaryButton>
          </form>
        </Card>
      )}
    </>
  );
}

// ─── The one who lost it ────────────────────────────────────────────────────

function Mine({ r, p, onChanged }: { r: LostKeyWire; p: LostKeyPage; onChanged: () => void }) {
  return (
    <Card>
      <Stepper steps={STEPS} at={AT[r.status]} label="Your new key" />
      {r.status === 'checking' ? (
        <Part title="We check that it is you">
          <p className="jd-sec-text">Someone from Splashz contacts you on the details we already have, and asks to see your ID.</p>
          <p className="jd-sec-text">We never ask for a password, a code or a key. If someone does, it is not us.</p>
        </Part>
      ) : null}
      {r.status === 'approving' ? <NeedsYes r={r} p={p} onChanged={onChanged} /> : null}
      {r.status === 'ready' ? <NewKey r={r} rpId={p.rpId} email={p.email} onChanged={onChanged} /> : null}
      {r.status === 'changing' ? <Change r={r} change={p.change} alone={p.owners.length === 0} onChanged={onChanged} /> : null}
      {r.takeBack ? <TakeBack r={r} onChanged={onChanged} /> : null}
      <p className="jd-sec-text jd-sec-quiet">Your money stays where it is. The key you lost signs nothing here.</p>
    </Card>
  );
}

const Part = ({ title, inside = false, children }: { title: string; /** Under a card that has its own title. */ inside?: boolean; children: ReactNode }) => (
  <div className="space-y-3" aria-live="polite">
    {inside ? <h3 className="text-base font-extrabold text-[var(--jd-ink)]">{title}</h3> : <h2 className="jd-sec-h2">{title}</h2>}
    {children}
  </div>
);

function TakeBack({ r, onChanged }: { r: LostKeyWire; onChanged: () => void }) {
  const step = usePasskeyConfirm({ failure: 'The request was not taken back. Try again.', onDone: onChanged });
  if (step.pending) return <PasskeyConfirm step={step} action="Sign with the key I found" whose="The key you found" />;
  return (
    <div className="space-y-2">
      <button type="button" className="jw-link" disabled={step.busy} onClick={() => void step.ask({ url: `${URL}/${r.id}`, body: { action: 'cancel' } })}>I found my key, take this back</button>
      {step.error ? <Note tone="error">{step.error.text}</Note> : null}
    </div>
  );
}

function NeedsYes({ r, p, onChanged }: { r: LostKeyWire; p: LostKeyPage; onChanged: () => void }) {
  const keys = useKeys(p.holder !== null);
  const holderKey = keys.data?.keys.find((k) => k.id === p.holder?.id) ?? null;
  const step = usePasskeyConfirm({
    failure: 'That was not saved. Try again.',
    sign: (message) => {
      if (!holderKey) throw new Error('That key could not be read. Reload the page.');
      return signTextWith(holderKey.sign, message);
    },
    onDone: onChanged,
  });
  return (
    <Part title="Now someone else says yes">
      <p className="jd-sec-text">One of these is enough. Call them, so they know it is really you.</p>
      <ul className="jw-rows">
        {p.owners.map((name) => (
          <li key={name} className="space-y-1 py-3">
            <p className="text-base font-extrabold text-[var(--jd-ink)]">{name}, owner</p>
            <p className="jd-sec-text">They open Splashz, Settings, Security, Lost or changed key, and say yes with their own key.</p>
          </li>
        ))}
        {p.holder ? (
          <li className="space-y-2 py-3">
            <p className="text-base font-extrabold text-[var(--jd-ink)]">{p.holder.name}, {p.holder.role}</p>
            <p className="jd-sec-text">They say yes on this screen, with the phone that holds your backup key.</p>
            {step.pending ? (
              <PasskeyConfirm step={step} action={`Use ${p.holder.name}’s key`} whose="The backup key" />
            ) : (
              <button type="button" className="jw-btn jw-btn-main" disabled={step.busy || !holderKey} onClick={() => void step.ask({ url: `${URL}/${r.id}`, body: { action: 'approve', backupKeyId: p.holder?.id } })}>{p.holder.name} is here with me</button>
            )}
            {!step.pending && step.error ? <Note tone="error">{step.error.text}</Note> : null}
          </li>
        ) : null}
      </ul>
    </Part>
  );
}

function NewKey({ r, rpId, email, onChanged }: { r: LostKeyWire; rpId: string; email: string; onChanged: () => void }) {
  const made = useRef<MadeKey | null>(null);
  const phone = onPhone();
  const [busy, setBusy] = useState<null | 'this_device' | 'another_device'>(null);
  const [error, setError] = useState<string | null>(null);
  const step = usePasskeyConfirm<{ problem: string | null }>({
    failure: 'The new key was not saved. Try again.',
    sign: (message) => {
      if (!made.current) throw new Error('Make the key again.');
      return signTextWith(made.current, message);
    },
    onDone: onChanged,
  });

  async function make(on: 'this_device' | 'another_device') {
    setBusy(on);
    setError(null);
    try {
      made.current = await makeKey({ rpId, on, label: email });
    } catch (e) {
      setBusy(null);
      setError((e as { name?: string })?.name === 'NotAllowedError' ? 'You closed the window, so no key was made.' : signErrorText(e));
      return;
    }
    setBusy(null);
    await step.ask({ url: `${URL}/${r.id}`, body: { action: 'new_key', publicKey: made.current.publicKey, browserId: made.current.credentialId, backup: made.current.backup } });
  }

  return (
    <Part title="Make your new key">
      <p className="jd-sec-text">{r.approvedBy ?? 'Someone'} said yes. You have until <strong>{r.readyUntil ? <Until at={r.readyUntil} /> : null}</strong>. After that they have to say it again.</p>
      {step.pending ? (
        <PasskeyConfirm step={step} action="Use my new key" whose="Your new key">
          <p className="jw-body">The key is made. Use it once, so we know it works.</p>
        </PasskeyConfirm>
      ) : (
        <>
          <p className="jd-sec-tip"><strong>When your device asks where to keep it,</strong> pick your own work Google, Apple or Microsoft account. Then it comes back if you lose this device.</p>
          {error || step.error ? <Note tone="error">{error ?? step.error?.text}</Note> : null}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="button" disabled={busy !== null || step.busy} onClick={() => void make('this_device')}><KeyRound className="h-4 w-4" aria-hidden="true" />{busy === 'this_device' ? 'Waiting for your device…' : phone ? 'Make it on this phone' : 'Make it on this device'}</PrimaryButton>
            {phone ? null : <QuietButton type="button" disabled={busy !== null || step.busy} onClick={() => void make('another_device')}><Smartphone className="h-4 w-4" aria-hidden="true" />{busy === 'another_device' ? 'Waiting for your phone…' : 'Make it on my phone'}</QuietButton>}
          </div>
          <ComesBack />
        </>
      )}
    </Part>
  );
}

/** The change of the wallet itself: signed by the keys that are left, then confirmed by the new ones. */
function Change({ r, change, alone = false, onChanged }: { r: LostKeyWire; change: LostKeyPage['change']; /** The only owner: the spare and the backup key sign, both here. */ alone?: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open() {
    setBusy(true);
    setError(null);
    const answer = await call(`${URL}/${r.id}`, { body: { action: 'change' } });
    setBusy(false);
    if (!answer.ok) setError(errorText(answer, 'The change could not be opened. Nothing was changed. Try again.'));
    onChanged();
  }
  const confirm = change?.purpose === 'confirm_wallet_rotation';
  return (
    <Part inside={!r.mine} title={confirm ? 'The new keys confirm it' : r.mine ? 'The keys that are left put it in' : 'Put their new key in the wallet'}>
      <p className="jd-sec-text">
        {confirm
          ? alone
            ? 'Sign once with your new key, and it is done.'
            : 'Everyone who signs for the wallet from now on signs once, with their own key.'
          : alone
            ? 'The key that was lost is not asked. Your spare key and the backup key sign, both on this screen.'
            : 'The key that was lost is not asked. The other owners sign on their own devices, and whoever keeps a backup key can sign on this screen.'}
      </p>
      {change ? (
        <InlineRequest key={change.id} id={change.id} labels={confirm ? CONFIRM : ROTATE} onExecuted={onChanged} onRestart={onChanged} />
      ) : r.mine ? (
        <>
          {error ? <Note tone="error">{error}</Note> : null}
          <PrimaryButton type="button" disabled={busy} onClick={() => void open()}>{busy ? 'Opening…' : 'Open the change'}</PrimaryButton>
        </>
      ) : (
        <Note>{r.who} opens the change next. It shows here when they have.</Note>
      )}
    </Part>
  );
}

// ─── A colleague lost theirs ────────────────────────────────────────────────

function Other({ r, change, onChanged }: { r: LostKeyWire; change: LostKeyPage['change']; onChanged: () => void }) {
  const [doing, setDoing] = useState<'yes' | 'stop' | null>(null);
  const step = usePasskeyConfirm({ failure: 'That was not saved. Try again.', onDone: () => { setDoing(null); onChanged(); } });
  const ask = (what: 'yes' | 'stop') => {
    setDoing(what);
    void step.ask({ url: `${URL}/${r.id}`, body: { action: what === 'yes' ? 'approve' : 'cancel' } });
  };
  const pill = { checking: 'Splashz is checking', approving: 'Waiting for a yes', ready: 'Making a new key', changing: 'Waiting for signatures' }[r.status as 'checking' | 'approving' | 'ready' | 'changing'];
  return (
    <Card title={`${r.who} says their key is lost`} aside={<Pill tone="wait">{pill}</Pill>}>
      <p className="jd-sec-text">“{r.why}.” Sent <LocalTime value={r.createdAt} options={{ dateStyle: 'medium', timeStyle: 'short' }} />. Until this is over, that key signs nothing.</p>
      {r.status === 'checking' ? <p className="jd-sec-text">We are making sure it is really them. You can say yes after that.</p> : null}
      {r.status === 'approving' ? <p className="jd-sec-text"><strong>Call {r.who} first,</strong> on the number you always use. Say yes only if you heard it from them.</p> : null}
      {r.status === 'ready' ? <p className="jd-sec-text">{r.approvedBy ?? 'Someone'} said yes. {r.who} has until {r.readyUntil ? <Until at={r.readyUntil} /> : null} to make a new key.</p> : null}
      {r.status === 'changing' ? <Change r={r} change={change} onChanged={onChanged} /> : null}
      {step.pending ? (
        <PasskeyConfirm step={step} action={doing === 'stop' ? 'Stop it with your key' : 'Say yes with your key'} />
      ) : (
        <>
          {step.error ? <Note tone="error">{step.error.text}</Note> : null}
          {r.youCanApprove ? (
            <div className="flex flex-wrap gap-2">
              {r.status === 'approving' ? <PrimaryButton type="button" disabled={step.busy} onClick={() => ask('yes')}>Say yes</PrimaryButton> : null}
              {r.status === 'changing' && change ? null : <button type="button" className="jw-btn jw-btn-quiet" disabled={step.busy} onClick={() => ask('stop')}>Stop this request</button>}
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}
