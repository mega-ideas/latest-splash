/**
 * The confidential check: what a run looks like, and the result file and log
 * made from it. No I/O and no secrets: the server removes the partner key,
 * the user session and the passkey's signature before anything is put in a
 * run (lib/server/confidential-check.ts). Shared by the server and the page.
 */

export const STEP_ORDER = ['R1', 'S1', 'S2', 'P1', 'P2', 'R2', 'R3', 'R4', 'R5'] as const;
/** BACK is not in the order: it may be used at any point, so that money is not left behind when a run stops. */
export type StepId = (typeof STEP_ORDER)[number] | 'BACK';
export const ALL_STEPS: readonly StepId[] = [...STEP_ORDER, 'BACK'];

/**
 * R1 comes first, before S1 and S2: NEAR answers a dry quote into or out of a
 * Confidential balance with 401 "User authentication is required for
 * confidential intent quotes" until the passkey has signed in (seen on
 * 22 Dec 2026), so there is no S1 without the account.
 *
 * P1 and P2 are R3 and R4 with nothing in the balance, before any money goes
 * in: a refusal for the balance means the signature was not what stopped it.
 */
export const STEPS: Readonly<Record<StepId, { title: string; pass: string }>> = {
  R1: { title: 'Show the passkey account', pass: 'The account shows and can be copied.' },
  S1: { title: 'Dry quote: BNB Chain USDT into the Confidential balance', pass: 'A quote returns.' },
  S2: { title: 'Dry quote: Confidential USDC out to BNB Chain USDT', pass: 'A quote returns.' },
  P1: { title: 'Practice for R3: read the balance while it is empty', pass: 'NEAR gives the balance.' },
  P2: { title: 'Practice for R4: sign and submit a payout while the balance is empty', pass: 'NEAR refuses for the balance, or takes the message. A refusal for the signature fails it, and the run stops before any money goes in.' },
  R2: { title: 'Money in: send USDT on BNB Chain to the address NEAR gives', pass: 'Status reaches SUCCESS.' },
  R3: { title: 'Read the private balance with the passkey', pass: 'The balance shows what R2 delivered.' },
  R4: { title: 'Pay out from the Confidential balance to BNB Chain', pass: 'SUCCESS, and a BNB Chain transaction to your address with the right token contract and amount.' },
  R5: { title: 'Send the rest to your Sui address', pass: 'It arrives, and the private balance reads about zero.' },
  BACK: { title: 'Send it back to my Sui address', pass: 'It arrives, and the private balance reads about zero.' },
};

/** What a click confirms: exactly what was on the screen. The server compares all three. */
export type Confirm = { amount: string; asset: string; recipient: string };
export type ConfirmShown = Confirm & { heading: string; amountText: string; assetLabel: string; recipientLabel: string; button: string };

/** `noted`: gone past without NEAR's own answer: on the person's click, because it could not be tried, or (R2) because the balance showed it instead. */
export type StepStatus = 'not_run' | 'needs_confirm' | 'waiting' | 'passed' | 'noted' | 'failed';
/** What P2 showed about a passkey signature at submit-intent. */
export type Practice = 'balance' | 'accepted' | 'signature' | 'unclear';
export type Tx = { chain: 'BNB Chain' | 'Sui'; what: string; hash: string; url: string };
export type StepView = {
  status: StepStatus;
  notes: string[];
  /** NEAR's own words, when it refused or failed. */
  nearError: string | null;
  /** The last status NEAR gave for this step's swap. */
  nearStatus: string | null;
  txs: Tx[];
  startedAt: string | null;
  endedAt: string | null;
  /** When NEAR first said it had seen the money. */
  seenAt: string | null;
};
export type Exchange = {
  at: string;
  step: string;
  label: string;
  request: { method: string; url: string; headers: Record<string, string>; body?: unknown };
  response: { status: number; body: unknown } | { error: string };
};
export type Minimum = { lane: string; lowestAccepted: string | null; firstRefused: string | null; nearError: string | null };
export type RunView = {
  startedAt: string;
  accountId: string;
  bnbAddress: string;
  suiAddress: string;
  amountIn: string;
  amountOut: string;
  steps: Record<StepId, StepView>;
  stoppedAt: StepId | null;
  /** The next click that needs confirming, and what it confirms. */
  confirm: (ConfirmShown & { step: StepId | 'sign-in'; action: 'quote' | 'sign' | 'accept' }) | null;
  deposit: { address: string; amountText: string; sendBefore: string } | null;
  privateBalance: string | null;
  practice: Practice | null;
  minimums: Minimum[];
  log: Exchange[];
};

