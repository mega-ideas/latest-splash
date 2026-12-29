'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Fingerprint, Laptop, Smartphone, Tablet } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import CodeQr from '@/components/auth/CodeQr';
import { GuideMark } from '@/components/guide/Guide';
import { downloadRecovery, recoveryText } from '@/lib/auth/recovery-file';
import { post, withPasskey, type SecondAnswer, type SecondBody } from '@/lib/auth/second-thing';
import { onPhone } from '@/lib/auth/this-device';
import { lookedAt } from '@/lib/security/status';
import { securityChanged } from '@/lib/security/use-security';
import type { CodesCard, DeviceWire } from '@/lib/server/sign-in-codes';

const URL_ = '/api/auth/devices';
const ICON = { computer: Laptop, phone: Smartphone, tablet: Tablet } as const;

type Step =
  | { kind: 'rest' }
  | { kind: 'app'; secret: string; uri: string }
  | { kind: 'keep'; codes: string[] }
  | { kind: 'prove'; action: 'start' | 'new_recovery' | 'off' };

const PROVE = {
  start: { title: 'Move your codes to another app', button: 'Go on' },
  new_recovery: { title: 'Make new recovery codes', button: 'Make new codes' },
  off: { title: 'Turn codes off', button: 'Turn codes off' },
} as const;

/**
 * Codes at sign-in and the devices this person trusts (Sky, 28 Dec 2026: "like Apple": one is their laptop, one is their
 * phone). The rules are the server's (lib/server/sign-in-codes.ts). It is about signing in: a payment still needs the
 * passkey.
 */
