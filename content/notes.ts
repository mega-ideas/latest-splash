import { kindPrice } from '../lib/fees/copy.ts';
import { FEE_KIND, type FeeSchedule } from '../lib/fees/schedule.ts';

/**
 * "Notes from the desk": the three short reads the landing links to
 * (handoff 19 Dec 2026, design/Note-*.dc.html). Prices come from the fee
 * schedule in force, like every other price on a marketing page.
 */

export type NoteBlock =
  | { kind: 'p'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'cards'; items: Array<{ eyebrow: string; title: string; text: string }> }
  | { kind: 'cando'; can: string[]; cant: string[] }
  | { kind: 'steps'; items: Array<{ title: string; text: string }> }
  | { kind: 'checks'; title: string; items: string[] }
  | { kind: 'callout'; title: string; text: string }
  | { kind: 'flow'; from: [string, string]; to: [string, string] }
  | { kind: 'receipt'; rows: Array<[string, string]> }
  | { kind: 'defs'; items: Array<{ title: string; text: string }> };

export type NoteSection = { title: string; blocks: NoteBlock[] };

export type Note = {
  slug: 'security' | 'routes' | 'records';
  tag: string;
  title: string;
  lede: string;
  minutes: number;
  sections: NoteSection[];
  short: string[];
};

export const NOTE_SLUGS = ['security', 'routes', 'records'] as const;

