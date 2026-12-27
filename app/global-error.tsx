'use client';

import { useEffect } from 'react';

import '@/styles/jade-status.css';

/**
 * The last resort: the root layout itself failed, so this page brings its own
 * document. The message is never shown (it can carry a query or a row); the
 * digest is the id that finds the failure in the server logs.
 */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error('[app] the root layout failed', error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0 }}>
        <title>Something went wrong - Splashz</title>
        <main className="jd-status">
          <div className="jd-status-card" role="alert">
            <div className="jd-status-brand">
              {/* eslint-disable-next-line @next/next/no-img-element -- this page must not depend on the image service */}
              <img src="/jade/splash-logo.png" alt="" width={32} height={32} />
              Splashz
            </div>
            <h1 className="jd-status-title">Something went wrong on our side</h1>
            <p className="jd-status-text">This page could not load. Check History before you send a payment again.</p>
            <div className="jd-status-actions">
              <button type="button" onClick={() => retry()} className="jd-status-btn">Try again</button>
              {/* A full load on purpose: the app around this page is what failed. */}
              <a href="/dashboard" className="jd-status-btn is-quiet">Go to Home</a>
            </div>
            {error.digest ? <p className="jd-status-ref">Reference {error.digest}</p> : null}
          </div>
        </main>
      </body>
    </html>
  );
}