export default function TrustedDevices() {
  const router = useRouter();
  const [card, setCard] = useState<CodesCard | null>(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'rest' });
  const [shown, setShown] = useState<{ code: string; until: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; signIn?: boolean } | null>(null);

  const read = useCallback(() => fetch(URL_, { cache: 'no-store' }).then((r) => (r.ok ? (r.json() as Promise<CodesCard>) : null)).catch(() => null), []);
  const load = useCallback(async () => {
    const next = await read();
    setFailed(next === null);
    if (next) setCard(next);
  }, [read]);

  useEffect(() => {
    let live = true;
    void read().then((next) => {
      if (!live) return;
      setFailed(next === null);
      setCard(next);
    });
    return () => {
      live = false;
    };
  }, [read]);

  // The code on the screen is good for five minutes. After that it is taken away, and the list may have a new device.
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => {
      setShown(null);
      void load();
    }, Math.max(0, Date.parse(shown.until) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [shown, load]);

  async function run(name: string, ask: () => Promise<SecondAnswer>, then: (body: SecondAnswer['body']) => void | Promise<void>) {
    setBusy(name);
    setError(null);
    const answer = await ask();
    setBusy(null);
    if (answer.ok) await then(answer.body);
    else setError({ text: answer.body.error ?? 'That did not work. Try again.', signIn: answer.body.code === 'sign_in_again' });
  }

  const start = (second?: SecondBody) => post(URL_, { action: 'start', ...second });
  const openApp = (body: SecondAnswer['body']) => setStep({ kind: 'app', secret: String(body.secret), uri: String(body.uri) });
  const rest = async () => {
    setStep({ kind: 'rest' });
    await load();
    securityChanged();
  };

  async function signInAgain() {
    setBusy('again');
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
    router.replace('/login');
    router.refresh();
  }

  const problem = error ? (
    <div role="alert">
      <p className="jd-sec-error">{error.text}</p>
      {error.signIn ? <div className="jd-sec-actions"><button type="button" className="dash-btn jd-sec-btn" onClick={() => void signInAgain()} disabled={busy !== null}>Sign in again</button></div> : null}
    </div>
  ) : null;

  const body: ReactNode = (() => {
    if (failed && !card) return <p className="jd-sec-error" role="alert">This could not be read just now. Reload the page to try again.</p>;
    if (!card) return <p className="jd-sec-text" role="status">Reading…</p>;

    if (step.kind === 'app') return <CodeApp step={step} busy={busy === 'confirm'} problem={problem} onCancel={() => { setError(null); setStep({ kind: 'rest' }); }} onCode={(code) => void run('confirm', () => post(URL_, { action: 'confirm', code }), async (b) => {
      const codes = b.recoveryCodes as string[];
      if (codes.length > 0) { setStep({ kind: 'keep', codes }); await load(); securityChanged(); } else await rest();
    })} />;

    if (step.kind === 'keep') return <KeepCodes codes={step.codes} onKept={() => void rest()} />;

    if (step.kind === 'prove') {
      const { action } = step;
      const send = (second: SecondBody) => (action === 'start' ? start(second) : post(URL_, { action, ...second }));
      const then = (b: SecondAnswer['body']) => (action === 'start' ? openApp(b) : action === 'new_recovery' ? setStep({ kind: 'keep', codes: b.recoveryCodes as string[] }) : rest());
      return <Prove key={action} title={PROVE[action].title} button={PROVE[action].button} busy={busy} problem={problem} hasPasskey={card.passkey !== null}
        onCode={(code) => void run('prove', () => send({ code }), then)}
        onPasskey={() => card.passkey && void run('passkey', () => withPasskey(send, card.passkey as NonNullable<CodesCard['passkey']>), then)}
        onCancel={() => { setError(null); setStep({ kind: 'rest' }); }} />;
    }

    if (!card.on) {
      return (
        <>
          <p className="jd-sec-text">Turn codes on, and a new device also has to give a 6-digit code, the way Apple does it. A stolen password then opens nothing. Your own laptop and phone are asked once.</p>
          {card.available ? <div className="jd-sec-actions"><button type="button" className="dash-btn jd-sec-btn" disabled={busy !== null} onClick={() => void run('start', () => start(), openApp)}>{busy === 'start' ? 'Opening…' : 'Turn codes on'}</button></div> : <p className="jd-sec-text jd-sec-quiet">Not available on this site yet.</p>}
          {problem}
        </>
      );
    }

    const here = card.devices.find((d) => d.here);
    return (
      <>
        {card.reset ? (
          <div className="jd-sec-restore" role="status">
            <h3>Somebody asked us for new codes in your name</h3>
            <p className="jd-sec-text">From {card.reset.device}, <LocalTime value={card.reset.at} options={{ dateStyle: 'medium', timeStyle: 'short' }} />, with your password or your Google account. {card.reset.opensAt ? <>New codes can be set from <LocalTime value={card.reset.opensAt} options={{ dateStyle: 'medium', timeStyle: 'short' }} />.</> : 'We make sure who it is before anything changes.'}</p>
            <p className="jd-sec-text"><strong>Not you, or not needed any more?</strong> Stop it. If it was not you, change your password too.</p>
            <div className="jd-sec-actions"><button type="button" className="dash-btn jd-sec-btn" disabled={busy !== null} onClick={() => void run('stop', () => post(URL_, { action: 'stop_reset' }), () => rest())}>{busy === 'stop' ? 'Stopping…' : 'Stop the request'}</button></div>
          </div>
        ) : null}
        {card.waiting.length > 0 && !shown && !card.reset ? (
          <p className="jd-sec-tip" role="status"><strong>{card.waiting[0].name} is signing in as you now.</strong> Is it you? Press Get a code. If it is not, somebody knows your password: change it.</p>
        ) : null}
        <ul className="jd-sec-ways" aria-label="Your devices">
          {card.devices.map((d) => <DeviceRow key={d.id} device={d} busy={busy === d.id} disabled={busy !== null} onRemove={() => void run(d.id, () => post(URL_, { action: 'remove', id: d.id }), () => rest())} />)}
        </ul>

        <div className="jd-sec-restore">
          <h3>Add your phone or laptop</h3>
          <p className="jd-sec-text">Open Splashz on it and sign in. When it asks for a code, get one here, and tick &ldquo;This is my own device&rdquo;.</p>
          {shown ? (
            <div className="jd-sec-shown" role="status">
              <p className="jd-sec-digits">{shown.code.slice(0, 3)} {shown.code.slice(3)}</p>
              <p className="jd-sec-text">Good until <LocalTime value={shown.until} format="time" options={{ timeStyle: 'short' }} />, and once. Type it on Splashz only. Never read it out to anyone, us included.</p>
            </div>
          ) : here?.trusted ? (
            <div className="jd-sec-actions"><button type="button" className="dash-btn jd-sec-btn" disabled={busy !== null} onClick={() => void run('show', () => post(URL_, { action: 'show_code' }), (b) => setShown({ code: String(b.code), until: String(b.until) }))}>Get a code</button></div>
          ) : (
            <p className="jd-sec-text jd-sec-quiet">You signed in here just once, so this device cannot give a code. Use one you trust, or your code app.</p>
          )}
        </div>

        <div className="jd-sec-restore">
          <h3>If you lose all your devices</h3>
          <p className="jd-sec-text">{card.recoveryLeft === 0 ? 'You have no recovery codes left. Make new ones now.' : `You have ${card.recoveryLeft} recovery ${card.recoveryLeft === 1 ? 'code' : 'codes'} left. Each signs you in once.`} If those are gone too, you ask us at sign-in, and new codes take more than a day.</p>
          <div className="jd-sec-actions">
            <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" disabled={busy !== null} onClick={() => { setError(null); setStep({ kind: 'prove', action: 'new_recovery' }); }}>Make new recovery codes</button>
            <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" disabled={busy !== null} onClick={() => { setError(null); setStep({ kind: 'prove', action: 'start' }); }}>Change my code app</button>
            {card.must ? null : <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" disabled={busy !== null} onClick={() => { setError(null); setStep({ kind: 'prove', action: 'off' }); }}>Turn codes off</button>}
          </div>
          {card.must ? <p className="jd-sec-text jd-sec-quiet">You are an owner, so codes stay on.</p> : null}
        </div>
        {problem}
      </>
    );
  })();

  return (
    <section id="devices" className="dash-block jd-sec-card" aria-labelledby="devices-title">
      <div className="jd-sec-topline">
        <div className="flex items-center">
          <h2 id="devices-title" className="jd-sec-h2">Codes and trusted devices</h2>
          <GuideMark id="device" />
        </div>
        {card ? <span className={`jd-pill ${card.on ? 'jd-pill-ok' : 'jd-pill-wait'}`}>{card.on ? 'On' : 'Off'}</span> : null}
      </div>
      {body}
    </section>
  );
}

