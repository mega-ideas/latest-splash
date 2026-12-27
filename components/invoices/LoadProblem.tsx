'use client';

import Link from 'next/link';
import { AlertTriangle, RefreshCw } from 'lucide-react';

import { cn } from '@/lib/utils';
import { SIGN_IN_HREF, SIGNED_OUT_TEXT } from '@/lib/ui/friendly-error';

/** A read that failed: what happened in plain words, and the way forward (try again, or sign in when the session is gone). */
export default function LoadProblem({ message, onRetry, className }: { message: string; onRetry: () => void; className?: string }) {
  return (
    <div className={cn('jd-inv-problem', className)}>
      <p role="alert" className="jd-inv-problem-text">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        {message}
      </p>
      {message === SIGNED_OUT_TEXT ? (
        <Link href={SIGN_IN_HREF} className="jd-btn jd-btn-dark">Sign in again</Link>
      ) : (
        <button type="button" onClick={onRetry} className="jd-btn jd-btn-white">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
      )}
    </div>
  );
}
