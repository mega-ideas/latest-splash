/**
 * Which guides belong to the page a person is on. Pure, so tests/guides.test.mjs runs it as plain Node.
 */
import type { Guide } from '../../content/guides.ts';

/** The page of an address: no query, no hash, no slash at the end. */
export const pageOf = (href: string): string => href.split(/[?#]/)[0].replace(/\/+$/, '') || '/';

/** The staff console lives under /admin here and at the root of its own host. Both read the same. */
export const staffPage = (pathname: string): string => {
  const section = pageOf(pathname).replace(/^\/admin(?=\/|$)/, '');
  return section === '' || section === '/' ? '/admin' : `/admin${section}`;
};

/**
 * The guides that start on this page. A page inside another one (a single payment inside History) has its parent's. The home pages
 * are everybody's parent, so they count only for themselves.
 */
export function guidesForPage(guides: readonly Guide[], pathname: string): Guide[] {
  let page = pageOf(pathname);
  for (;;) {
    const own = guides.filter((g) => pageOf(g.start) === page);
    if (own.length > 0) return own;
    const up = page.slice(0, page.lastIndexOf('/'));
    if (up === '' || up === '/dashboard' || up === '/admin') return [];
    page = up;
  }
}

/** The guides under the name of their page, in the order they are written. */
export function guidesByGroup(guides: readonly Guide[]): Array<{ group: string; guides: Guide[] }> {
  const groups: Array<{ group: string; guides: Guide[] }> = [];
  for (const guide of guides) {
    const last = groups.find((g) => g.group === guide.group);
    if (last) last.guides.push(guide);
    else groups.push({ group: guide.group, guides: [guide] });
  }
  return groups;
}

/** The parts of Wallet and Settings that have a guide of their own: a question mark beside the part's title opens it. */
export const GUIDE_OF_PART: Readonly<Record<string, string>> = {
  'open-account': 'wallet-open',
  'verify-account': 'wallet-open',
  'create-wallet': 'wallet-open',
  'top-up': 'wallet-add',
  withdraw: 'wallet-withdraw',
  'saved-wallets': 'wallet-save',
  team: 'team',
  name: 'name',
  rules: 'rule',
  limits: 'limit',
};
