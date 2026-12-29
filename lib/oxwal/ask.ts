/**
 * A question another part of the dashboard hands to Zeke (the guides' "Ask Zeke about this step").
 *
 * The floating Zeke takes it at once. On a phone Zeke is a page, so the question waits here, in memory, and the page puts it in the
 * box for the person to send. Never in the address or in browser storage, like the conversation itself (lib/oxwal/thread-handoff.ts).
 */
export const ASK_ZEKE_EVENT = 'splash:ask-zeke';

let waiting: string | null = null;

/** Gives it to the floating Zeke. False when there is none on this page. */
export function askZeke(question: string): boolean {
  const event = new CustomEvent<string>(ASK_ZEKE_EVENT, { detail: question, cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

export function leaveForZeke(question: string): void {
  waiting = question;
}

export function takeForZeke(): string | null {
  const question = waiting;
  waiting = null;
  return question;
}
