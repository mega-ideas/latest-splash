'use client';

import { BadgeCheck, Check } from 'lucide-react';
import '@/styles/jade-batch.css';

import { Modal } from '../transfer/ui';

const STEPS = [
  { title: 'Upload your sheet', body: 'A CSV or Excel file with a recipient, an amount in USDC and a reference on each row: up to 20 payments. A recipient is someone you have already saved in Recipients, or a business on Splashz by its registered name.' },
  { title: 'Splashz checks every row', body: 'Each recipient is matched to your saved recipients and screened against sanctions lists, and each row gets its own answer, with the fee from Splashz’s published schedule. A sheet can never add a new payee: it only names people you have saved.' },
  { title: 'Your owners approve once', body: 'The wallets and businesses on Splashz in a batch are one Sui transaction, so your owners sign it once on their own devices, each seeing every payment first. An exchange or a bank account is paid on its own, with the same checks as in Transfer. A team member can prepare a batch; an owner then starts the signatures.' },
  { title: 'The batch is sent', body: 'Once enough owners have signed, Splashz sends the transaction. Every payment in it is paid, or none is. A payment made on its own keeps its own status, so one that is not made never undoes the others.' },
  { title: 'You get a receipt for each payment', body: 'One receipt per recipient, plus the batch total and a CSV for your accountant.' },
];

const RECEIPT = ['A receipt number for each payment', 'What each recipient received', 'Splashz’s fee on each payment, as charged', 'Who approved the batch', 'The Sui transaction, with a link to check it', 'One file for your accountant'];

/**
 * "How it works" for batch payouts: the same pop-up as Transfer (its Esc, close X, backdrop click and focus return), dressed in
 * Jade by styles/jade-batch.css through .jb-modal: a margin from the screen's edges, a max height, and a body that scrolls
 * inside. Nothing in it is a number Splash has not charged.
 */
export default function HowItWorks({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Many payments, one approval" eyebrow="How it works" wide>
      <div className="jb-modal">
        <ol className="space-y-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3.5 rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--jd-ink)] bg-[var(--jd-teal-deep)] text-[15px] font-extrabold text-white" aria-hidden="true">{i + 1}</span>
              <div className="min-w-0">
                <h3 className="text-[16px] font-extrabold text-[var(--jd-ink)]">{step.title}</h3>
                <p className="mt-1 text-[15px] leading-6 text-[var(--jd-sub)]">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <section aria-labelledby="hiw-batch-receipt" className="mt-5 rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-[var(--jd-mint-bg)] p-4">
          <p className="text-[14px] font-bold text-[var(--jd-sub)]">The receipts</p>
          <h3 id="hiw-batch-receipt" className="mt-1 flex items-center gap-2 text-[17px] font-extrabold text-[var(--jd-ink)]">
            Proof for every payment in the batch
            <BadgeCheck className="h-5 w-5" aria-hidden="true" />
          </h3>
          <ul className="mt-3 grid gap-x-6 gap-y-2 text-[15px] text-[var(--jd-text)] sm:grid-cols-2">
            {RECEIPT.map((line) => (
              <li key={line} className="flex gap-2"><Check className="mt-1 h-4 w-4 shrink-0 text-[var(--jd-ink)]" aria-hidden="true" />{line}</li>
            ))}
          </ul>
          <p className="mt-3 text-[14px] leading-5 text-[var(--jd-sub)]">Anyone with the transaction link can look the batch up on Sui without signing in.</p>
        </section>
      </div>
    </Modal>
  );
}
