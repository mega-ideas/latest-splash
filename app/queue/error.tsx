'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';

/**
 * When /queue fails to load, say what happened and what to do, inside the
 * dashboard frame. Not the error message: a server exception can carry a
 * query or a row. The digest is the id support matches in the server logs.
 * Nothing was approved or sent by a page that did not load, and it says so.
 */
export default function QueueError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error('[queue] render failed', error);
  }, [error]);

  function handleRetry() {
    retry();
  }

  return (
    <div className="jd-aq">
      <section role="alert" className="jd-aq-card mx-auto max-w-xl bg-white/85">
        <div className="jd-aq-empty">
          <span className="jd-aq-empty-icon" aria-hidden="true">
            <AlertTriangle className="h-6 w-6" />
          </span>
          <h1 className="jd-aq-empty-title">The approval queue could not load</h1>
          <p className="jd-aq-empty-text">
            Splashz could not read the payments waiting for you. Nothing was approved, rejected or sent. Try again in a
            moment; if it keeps happening, contact support with the reference below.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button type="button" onClick={handleRetry} className="jd-aq-btn is-primary">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
            <Link href="/dashboard" className="jd-aq-btn">
              Back to Home
            </Link>
          </div>
          {error.digest && <p className="jd-aq-meta mt-4 font-mono">Reference {error.digest}</p>}
        </div>
      </section>
    </div>
  );
}
