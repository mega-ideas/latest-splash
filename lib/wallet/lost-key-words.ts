/** The words of a lost key request, the same on every screen, in the e-mails and in the record. Pure and client-safe. */

export const LOST_REASONS = [
  { code: 'lost', label: 'I lost my phone or laptop' },
  { code: 'stolen', label: 'It was stolen' },
  { code: 'broken', label: 'It is broken or wiped' },
  { code: 'new_device', label: 'I have a new device and the passkey did not come with it' },
  { code: 'other', label: 'Something else' },
] as const;
export type LostReason = (typeof LOST_REASONS)[number]['code'];
export const isLostReason = (v: unknown): v is LostReason => LOST_REASONS.some((r) => r.code === v);
export const lostReasonLabel = (code: string): string => LOST_REASONS.find((r) => r.code === code)?.label ?? 'Something else';

/** How Splashz staff made sure who is asking. One of these, and their own words beside it. */
export const CHECK_METHODS = [
  { code: 'video_call', label: 'Video call, with their ID in the picture' },
  { code: 'known_number', label: 'Called the number we already had for them' },
  { code: 'in_person', label: 'Met them in person, with their ID' },
] as const;
export type CheckMethod = (typeof CHECK_METHODS)[number]['code'];
export const isCheckMethod = (v: unknown): v is CheckMethod => CHECK_METHODS.some((m) => m.code === v);

export const LOST_NOTE_MAX = 300;
/** How long there is to make the new key once somebody said yes (Sky, 28 Dec 2026). */
export const NEW_KEY_WINDOW_MS = 30 * 60 * 1000;

/** Where the pages about keys are, for every place that links to them. */
export const KEYS_HREF = '/dashboard/settings/security#backup-key';
export const LOST_KEY_HREF = '/dashboard/settings/security/lost-key';
