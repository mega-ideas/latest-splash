import "@/styles/jade-landing.css";

import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";

import { BRAND } from "@/content/brand";
import { NOTE_SLUGS, notes, type NoteBlock } from "@/content/notes";
import { publishedFeeSchedule } from "@/lib/fees/fee-config";
import { LAUNCH_SCHEDULE } from "@/lib/fees/schedule";

export function generateStaticParams() {
  return NOTE_SLUGS.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const note = notes(LAUNCH_SCHEDULE).find((n) => n.slug === slug);
  if (!note) return {};
  return { title: `${note.title} - Splash`, description: note.lede };
}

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
            <div key={c.title} className="jl-card jl-card-sm jn-card">
              <span className="jl-kicker">{c.eyebrow}</span>
              <h3>{c.title}</h3>
              <p>{c.text}</p>
            </div>
          ))}
        </div>
      );
    case "cando":
      return (
        <div className="jn-cards">
          <div className="jl-card jl-card-sm jn-card">
            <h3>The operator can</h3>
            <ul className="jn-list">
              {b.can.map((t) => (
                <li key={t}>
                  <Check size={16} aria-hidden className="jn-yes" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="jl-card jl-card-sm jn-card">
            <h3>The operator can&apos;t</h3>
            <ul className="jn-list">
              {b.cant.map((t) => (
                <li key={t}>
                  <X size={16} aria-hidden className="jn-no" /> {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    case "steps":
      return (
        <ol className="jn-steps">
          {b.items.map((s, i) => (
            <li key={s.title} className="jl-card jl-card-sm">
              <span className="jl-mo-num" aria-hidden>
                {i + 1}
              </span>
              <span>
                <b>{s.title}</b>
                <span>{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
      );
    case "checks":
      return (
        <div className="jl-card jl-card-sm jn-card">
          <h3>{b.title}</h3>
          <ul className="jn-list">
            {b.items.map((t) => (
              <li key={t}>
                <Check size={16} aria-hidden className="jn-yes" /> {t}
              </li>
            ))}
          </ul>
        </div>
      );
    case "callout":
      return (
        <div className="jn-callout">
          <b>{b.title}</b>
          <p>{b.text}</p>
        </div>
      );
    case "flow":
      return (
        <div className="jn-flow" role="img" aria-label={`${b.from[0]}, converted, becomes ${b.to[0]}`}>
          <div className="jl-card jl-card-sm jn-flow-end">
            <Image src="/jade/landing/coin-tron.webp" alt="" width={32} height={32} />
            <span>
              <b>{b.from[0]}</b>
              <span>{b.from[1]}</span>
            </span>
          </div>
          <span className="jn-flow-mid">Converted</span>
          <div className="jl-card jl-card-sm jn-flow-end">
            <Image src="/jade/landing/coin-usdc.webp" alt="" width={32} height={32} />
            <span>
              <b>{b.to[0]}</b>
              <span>{b.to[1]}</span>
            </span>
          </div>
        </div>
      );
    case "receipt":
      return (
        <div className="jl-card jn-receipt">
          <div className="jl-mini-head">
            <span>PAYMENT RECEIPT · SAMPLE</span>
            <span className="jl-pill jl-pill-live">Settled</span>
          </div>
          <div className="jn-receipt-ref">PAY-0142</div>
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

  return (
    <div className="jl jn">
      <header className="jl-teal jn-top">
        <div className="jl-wrap jn-bar">
          <Link href="/" className="jl-brand">
            <Image src="/jade/splash-logo-white.png" alt="" width={28} height={28} />
            Splash
          </Link>
          <span className="jn-bar-end">
            <Link href="/" className="jn-back">
              <ArrowLeft size={16} aria-hidden /> Back to Splash
            </Link>
            <Link href="/signup" className="jl-btn jl-btn-gold jl-btn-sm">
              Open an account
            </Link>
          </span>
        </div>
        <div className="jl-wrap jn-hero">
          <div>
            <span className="jl-kicker">Notes from the desk · {note.tag}</span>
            <h1 className="jl-h2">{note.title}</h1>
            <p className="jl-lede" style={{ maxWidth: 620 }}>
              {note.lede}
            </p>
            <p className="jn-meta">
              {note.minutes} min read · {note.sections.length} sections · For owners and finance teams
            </p>
          </div>
          <Image src={note.art} alt="" width={420} height={300} className="jn-art" priority />
        </div>
      </header>

      <main className="jl-paper jn-body">
        <div className="jl-wrap jn-grid">
          <article>
            {note.sections.map((s, i) => (
              <section key={s.title} id={`s${i + 1}`} className="jn-section" aria-labelledby={`h${i + 1}`}>
                <span className="jn-num">{String(i + 1).padStart(2, "0")}</span>
                <h2 id={`h${i + 1}`}>{s.title}</h2>
                {s.blocks.map((b, k) => (
                  <Block key={k} b={b} />
                ))}
              </section>
            ))}
          </article>
          <aside className="jn-aside">
            <nav className="jl-card jl-card-sm jn-toc" aria-label="On this page">
              <h2>On this page</h2>
              <ol>
                {note.sections.map((s, i) => (
                  <li key={s.title}>
                    <a href={`#s${i + 1}`}>{s.title}</a>
                  </li>
                ))}
              </ol>
            </nav>
            <div className="jl-card jl-card-sm jn-toc">
              <h2>In short</h2>
              <ul className="jn-list">
                {note.short.map((t) => (
                  <li key={t}>
                    <Check size={16} aria-hidden className="jn-yes" /> {t}
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>

        <div className="jl-wrap">
          <h2 className="jn-more-h">More notes</h2>
          <div className="jn-cards">
            {more.map((m) => (
              <Link key={m.slug} href={`/notes/${m.slug}`} className="jl-card jl-card-sm jn-card jn-more">
                <span className="jl-kicker">{m.tag}</span>
                <h3>{m.title}</h3>
                <span className="jl-read" style={{ display: "inline-flex", gap: 6, alignItems: "center", fontWeight: 700, color: "var(--jl-mint-ink)" }}>
                  Read the note <ArrowRight size={15} aria-hidden />
                </span>
              </Link>
            ))}
          </div>
          <div className="jl-card jl-cta" style={{ marginTop: 56 }}>
            <div>
              <h2>Send your first payment today.</h2>
              <p>Your wallet is ready as soon as your business check passes.</p>
              <div className="jl-cta-btns">
                <Link href="/signup" className="jl-btn jl-btn-dark">
                  Open an account <ArrowRight size={18} aria-hidden />
                </Link>
                <Link href="/" className="jl-btn jl-btn-white">
                  Back to Splash
                </Link>
              </div>
            </div>
            <div className="jl-cta-art">
              <Image src="/jade/landing/art-cta-pool.webp" alt="" width={760} height={545} style={{ width: "100%", height: "auto" }} />
            </div>
          </div>
        </div>
      </main>
      <footer className="jl-teal jn-foot">
        <div className="jl-wrap">{BRAND.copyright()} Splash is software, operating as a SaaS. It never holds your money. Not available to US persons.</div>
      </footer>
    </div>
  );
}
