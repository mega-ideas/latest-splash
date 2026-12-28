'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';

import { Modal } from '@/components/transfer/ui';
import PasskeyEnrolment from './PasskeyEnrolment';

/**
 * The passkey, set up where it is needed (Sky, 20 Dec 2026): a step that needs
 * this person's passkey opens this dialog instead of sending them to
 * Settings › Security. It is the same set-up and restore as that page
 * (PasskeyEnrolment), which still manages the passkey afterwards.
 *
 * The dialog is the shared Modal: labelled by its title, focus kept inside,
 * closed by its X, by Escape or by the backdrop, and focus returned to the
 * button that opened it. Once the passkey is saved the dialog closes and the
 * step goes on. Setting up a passkey signs nothing: every signature after it
 * is still the person's own tap on their own device.
 */
export function PasskeyDialog({ isOpen, onClose, onEnrolled }: { isOpen: boolean; onClose: () => void; onEnrolled: () => void }) {
  return (
    <Modal open={isOpen} onClose={onClose} title="Set up your passkey" eyebrow="One minute, on this device">
      {/* The dialog is outside the page's Jade frame (it is in the body), so it carries the frame's tokens itself. */}
      <div className="jd !bg-transparent">
        <div className="jd-sec">
          <PasskeyEnrolment inDialog onEnrolled={onEnrolled} />
        </div>
      </div>
    </Modal>
  );
}

/**
 * `ask(then)` opens the dialog; `then` runs once a passkey is saved (the
 * dialog has closed by then). Closing it without one runs nothing.
 */
export function usePasskeyDialog(): { ask: (then?: () => void) => void; dialog: ReactNode } {
  const [isOpen, setIsOpen] = useState(false);
  const next = useRef<(() => void) | null>(null);
  const ask = useCallback((then?: () => void) => {
    next.current = then ?? null;
    setIsOpen(true);
  }, []);
  const handleClose = useCallback(() => {
    next.current = null;
    setIsOpen(false);
  }, []);
  const handleEnrolled = useCallback(() => {
    const then = next.current;
    next.current = null;
    setIsOpen(false);
    // After the dialog has closed and given focus back, so the step that goes on starts from where the person was.
    if (then) window.setTimeout(then, 0);
  }, []);
  return { ask, dialog: <PasskeyDialog isOpen={isOpen} onClose={handleClose} onEnrolled={handleEnrolled} /> };
}
