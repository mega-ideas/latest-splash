'use client';

import { useState, type ReactNode } from 'react';
import { Fingerprint, LockKeyhole, UserRoundKey } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import { Note, Pill } from '@/components/wallet/parts';
import { PasskeyConfirm, usePasskeyConfirm } from '@/components/wallet/PasskeyConfirm';
import { holderRoleWords } from '@/lib/wallet/backup-words';
import { signTextWith } from '@/lib/wallet/other-key';
import MakeKey, { NoteForHolder } from './MakeKey';
import type { KeysWire, KeyWire } from './useKeys';

/**
 * The keys of the business wallet, one row each: whose it is, what it does and
 * where it stands. One owner has three: their own, a spare and one with somebody
 * they trust. Two owners or more have their own keys and the one with somebody
 * they trust (lib/wallet/key-plan.ts says why).
 */
export default function KeyRing({ data, onChanged, owners = true }: { data: KeysWire; onChanged: () => void; /** The owners' own keys as a row; off where the page lists them already. */ owners?: boolean }) {
  const [making, setMaking] = useState<'spare' | 'holder' | null>(null);
  const live = (kind: 'spare' | 'holder') => data.keys.find((k) => k.kind === kind && k.live) ?? null;
  const old = data.keys.filter((k) => !k.live);
  const spare = live('spare');
  const holder = live('holder');
  const done = () => {
    setMaking(null);
    onChanged();
  };

  const maker = (kind: 'spare' | 'holder') => <MakeKey kind={kind} rpId={data.rpId} company={data.company} onDone={done} onCancel={() => setMaking(null)} />;

  return (
    <ul className="jw-rows" aria-label="The keys of your wallet">
      {owners ? <Row icon={<Fingerprint />} title={data.soleOwner ? 'Your key' : 'Your owners’ keys'} text={data.soleOwner ? 'Your own passkey. It signs your payments.' : 'Each owner’s own passkey. They sign your payments.'} state={data.own.inWallet ? 'in' : data.own.made ? 'made' : 'none'} hasWallet={data.hasWallet} /> : null}
      {data.soleOwner || spare ? (
        <Row
          icon={<LockKeyhole />}
          title="Your spare key"
          text="On a second device of yours. It cannot pay anyone."
          state={spare ? (spare.inWallet ? 'in' : 'made') : 'none'}
          hasWallet={data.hasWallet}
          action={spare ? <CheckKey key={spare.id} k={spare} onChecked={onChanged} onReplace={() => setMaking('spare')} /> : making === 'spare' ? null : <button type="button" className="jw-btn jw-btn-main" onClick={() => setMaking('spare')}>Make a spare key</button>}
        >
          {making === 'spare' ? maker('spare') : null}
        </Row>
      ) : null}
      <Row
        icon={<UserRoundKey />}
        title={holder ? `Backup key with ${holder.holderName}` : 'A backup key with someone you trust'}
        text={holder ? `${capital(holderRoleWords(holder.holderRole))}. It cannot pay anyone.` : 'Your lawyer, your CFO, or a custodian. It cannot pay anyone.'}
        state={holder ? (holder.inWallet ? 'in' : 'made') : 'none'}
        hasWallet={data.hasWallet}
        action={
          holder ? (
            <>
              <NoteForHolder company={data.company} />
              <CheckKey key={holder.id} k={holder} onChecked={onChanged} onReplace={() => setMaking('holder')} />
            </>
          ) : making === 'holder' ? null : (
            <button type="button" className="jw-btn jw-btn-main" onClick={() => setMaking('holder')}>Make a backup key</button>
          )
        }
      >
        {making === 'holder' ? maker('holder') : null}
      </Row>
      {old.map((k) => (
        <Row key={k.id} icon={k.kind === 'spare' ? <LockKeyhole /> : <UserRoundKey />} title={k.kind === 'spare' ? 'Your old spare key' : `The old backup key with ${k.holderName}`} text="Still in your wallet. It goes out when your owners sign the change." state="old" hasWallet={data.hasWallet} />
      ))}
    </ul>
  );
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function Row({ icon, title, text, state, hasWallet, action, children }: { icon: ReactNode; title: string; text: string; state: 'none' | 'made' | 'in' | 'old'; hasWallet: boolean; action?: ReactNode; children?: ReactNode }) {
  const pill = {
    none: <Pill tone="wait">Not made yet</Pill>,
    // Before there is a wallet a made key is all there is to do: it goes in when the wallet is created.
    made: hasWallet ? <Pill tone="wait">Made, not in your wallet yet</Pill> : <Pill tone="ok">Ready</Pill>,
    in: <Pill tone="ok">In your wallet</Pill>,
    old: <Pill tone="wait">Going out</Pill>,
  }[state];
  return (
    <li className="grid grid-cols-[44px_minmax(0,1fr)] gap-x-3 gap-y-3 py-4 first:pt-0 last:pb-0">
      <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-xl border-2 border-[var(--ink-outline)] bg-[var(--mint-well)] text-[var(--ink-outline)] [&_svg]:h-5 [&_svg]:w-5">{icon}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h3 className="jw-h break-words">{title}</h3>
          {pill}
        </div>
        <p className="jw-body mt-1">{text}</p>
      </div>
      {action ? <div className="col-span-2 flex flex-wrap items-start gap-2 sm:col-span-1 sm:col-start-2">{action}</div> : null}
      {children ? <div className="col-span-2 sm:col-span-1 sm:col-start-2">{children}</div> : null}
    </li>
  );
}

/** "Does it still work?" once in a while, and a new one when the person or the phone changed. */
function CheckKey({ k, onChecked, onReplace }: { k: KeyWire; onChecked: () => void; onReplace: () => void }) {
  const [now, setNow] = useState<string | null>(null);
  const step = usePasskeyConfirm<{ checkedAt: string }>({
    failure: 'That key could not be checked. Try again.',
    sign: (message) => signTextWith(k.sign, message),
    onDone: (body) => {
      setNow(body.checkedAt);
      onChecked();
    },
  });
  return (
    <>
      <button type="button" className="jw-btn jw-btn-quiet" disabled={step.busy} onClick={() => void step.ask({ url: `/api/wallet/keys/${encodeURIComponent(k.id)}/check` })}>Check it works</button>
      <button type="button" className="jw-link" onClick={onReplace}>Make a new one</button>
      <p className="jw-small w-full" aria-live="polite">
        {now ? 'It works. ' : ''}Last checked <LocalTime value={now ?? k.checkedAt} format="date" options={{ dateStyle: 'medium' }} />.
      </p>
      {step.pending ? <div className="w-full"><PasskeyConfirm step={step} action="Use that key now" whose="That key" /></div> : step.error ? <div className="w-full"><Note tone="error">{step.error.text}</Note></div> : null}
    </>
  );
}
