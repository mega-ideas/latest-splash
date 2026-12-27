import HistoryPage from '@/components/history/HistoryPage';

/**
 * History (v2 brief 5.9), receipts first: every payment, batch and withdrawal
 * with the receipt to open. The page is components/history/. A search typed in
 * the top bar arrives as ?q= and starts the page filtered; the key remounts it
 * when a new search is made from the top bar while History is already open.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q ?? '').slice(0, 120);
  return <HistoryPage key={query} initialQuery={query} />;
}
