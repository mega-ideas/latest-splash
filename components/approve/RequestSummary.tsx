import { FileText } from 'lucide-react';

export type SummaryText = { headline: string; lines: string[] };

/**
 * What the owner who asked said this request is for, in plain words: for the
 * allowance that lets a schedule pay automatically, the exact payments, how often
 * they run, the limits, the end date and how to stop. Every owner who signs reads
 * the same text the requester confirmed. It sits beside the review of the
 * transaction itself, never in place of it: the bytes are decoded on this device
 * and that is what the passkey signs.
 */
export default function RequestSummary({ text }: { text: SummaryText }) {
  const rest = text.lines.slice(1);
  return (
    <section aria-label="What the owner who asked said this is for" className="jd-ap-card is-quiet is-pad">
      <h2 className="jd-ap-asked-label">
        <FileText className="h-4 w-4" aria-hidden="true" />
        What was asked for
      </h2>
      <p className="jd-ap-h3 mt-2">{text.headline}</p>
      {rest.length > 0 ? (
        <ul className="jd-ap-asked-list">
          {rest.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : null}
      <p className="jd-ap-meta mt-3">This is the summary the owner who asked confirmed. The review below is read from the transaction on this device. Sign only if the two agree.</p>
    </section>
  );
}
