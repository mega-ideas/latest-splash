import { createContext, type ReactNode } from 'react';

/**
 * How it works hands two things to money in: the button that goes to money
 * out, which stands in the middle under the machine, and what to do when the
 * last story has played (Sky, 26 Dec 2026). `end` answers true when it takes
 * the visitor on to money out.
 */
export const Turn = createContext<{ button: ReactNode; end: () => boolean }>({ button: null, end: () => false });
