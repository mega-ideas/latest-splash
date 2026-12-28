/** Times and sizes of a request for new sign-in codes, the same on every screen and on the server (lib/server/code-resets.ts). Pure and client-safe. */

/** After staff made sure who it is, this long passes before new codes can be set. It is the time to stop a request somebody else made. */
export const CODE_RESET_WAIT_MS = 24 * 60 * 60 * 1000;
/** And then there is this long to do it. */
export const CODE_RESET_OPEN_MS = 7 * 24 * 60 * 60 * 1000;
export const CODE_RESET_NOTE_MIN = 10;
export const CODE_RESET_NOTE_MAX = 300;
