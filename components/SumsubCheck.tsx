'use client';

import { useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';

type Session = { configured?: boolean; sandbox?: boolean; accessToken?: string; error?: string };
type SumsubBuilder = {
  withConf: (config: Record<string, unknown>) => SumsubBuilder;
  withOptions: (options: Record<string, unknown>) => SumsubBuilder;
  on: (event: string, callback: (payload: unknown) => void) => SumsubBuilder;
  build: () => { launch: (selector: string) => void };
};

declare global {
  interface Window {
    snsWebSdk?: { init: (accessToken: string, refreshToken: () => Promise<string>) => SumsubBuilder };
  }
}

const SCRIPT_ID = 'sumsub-websdk-builder';

function loadSdk(): Promise<void> {
  if (window.snsWebSdk) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = 'https://static.sumsub.com/idensic/static/sns-websdk-builder.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('The identity check could not load.'));
    };
    document.body.appendChild(script);
  });
}

async function requestSession(caseId: string): Promise<string> {
  const response = await fetch('/api/kyb/sumsub', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // The server sends the case's own business name and number.
    body: JSON.stringify({ kybCaseId: caseId }),
  });
  const body = (await response.json().catch(() => ({}))) as Session;
  if (!response.ok || !body.accessToken || body.sandbox) throw new Error(body.error ?? 'The identity check could not start.');
  return body.accessToken;
}

/** The optional identity check with Sumsub, shown only when the server says it is set up. */
export default function SumsubCheck({ caseId }: { caseId: string }) {
  const [state, setState] = useState<'idle' | 'starting' | 'open'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setState('starting');
    setError(null);
    try {
      const token = await requestSession(caseId);
      await loadSdk();
      if (!window.snsWebSdk) throw new Error('The identity check could not load.');
      window.snsWebSdk
        .init(token, () => requestSession(caseId))
        .withConf({ lang: 'en' })
        .withOptions({ addViewportTag: false, adaptIframeHeight: true })
        .on('idCheck.onError', () => setError('The identity check reported a problem. Try again.'))
        .build()
        .launch('#sumsub-websdk-container');
      setState('open');
    } catch (cause) {
      setState('idle');
      setError(cause instanceof Error ? cause.message : 'The identity check could not start.');
    }
  }

  return (
    <div className="kyb-box">
      <h3>
        {state === 'starting' ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
        Identity check with Sumsub
      </h3>
      <p className="kyb-text">An extra check that can speed up the review. Splashz staff still make the decision.</p>
      {error && <p className="kyb-text is-error" role="alert">{error}</p>}
      {state !== 'open' && (
        <button type="button" disabled={state === 'starting'} onClick={() => void start()} className="kyb-btn focus-ring">
          Start the identity check
        </button>
      )}
      <div id="sumsub-websdk-container" className="kyb-sumsub" />
    </div>
  );
}
