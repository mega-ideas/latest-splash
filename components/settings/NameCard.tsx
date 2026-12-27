'use client';

import { useState } from 'react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { Card, CopyButton, Loading, Note, useLoad } from '@/components/wallet/parts';
import { NAME_MAX, NAME_SUFFIX, nameProblem, plainName, shownName } from '@/lib/business-name';

type View = { name: string | null; shown: string | null; suggestion: string; approved: boolean; changesLeft: number; owner: boolean };

/**
 * The business's name on Splashz: what another business types to pay it, in place of a wallet address. An owner chooses
 * it once the business is approved (lib/server/business-names.ts). An old name is never given to anybody else.
 */
export default function NameCard() {
  const load = useLoad<View>('/api/business-name', 'Your name could not be read.');
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const view = load.data;
  const value = typed ?? view?.suggestion ?? '';
  const name = plainName(value);
  const problem = name.length >= 3 ? nameProblem(name) : null;

  async function save() {
    setBusy(true);
    setError(null);
    const answer = await call<{ shown?: string }>('/api/business-name', { method: 'PUT', body: { name } });
    setBusy(false);
    if (!answer.ok) {
      setError(errorText(answer, 'The name was not saved. Try again.'));
      return;
    }
    setEditing(false);
    setTyped(null);
    load.reload();
  }

  if (load.loading) return <Card id="name" title="Your name on Splashz"><Loading label="Reading your name" /></Card>;
  if (!view) return <Card id="name" title="Your name on Splashz"><Note>{load.error}</Note></Card>;

  const canChoose = view.owner && view.approved;
  const form = canChoose && (editing || !view.name);

  return (
    <Card id="name" title="Your name on Splashz">
      <div className="space-y-4">
        <p className="text-[15px] leading-6 text-[var(--jd-text)]">Another business can pay you by typing this name. No wallet address to copy, and no wrong letter.</p>
        {view.shown && !form ? (
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-[22px] font-extrabold tracking-tight text-[var(--jd-ink)] [overflow-wrap:anywhere]">{view.shown}</strong>
            <CopyButton value={view.shown} label="Copy your name" />
            {canChoose && view.changesLeft > 0 ? <QuietButton type="button" className="ml-auto" onClick={() => { setTyped(view.name); setEditing(true); }}>Change</QuietButton> : null}
          </div>
        ) : null}
        {form ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <Field label="Choose a name" hint={`Letters, numbers and hyphens, ${NAME_MAX} at most`} htmlFor="splashz-name">
              <TextInput id="splashz-name" value={value} onChange={(e) => { setTyped(e.target.value); setError(null); }} autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={48} aria-describedby="splashz-name-shown" />
            </Field>
            <p id="splashz-name-shown" className="text-[15px] text-[var(--jd-text)]" aria-live="polite">
              {problem ?? (name.length >= 3 ? <>Others will type <b className="text-[var(--jd-ink)] [overflow-wrap:anywhere]">{shownName(name)}</b></> : `It ends with ${NAME_SUFFIX}.`)}
            </p>
            {error ? <Note tone="error">{error}</Note> : null}
            <div className="flex flex-wrap gap-2">
              <PrimaryButton type="submit" disabled={busy || nameProblem(name) !== null || name === view.name}>{busy ? 'Saving' : 'Use this name'}</PrimaryButton>
              {view.name ? <QuietButton type="button" onClick={() => { setEditing(false); setTyped(null); setError(null); }}>Keep {shownName(view.name)}</QuietButton> : null}
            </div>
          </form>
        ) : null}
        {!view.name && !canChoose ? <Note>{view.approved ? 'An owner can choose it here.' : 'You can choose it here once your business is approved.'}</Note> : null}
        {form && view.name ? <p className="text-[14px] text-[var(--jd-sub)]">Your old name stays yours and still finds you. {view.changesLeft === 1 ? 'One new name is left.' : `${view.changesLeft} new names are left.`}</p> : null}
      </div>
    </Card>
  );
}
