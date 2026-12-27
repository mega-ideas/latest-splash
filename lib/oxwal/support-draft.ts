/**
 * The support ticket Zeke filled in, carried to the Support page. It goes by
 * this tab's session storage and never by the address bar, where it would be
 * kept in history and logs. The person reads it and presses send.
 */
export type SupportDraft = { subject: string; message: string };

const KEY = 'splashz:support-draft';

export function leaveSupportDraft(draft: SupportDraft): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // No storage: the form opens empty.
  }
}

/** The waiting draft, once. */
export function takeSupportDraft(): SupportDraft | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const { subject, message } = JSON.parse(raw) as Partial<SupportDraft>;
    return typeof subject === 'string' && typeof message === 'string' ? { subject, message } : null;
  } catch {
    return null;
  }
}
