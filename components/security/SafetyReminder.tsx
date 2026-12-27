'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';

import { REMIND_AFTER_MS, readReminder, reminderToShow, writeReminder } from '@/lib/security/reminder';
import { useSecurity } from '@/lib/security/use-security';

/**
 * Zeke's nudge about the account's safety (Sky, 28 Dec 2026: "we keep reminding him"). One step at a time, the first one
 * that is left, above the launcher. Later puts it away for three days on this browser; doing the step ends it for good,
 * because the step is then done (lib/security/status.ts). It is quiet on the Security page, where the steps already are.
 */
export default function SafetyReminder({ name }: { name: string }) {
  const { status, open } = useSecurity();
  const path = usePathname();
  const [quietUntil, setQuietUntil] = useState<number | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    // Read after the page is in the browser, and a moment after it settles: a page should not open with a bubble.
    const timer = window.setTimeout(() => {
      setQuietUntil(readReminder(window.localStorage));
      setNow(Date.now());
    }, 2_500);
    return () => window.clearTimeout(timer);
  }, []);

  if (quietUntil === null || open) return null;
  const step = reminderToShow({ status, path, quietUntil, now });
  if (!step) return null;

  function later() {
    const until = Date.now() + REMIND_AFTER_MS;
    writeReminder(window.localStorage, until);
    setQuietUntil(until);
  }

  return (
    <aside className="fz-nudge" aria-label={`A reminder from ${name}`}>
      <button type="button" onClick={later} className="fz-nudge-x" aria-label="Remind me later">
        <X size={18} aria-hidden="true" />
      </button>
      <b>{step.title}</b>
      <p>{step.why}</p>
      <Link href={step.href} onClick={later}>
        {step.action}
        <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </aside>
  );
}