export function notes(schedule: FeeSchedule, { feesOn = true }: { feesOn?: boolean } = {}): Note[] {
  const chain = feesOn ? `The Splashz fee is ${kindPrice(schedule, FEE_KIND.CROSS_CHAIN)}, shown before you approve.` : 'No Splashz fee is charged yet, and any fee is shown before you approve.';
  const business = kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS);
  return [
    {
      slug: 'security',
      tag: 'Security',
      title: "Why Splashz can't hold your money",
      lede: "Your money sits in your business's own wallet on Sui. Splashz runs the software around it, but it has no key that can move your money on its own.",
      minutes: 3,
      sections: [
        {
          title: 'Your money stays in your wallet',
          blocks: [
            { kind: 'p', text: "When you open an account, your owners set up a business wallet on Sui together. It's a shared wallet, often called a multisig: it only signs when the number of owners you chose agree." },
            { kind: 'p', text: "Your money sits in that wallet the whole time. It never passes through a Splashz account, so there's nothing for Splashz to hold, lend or lose." },
          ],
        },
        {
          title: 'Only two ways money can leave',
          blocks: [
            {
              kind: 'cards',
              items: [
                { eyebrow: 'Way one', title: 'Your owners sign', text: 'Enough owners approve the payment from the business wallet. Payments to other chains always go this way.' },
                { eyebrow: 'Way two', title: 'A spending rule pays', text: 'Your wallet can sign a rule for everyday payments on Sui: who can pay, who can be paid, and how much. The rule pays inside those limits and nowhere else.' },
              ],
            },
            { kind: 'p', text: "Every change to a spending rule is signed by the wallet itself. A rule can only grow while the account isn't frozen. Cutting one back is always allowed." },
          ],
        },
        {
          title: "What Splashz's operator can and can't do",
          blocks: [
            { kind: 'p', text: "To carry out payments for you, Splashz runs one operator key, kept in a managed key service. It's there to carry out decisions, not to make them." },
            {
              kind: 'cando',
              can: ['Carry out a payment an owner approved and named it for.', 'Pay the Sui network fee for your wallet, within a daily cap.'],
              cant: ['Start a payment.', 'Approve a payment.', 'Change who gets paid.', 'Pay more than the approved total.', "Pay after the approval's deadline."],
            },
          ],
        },
        {
          title: 'Every approval has a limit and a deadline',
          blocks: [
            { kind: 'p', text: 'When an owner approves a payment, the approval names the most that can leave: the amount plus the Splashz fee they were shown. It also names the deadline of the quote.' },
            { kind: 'p', text: 'Past either the limit or the deadline, the approval can no longer be used.' },
            { kind: 'p', text: 'If your spending rules remove anything, such as a payee or a spender, open approvals stop working too.' },
          ],
        },
        {
          title: 'Bigger payments get a second look',
          blocks: [
            { kind: 'p', text: "You choose a threshold. When a payment, added to what you've already paid that recipient in the current window, goes above it, an owner has to approve it as well." },
            { kind: 'p', text: "The window is 24 hours by default. Removing someone and adding them back doesn't reset the count." },
          ],
        },
        {
          title: 'Ready for post-quantum keys',
          blocks: [
            { kind: 'p', text: 'One day a new kind of computer may be able to break the signatures the world uses now. Your wallet is on Sui, and Sui already accepts the newer, post-quantum kind on its main network, alone or as one of the keys in a shared wallet.' },
            { kind: 'p', text: "Phones and laptops can't make a post-quantum passkey for Sui yet. When they can, you add one to your wallet and keep the same business account." },
          ],
        },
        {
          title: 'Any owner can freeze Splashz out',
          blocks: [
            { kind: 'p', text: 'Any one owner can freeze the account. That stops every way Splashz can move money for you: payments, spending rules and staff access.' },
            { kind: 'callout', title: 'A freeze never locks your wallet.', text: "Your owners hold the only keys, so Splashz can't take your money or keep it. Only your wallet, signed by your owners, can lift an owner's freeze." },
          ],
        },
        {
          title: 'Changes on our side come with notice',
          blocks: [
            { kind: 'p', text: "Splashz's payment contracts, and its list of supported assets, apps and bridges, are controlled by a group of keys, never one person. Every proposed upgrade or new addition alerts every owner 24 hours before it can take effect. Removals happen at once." },
          ],
        },
        {
          title: 'Plan for lost keys',
          blocks: [{ kind: 'callout', title: "Splashz can't recover a wallet for you", text: 'It never had your keys. When you set up, choose enough owners, and keep a backup key with someone you trust, such as your lawyer. It cannot pay anyone. It helps you replace a key that was lost.' }],
        },
      ],
      short: ['Your owners control the business wallet.', 'Splashz can only carry out a payment an owner approved.', 'Every approval has a limit and a deadline.', 'Any one owner can freeze Splashz out.'],
    },
    {
      slug: 'routes',
      tag: 'Routes',
      title: 'USDT on Tron, USDC on Sui',
      lede: "Your customers pay in the dollars they already hold. Here's how USDT sent on Tron ends up as USDC in your Splashz wallet, and what you see on the way.",
      minutes: 2,
      sections: [
        {
          title: 'Same dollar, different networks',
          blocks: [
            { kind: 'p', text: "USDT and USDC exist on many blockchains. A dollar on Tron is worth the same as a dollar on Sui, but the two live on different networks and can't be mixed directly." },
            { kind: 'p', text: 'Your Splashz balance lives on Sui. So money from another network is converted and moved on the way in, and you hold one dollar balance instead of five.' },
            { kind: 'flow', from: ['USDT on Tron', 'Sent from any wallet'], to: ['USDC on Sui', 'In your Splashz wallet'] },
          ],
        },
        {
          title: 'What happens when you send',
          blocks: [
            {
              kind: 'steps',
              items: [
                { title: 'Pick the coin and network', text: "In Splashz, choose what you're sending, like USDT on Tron. Splashz shows the address to send to and the route's fee." },
                { title: 'Send from any wallet or exchange', text: 'Use the wallet or exchange you already have, on the network Splashz showed you.' },
                { title: "It's converted to USDC", text: 'The route swaps USDT for USDC and moves it to Sui. This usually takes a few minutes.' },
                { title: 'It lands in your wallet', text: 'Your balance shows it as USDT from Tron, now held as USDC, so your records keep where it came from.' },
              ],
            },
          ],
        },
        {
          title: 'What it costs',
          blocks: [
            { kind: 'strong', text: 'Splashz adds no fee to a top-up.' },
            { kind: 'p', text: 'The route charges its own fee, and you see it before you send. Network costs on Sui are paid in USDC, so you never need to buy SUI.' },
          ],
        },
        {
          title: 'Check before you send',
          blocks: [
            {
              kind: 'checks',
              title: 'Three checks before every top-up',
              items: [
                'Send on the network Splashz shows. Coins sent on the wrong network may not arrive.',
                'Copy the address from Splashz, and check its first and last few characters.',
                'Send only from a wallet your business has saved. From a new one, send a small amount first.',
              ],
            },
          ],
        },
        {
          title: 'Paying out to other chains',
          blocks: [{ kind: 'p', text: `Going the other way, a payment to a wallet on another chain sends USDC and is always signed by your owners, never by a spending rule. ${chain}` }],
        },
      ],
      short: ['Send USDC or USDT from Ethereum, Solana or Tron.', 'It lands as USDC in your Splashz wallet on Sui.', "Splashz adds no fee to a top-up. The route's fee is shown before you send.", 'Your balance keeps a line for where it came from.'],
    },
    {
      slug: 'records',
      tag: 'Records',
      title: 'What a payment receipt should prove',
      lede: "A payment isn't finished when the money moves. Your accountant, your auditor and the business you paid all need to see the same proof. Here's what every Splashz receipt carries.",
      minutes: 2,
      sections: [
        {
          title: 'Every receipt, one shape',
          blocks: [
            { kind: 'p', text: 'This is what a settled payment looks like. Your team, your accountant and the business you paid all see the same receipt.' },
            {
              kind: 'receipt',
              rows: [
                ['Paid to', 'Kinabalu Trading Co.'],
                ['Amount', '5,000.00 USDC'],
                ['Splashz fee', business],
                ['Approved by', 'A. Rahman, M. Santos'],
                ['Sui transaction', '8fK2…pQ9w'],
                ['Documents', 'invoice-0142.pdf, encrypted'],
              ],
            },
          ],
        },
        {
          title: "What's on it",
          blocks: [
            {
              kind: 'defs',
              items: [
                { title: 'Reference and status', text: 'Every payment gets a reference, like PAY-0142, and a status you can follow, from on the way to settled. Bank payouts also show when the money was credited.' },
                { title: 'Who paid, and who was paid', text: "Your business, and the payee's verified name. Wallet addresses are shown shortened." },
                { title: 'The amounts', text: 'What you sent and the Splashz fee. For a bank payout, also what they received, the rate and any partner fees.' },
                { title: 'Who approved it', text: 'Which owners signed, and when.' },
                { title: 'The Sui transaction', text: 'A link to the transaction on a public Sui explorer.' },
                { title: 'The documents', text: 'The invoice or files you attached, stored encrypted. Only people you allow can open them.' },
              ],
            },
          ],
        },
        {
          title: 'Proof anyone can check',
          blocks: [
            { kind: 'p', text: 'A bank statement is something you have to trust. A Splashz receipt points at a public Sui transaction.' },
            { kind: 'p', text: 'The business you paid, your auditor or anyone you share it with can see that the payment happened, for how much and when.' },
          ],
        },
        {
          title: 'A daily fingerprint',
          blocks: [{ kind: 'p', text: "Once a day, Splashz seals that day's records, stores them on Walrus and writes their fingerprint to Sui. If a record were changed afterwards, it would no longer match." }],
        },
        {
          title: 'Share it in one link',
          blocks: [{ kind: 'p', text: 'Send a receipt to the business you paid, or to your accountant, as a link. It opens that one receipt without signing in, for a month, and you can revoke it at any time. Only settled payments can be shared.' }],
        },
      ],
      short: ['Who was paid, and who approved it.', 'How much, in which coin, and the fee.', 'The Sui transaction, which anyone can check.', 'The documents, stored encrypted.'],
    },
  ];
}
