import type { Metadata } from "next";
import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Check, X } from "lucide-react";

import Contents from "@/components/legal/Contents";
import PageFrame from "@/components/legal/PageFrame";
import { DeskArt, FreezeArt, LimitArt, NoticeArt, ReceiptArt, SecondArt, SpareArt, SwapArt, WalletArt, WaysArt, YoursArt } from "@/components/legal/PageArt";
import { NOTE_SLUGS, notes, type Note, type NoteBlock } from "@/content/notes";
import { publishedFeeSchedule } from "@/lib/fees/fee-config";
import { LAUNCH_SCHEDULE } from "@/lib/fees/schedule";

// After the frame, whose styles come first.
import "@/styles/jade-notes.css";

export function generateStaticParams() {
  return NOTE_SLUGS.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const note = notes(LAUNCH_SCHEDULE).find((n) => n.slug === slug);
  if (!note) return {};
  return { title: `${note.title} | Splashz`, description: note.lede };
}

/** The drawing on top of each note, and one for each part of the security note, in the order of its parts. */
const ART: Record<Note["slug"], { top: ReactNode; parts?: ReactNode[] }> = {
  security: { top: <YoursArt />, parts: [<WalletArt key="1" />, <WaysArt key="2" />, <DeskArt key="3" />, <LimitArt key="4" />, <SecondArt key="5" />, <FreezeArt key="6" />, <NoticeArt key="7" />, <SpareArt key="8" />] },
  routes: { top: <SwapArt /> },
  records: { top: <ReceiptArt /> },
};

const Ticks = ({ items }: { items: string[] }) => (
  <ul className="jn-list">
    {items.map((t) => (
      <li key={t}>
        <Check size={19} strokeWidth={3} aria-hidden className="jp-yes" /> {t}
      </li>
    ))}
  </ul>
);

function Block({ b }: { b: NoteBlock }) {
  switch (b.kind) {
    case "p":
      return <p className="jn-p">{b.text}</p>;
    case "strong":
      return <p className="jn-p jn-strong">{b.text}</p>;
    case "cards":
      return (
        <div className="jn-cards">
          {b.items.map((c) => (
            <div key={c.title} className="jn-card">
              <span className="jn-tag">{c.eyebrow}</span>
              <h3>{c.title}</h3>
              <p>{c.text}</p>
            </div>
          ))}
        </div>
      );
    case "cando":
      return (
        <div className="jp-table">
          <div>
            <h3>The operator can</h3>
            <ul>
              {b.can.map((t) => (
                <li key={t}>
                  <Check size={21} strokeWidth={3} aria-hidden className="jp-yes" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>The operator can&apos;t</h3>
            <ul>
              {b.cant.map((t) => (
                <li key={t}>
                  <X size={21} strokeWidth={3} aria-hidden className="jp-no" /> {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    case "steps":
      return (
        <ol className="jp-line jn-steps">
          {b.items.map((s) => (
            <li key={s.title}>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      );
    case "checks":
      return (
        <div className="jn-card">
          <h3>{b.title}</h3>
          <Ticks items={b.items} />
        </div>
      );
    case "callout":
      return (
        <div className="jn-callout">
          <h3>{b.title}</h3>
          <p>{b.text}</p>
        </div>
      );
    case "flow":
      return (
        <div className="jn-flow" role="img" aria-label={`${b.from[0]}, converted, becomes ${b.to[0]}`}>
          <span className="jn-end">
            <Image src="/jade/landing/coin-tron.webp" alt="" width={40} height={40} />
            <span>
              <b>{b.from[0]}</b>
              {b.from[1]}
            </span>
          </span>
          <span className="jn-mid">
            Converted <ArrowRight size={18} aria-hidden />
          </span>
          <span className="jn-end">
            <Image src="/jade/landing/coin-usdc.webp" alt="" width={40} height={40} />
            <span>
              <b>{b.to[0]}</b>
              {b.to[1]}
            </span>
          </span>
        </div>
      );
    case "receipt":
      return (
        <div className="jn-receipt">
          <p className="jn-receipt-top">
            <b>Payment receipt</b> Sample
          </p>
          <p className="jn-receipt-ref">
            PAY-0142 <span>Settled</span>
          </p>
          <dl>
            {b.rows.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case "defs":
      return (
        <dl className="jn-defs">
          {b.items.map((d) => (
            <div key={d.title}>
              <dt>{d.title}</dt>
              <dd>{d.text}</dd>
            </div>
          ))}
        </dl>
      );
  }
}

export default async function NotePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { schedule, feesOn } = await publishedFeeSchedule();
  const all = notes(schedule, { feesOn });
  const note = all.find((n) => n.slug === slug);
  if (!note) notFound();
  const more = all.filter((n) => n.slug !== note.slug);
  const { top, parts } = ART[note.slug];
  const items = note.sections.map((s, i) => ({ id: `s${i + 1}`, title: s.title }));

  return (
    <PageFrame call>
      <section className="jp-teal jp-hero">
        <div className="jp-wrap">
          <div>
            <h1>{note.title}</h1>
            <p className="jp-lede">{note.lede}</p>
            <p className="jp-date">{note.minutes} minute read, for owners and finance teams</p>
          </div>
          <div className="jp-hero-art">{top}</div>
        </div>
      </section>

      <section className="jn-short" aria-labelledby="in-short">
        <div className="jp-wrap">
          <h2 id="in-short">In short</h2>
          <Ticks items={note.short} />
        </div>
      </section>

      <div className="jp-wrap jp-read jp-doc">
        <Contents items={items} />
        <article className="jn-parts">
          {note.sections.map((s, i) => (
            <section key={s.title} id={items[i].id} className="jn-part" data-art={parts ? true : undefined} aria-labelledby={`h${i + 1}`}>
              <span className="jn-num" aria-hidden>
                {i + 1}
              </span>
              <h2 id={`h${i + 1}`}>{s.title}</h2>
              {parts ? <div className="jn-art">{parts[i]}</div> : null}
              <div className="jn-in">
                {s.blocks.map((b, k) => (
                  <Block key={k} b={b} />
                ))}
              </div>
            </section>
          ))}

          <h2 className="jn-more">More notes</h2>
          <div className="jn-cards">
            {more.map((m) => (
              <Link key={m.slug} href={`/notes/${m.slug}`} className="jn-card jn-next">
                <h3>{m.title}</h3>
                <span>
                  Read the note <ArrowRight size={18} aria-hidden />
                </span>
              </Link>
            ))}
          </div>
        </article>
      </div>
    </PageFrame>
  );
}