export const newStep = (): StepView => ({ status: 'not_run', notes: [], nearError: null, nearStatus: null, txs: [], startedAt: null, endedAt: null, seenAt: null });

export const shortened = (s: string): string => (s.length > 14 ? `${s.slice(0, 6)}...${s.slice(-4)}` : s);

/** A whole number of smallest units, written with its decimal point. No floating point. */
export function unitsText(units: string, decimals: number): string {
  if (!/^\d+$/.test(units)) return units;
  const padded = units.padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals).replace(/^0+(?=\d)/, '');
  const rest = padded.slice(-decimals).replace(/0+$/, '');
  return rest ? `${whole}.${rest}` : whole;
}

function seconds(from: string | null, to: string | null): string {
  if (!from || !to) return '';
  const s = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000);
  return Number.isFinite(s) && s >= 0 ? `${s} s` : '';
}

const WORD: Record<StepStatus, string> = { not_run: 'not run', needs_confirm: 'not finished', waiting: 'not finished', passed: 'PASS', noted: 'no answer', failed: 'FAIL' };

/** U1 to U4, from what happened and nothing else. */
export function answers(run: RunView): Array<{ id: string; question: string; answer: string }> {
  const s = run.steps;
  const of = (id: StepId, yes: string, no: string) => (s[id].status === 'passed' ? yes : s[id].status === 'failed' ? `${no} NEAR said: ${s[id].nearError ?? 'nothing that was recorded; see the notes.'}` : 'Not answered by this run.');
  const signature: Record<Practice, string> = {
    balance: 'Probably. With an empty balance NEAR refused the payout for the balance, not for the signature. Only R4 proves it.',
    accepted: 'Yes. NEAR took the signed message.',
    signature: `No, by NEAR\u2019s own words: ${s.P2.nearError ?? ''}`,
    unclear: `Not clear. NEAR said: ${s.P2.nearError ?? 'nothing that was recorded.'}`,
  };
  return [
    { id: 'P2', question: 'Does submit-intent take a passkey signature?', answer: s.R4.status === 'passed' ? 'Yes. R4 was signed by the passkey and paid.' : run.practice ? signature[run.practice] : 'Not answered by this run.' },
    { id: 'U1', question: 'Can a passkey account hold a private balance?', answer: (s.R2.status === 'passed' || s.R2.status === 'noted') && s.R3.status === 'passed' ? 'Yes. R2 delivered to it and R3 read it.' : s.R2.status === 'passed' ? 'Probably. R2 reached SUCCESS, but R3 has not shown the balance.' : s.S1.status === 'failed' ? of('S1', '', 'Not shown: the dry quote failed.') : of('R2', '', 'Not shown: R2 failed.') },
    { id: 'U2', question: 'Can the passkey read the private balance?', answer: of('R3', 'Yes.', 'Not shown: R3 failed.') },
    { id: 'U3', question: 'Can the private balance pay out to BNB Chain?', answer: of('R4', 'Yes, by NEAR\u2019s status and the transaction above. Check that transaction on the explorer.', 'Not shown: R4 failed.') },
    { id: 'U4', question: 'What is the minimum?', answer: run.minimums.length ? run.minimums.map((m) => `${m.lane}: ${m.lowestAccepted ? `${m.lowestAccepted} was quoted` : 'nothing was quoted'}${m.firstRefused ? `, ${m.firstRefused} was refused (${m.nearError ?? 'no reason given'})` : ', and nothing smaller was refused'}`).join('. ') + '.' : 'Not answered by this run.' },
  ];
}

