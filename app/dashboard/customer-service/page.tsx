import SupportDesk from './SupportDesk';
import { helpEntry } from '@/content/help';
import { helpFacts } from '@/lib/server/help-facts';

export const dynamic = 'force-dynamic';

/** The sheet's entries shown beside the ticket form, in this order. */
const COMMON = ['batch-approve', 'statements', 'cost', 'add-money', 'saved-wallets', 'timing', 'cancel', 'stop'];

export default async function CustomerServicePage() {
  const facts = await helpFacts();
  const faqs = COMMON.map((id) => {
    const entry = helpEntry(id);
    // A link back to this page would go nowhere.
    const link = entry.link?.href === '/dashboard/customer-service' ? undefined : entry.link;
    return { question: entry.q.en[0], answer: entry.answer(facts), link };
  });
  return <SupportDesk faqs={faqs} />;
}
