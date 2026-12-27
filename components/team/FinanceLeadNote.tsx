import { FINANCE_LEAD_NAME, financeLeadWords } from '@/lib/team/view';
import '@/styles/jade-team.css';

/**
 * Who the Finance lead is and, in plain words, what the role can and cannot
 * do, including on the chain. The words are lib/team/view.ts's, which the
 * tests hold to the server's rules.
 */
export default function FinanceLeadNote({ leadName }: { leadName: string | null }) {
  const words = financeLeadWords();
  return (
    <div className="jd-tm space-y-2 rounded-xl jd-tm-tile-on p-3">
      <h3 className="text-[15px] font-extrabold jd-tm-ink">{FINANCE_LEAD_NAME}</h3>
      <p className="text-[15px] leading-6 jd-tm-text">
        {leadName ? <>{leadName} is the {FINANCE_LEAD_NAME}.</> : <>No one is the {FINANCE_LEAD_NAME} yet.</>} One approver can run the team day to day, so an owner does not have to. It is not a second owner.
      </p>
      <details className="group">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-[15px] font-semibold jd-tm-link underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2">
          What the {FINANCE_LEAD_NAME} can and cannot do
        </summary>
        <div className="space-y-3 pb-1 pt-1 text-[15px] leading-6 jd-tm-text">
          <div>
            <p className="font-semibold">Can</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">{words.can.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
          <div>
            <p className="font-semibold">Cannot</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">{words.cannot.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
          <div>
            <p className="font-semibold">On the chain</p>
            <p className="mt-1">{words.chain}</p>
          </div>
        </div>
      </details>
    </div>
  );
}
