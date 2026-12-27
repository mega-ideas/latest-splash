import type { ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';

import Contents from './Contents';
import PageFrame from './PageFrame';

export type Clause = {
  title: string;
  /** The clause in plain words. It helps the reader; the full text is what counts. */
  short: string;
  body: ReactNode;
};

/**
 * The privacy policy and the terms, which Google's sign-in screen links to.
 * Both carry the note that Splashz is software and does not hold money: a
 * reader who arrives here from a sign-in screen meets it on this page.
 */
export default function LegalPage({ title, intro, updated, draft, art, clauses }: { title: string; intro: string; updated: string; draft: boolean; art: ReactNode; clauses: Clause[] }) {
  const items = clauses.map((c, i) => ({ id: `s${i + 1}`, title: `${i + 1}. ${c.title}` }));
  return (
    <PageFrame>
      <section className="jp-teal jp-hero">
        <div className="jp-wrap">
          <div>
            <h1>{title}</h1>
            <p className="jp-lede">{intro}</p>
            <p className="jp-date">Last updated: {updated}</p>
            {draft ? <p className="jp-draft">Draft. A lawyer has not approved this text yet.</p> : null}
          </div>
          <div className="jp-hero-art">{art}</div>
        </div>
      </section>

      <div className="jp-wrap jp-read jp-doc">
        <Contents items={items} />
        <article>
          <div className="jp-must" role="note">
            <ShieldCheck size={24} aria-hidden />
            <p>
              <strong>Splashz provides software and does not hold your money.</strong> Regulated steps, such as buying or selling stablecoins for local currency, are carried out by partners under
              their own regulatory permissions.
            </p>
          </div>
          <p className="jp-hint">The peach notes say each part in plain words. They are there to help: the full text is what counts.</p>
          {clauses.map((c, i) => (
            <section key={c.title} id={items[i].id} className="jp-clause" aria-labelledby={`h${i + 1}`}>
              <h2 id={`h${i + 1}`}>{items[i].title}</h2>
              <aside className="jp-short" aria-label="In plain words">
                <b>In plain words</b>
                <p>{c.short}</p>
              </aside>
              <div className="jp-text">{c.body}</div>
            </section>
          ))}
        </article>
      </div>
    </PageFrame>
  );
}