function DeviceRow({ device, busy, disabled, onRemove }: { device: DeviceWire; busy: boolean; disabled: boolean; onRemove: () => void }) {
  const Icon = ICON[device.kind];
  const [now] = useState(() => Date.now());
  return (
    <li>
      <span className="jd-sec-way-mark" aria-hidden="true"><Icon size={20} /></span>
      <span><b>{device.name}</b><small>{device.trusted ? 'Trusted' : 'Signed in once'}, {device.here ? 'in use now' : `last used ${lookedAt(device.lastSeenAt, now)}`}</small></span>
      {device.here ? <span className="jd-pill jd-pill-ok">This device</span> : <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" disabled={disabled} onClick={onRemove} aria-label={`Remove ${device.name}`}>{busy ? 'Removing…' : 'Remove'}</button>}
    </li>
  );
}

function CodeField({ busy, button, onCode, letters = false }: { busy: boolean; button: string; onCode: (code: string) => void; /** A recovery code counts here too. */ letters?: boolean }) {
  const id = useId();
  const [code, setCode] = useState('');
  const plain = code.replace(/[\s-]/g, '');
  const ready = /^\d{6}$/.test(plain) || (letters && plain.length === 16);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    onCode(plain);
    setCode('');
  }
  return (
    <form className="jd-sec-codeform" onSubmit={submit}>
      <label htmlFor={id}>{letters ? 'Code from your code app, or a recovery code' : '6-digit code from the app'}</label>
      <div>
        <input id={id} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode={letters ? 'text' : 'numeric'} maxLength={letters ? 24 : 7} placeholder="000 000" />
        <button type="submit" className="dash-btn jd-sec-btn" disabled={!ready || busy}>{busy ? 'Checking…' : button}</button>
      </div>
    </form>
  );
}

/** Scan, type, done. On a phone there is nothing to scan with, so the app opens from a button. */
function CodeApp({ step, busy, problem, onCode, onCancel }: { step: { secret: string; uri: string }; busy: boolean; problem: ReactNode; onCode: (code: string) => void; onCancel: () => void }) {
  const phone = onPhone();
  return (
    <>
      <div className="jd-sec-app">
        {phone ? null : <CodeQr value={step.uri} className="jd-sec-qr" />}
        <div>
          <h3>{phone ? 'Save it in your code app' : 'Scan this with your phone'}</h3>
          <p className="jd-sec-text"><strong>iPhone:</strong> {phone ? 'press the button and choose Passwords.' : 'point the camera at it and choose Passwords.'}</p>
          <p className="jd-sec-text"><strong>Android:</strong> use Google Authenticator or Microsoft Authenticator.</p>
          {phone ? <div className="jd-sec-actions"><a href={step.uri} className="dash-btn jd-sec-btn">Open my code app</a></div> : null}
          <details className="jd-sec-more">
            <summary>Type it in instead</summary>
            <p className="jd-sec-text">Account: Splashz. Key: <code>{step.secret}</code></p>
          </details>
        </div>
      </div>
      <CodeField busy={busy} button="Turn on" onCode={onCode} />
      {problem}
      <div className="jd-sec-actions"><button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={onCancel} disabled={busy}>Cancel</button></div>
    </>
  );
}

function KeepCodes({ codes, onKept }: { codes: string[]; onKept: () => void }) {
  const [copied, setCopied] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <>
      <h3 ref={title} tabIndex={-1} className="jd-sec-keep">Write these down now</h3>
      <p className="jd-sec-text">You see them this one time. Each signs you in once, when you have none of your devices. Keep them on paper or in your password manager, not on this device.</p>
      <ul className="jd-sec-codes" aria-label="Your recovery codes">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
      <div className="jd-sec-actions">
        <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={() => void navigator.clipboard?.writeText(recoveryText(codes)).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={() => downloadRecovery(codes)}>Download</button>
        <button type="button" className="dash-btn jd-sec-btn" onClick={onKept}>I have kept them</button>
      </div>
    </>
  );
}

function Prove({ title, button, busy, problem, hasPasskey, onCode, onPasskey, onCancel }: { title: string; button: string; busy: string | null; problem: ReactNode; hasPasskey: boolean; onCode: (code: string) => void; onPasskey: () => void; onCancel: () => void }) {
  return (
    <>
      <h3 className="jd-sec-keep">{title}</h3>
      <p className="jd-sec-text">First show that it is you.</p>
      <CodeField letters busy={busy === 'prove'} button={button} onCode={onCode} />
      {problem}
      <div className="jd-sec-actions">
        {hasPasskey ? <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={onPasskey} disabled={busy !== null}><Fingerprint className="h-4 w-4" aria-hidden="true" />{busy === 'passkey' ? 'Waiting…' : 'Use my passkey'}</button> : null}
        <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={onCancel} disabled={busy !== null}>Cancel</button>
      </div>
    </>
  );
}