/** The text of docs/CONFIDENTIAL-CHECK-RESULT.md. Accounts are shortened; no request, key or token is in it. */
export function resultMarkdown(run: RunView, checkedByEye: { R4: boolean; R5: boolean; BACK: boolean }): string {
  const out: string[] = ['# Confidential check result', ''];
  const used = ALL_STEPS.filter((id) => id !== 'BACK' || run.steps.BACK.startedAt !== null);
  out.push(`- Started: ${run.startedAt}`, `- Passkey account: ${shortened(run.accountId)}`, `- Money in: ${unitsText(run.amountIn, 18)} USDT on BNB Chain`, `- Money out: ${unitsText(run.amountOut, 6)} USDC, then the rest`);
  out.push(`- Stopped at: ${run.stoppedAt ?? 'did not stop'}`, '');
  out.push('| Step | What | Result | NEAR status | Time |', '|---|---|---|---|---|');
  for (const id of used) {
    const st = run.steps[id];
    const seen = seconds(st.seenAt, st.endedAt);
    out.push(`| ${id} | ${STEPS[id].title} | ${id === 'R2' && st.status === 'noted' ? 'arrived, by the balance' : WORD[st.status]} | ${st.nearStatus ?? ''} | ${seconds(st.startedAt, st.endedAt)}${seen ? ` (${seen} after NEAR saw the money)` : ''} |`);
  }
  const failed = used.filter((id) => run.steps[id].status === 'failed');
  out.push('', '## NEAR\u2019s exact words on each failure', '');
  if (failed.length === 0) out.push('No step failed.');
  if (run.practice && run.practice !== 'signature' && run.steps.P2.nearError) out.push('', 'P2, where a refusal was expected:', '', '```', run.steps.P2.nearError, '```', '');
  for (const id of failed) out.push(`${id}:`, '', '```', run.steps[id].nearError ?? run.steps[id].notes.at(-1) ?? 'Nothing recorded.', '```', '');
  out.push('', '## Transactions', '');
  const txs = used.flatMap((id) => run.steps[id].txs.map((t) => ({ id, ...t })));
  if (txs.length === 0) out.push('None.');
  for (const t of txs) out.push(`- ${t.id}, ${t.what}, ${t.chain}: \`${t.hash}\``);
  out.push('', `- R4 checked on the explorer by eye: ${checkedByEye.R4 ? 'yes' : 'no'}`, `- R5 checked on the explorer by eye: ${checkedByEye.R5 ? 'yes' : 'no'}`);
  if (used.includes('BACK')) out.push(`- BACK checked on the explorer by eye: ${checkedByEye.BACK ? 'yes' : 'no'}`);
  out.push('', '## Answers', '');
  for (const a of answers(run)) out.push(`- ${a.id}. ${a.question} ${a.answer}`);
  out.push('', '## Notes', '');
  for (const id of used) for (const n of run.steps[id].notes) out.push(`- ${id}: ${n}`);
  out.push('', 'One payment in and one payment out are easy to pair by amount and time. A pass shows the plumbing works. It does not show privacy at volume.', '');
  return out.join('\n');
}

/** The running log, as text to copy. */
export function logText(run: RunView): string {
  return run.log.map((e) => [`[${e.at}] ${e.step} ${e.label}`, `REQUEST ${e.request.method} ${e.request.url}`, JSON.stringify({ headers: e.request.headers, ...(e.request.body === undefined ? {} : { body: e.request.body }) }, null, 2), `RESPONSE ${'status' in e.response ? e.response.status : 'none'}`, JSON.stringify('status' in e.response ? e.response.body : e.response.error, null, 2)].join('\n')).join('\n\n');
}
