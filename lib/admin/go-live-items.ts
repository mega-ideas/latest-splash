/**
 * What is left before Splashz can move real money, in plain words, for the staff console's Go-live page (Sky, 29 Dec 2026).
 *
 * Sky and Sebastian read it together, so every line says who does it, what stays closed without it, and what to do. The long version,
 * with the commands and the names of the settings, is docs/MAINNET-HANDOVER.md. What the server can see for itself is marked in
 * lib/server/go-live-list.ts, by id.
 *
 * Plain words only, no setting's value, and nothing here that would help somebody attack the site: this file is public.
 */
export type GoLiveItem = {
  id: string;
  title: string;
  who: 'Sky' | 'Sebastian' | 'Sky and Sebastian';
  /** What stays closed, or goes wrong, without it. */
  without: string;
  /** What to do, in one or two sentences. */
  todo: string;
};

export type GoLiveGroup = { id: string; title: string; lead: string; items: readonly GoLiveItem[] };

export const GO_LIVE_MUST: readonly GoLiveGroup[] = [
  {
    id: 'contracts',
    title: 'Contracts',
    lead: 'The rules that move the money. They come first, because they take the longest.',
    items: [
      { id: 'merge', title: 'Merge the open pull requests', who: 'Sebastian', without: 'The live site would be an old version of Splashz.', todo: 'Merge them in the order written in the handover file, then tell Sky after the first six.' },
      { id: 'review', title: 'An outside firm checks the contracts', who: 'Sky and Sebastian', without: 'We do not put the contracts on the real network. A mistake in them can cost customers money.', todo: 'Choose a firm and book it. It reads four packages at one exact version.' },
      { id: 'signer', title: 'Choose the third signer', who: 'Sky', without: 'We cannot make the shared company wallets. They need three people, and two of them sign.', todo: 'Choose somebody you trust who is not on the same laptop or in the same house.' },
      { id: 'multisigs', title: 'Make the two shared company wallets', who: 'Sky and Sebastian', without: 'Nobody can set our prices or turn on an approved company.', todo: 'Each person makes a key on their own computer and shares only the public part. One wallet decides, the other receives our fees.' },
      { id: 'publish', title: 'Put the contracts on the real network', who: 'Sebastian', without: 'No business wallet and no payment. This is the “Splashz package” line in the checks below.', todo: 'Publish the four packages in order, then put their ids in the server’s settings. It takes two days, because prices wait 24 hours.' },
      { id: 'fee', title: 'Say which wallet receives our fees', who: 'Sky and Sebastian', without: 'We are paid nothing: every payment goes out with no fee.', todo: 'On day two, two people sign the price list. It sets the fee wallet at the same time.' },
    ],
  },
  {
    id: 'safety',
    title: 'Safety',
    lead: 'The server refuses real money until these are on.',
    items: [
      { id: 'sanctions', title: 'Check wallets against the sanctions list', who: 'Sebastian', without: 'We could send money to somebody the law forbids. The server does not start on the real network without it.', todo: 'Turn on the free US Treasury list. A paid service such as Chainalysis can come later.' },
      { id: 'seal', title: 'Lock the payment records (Seal and Walrus)', who: 'Sebastian', without: 'Every payment is refused, because each one writes a locked record first.', todo: 'Choose at least two key servers that we do not run, and a paid Walrus publisher. The choice cannot change after the first real payment.' },
      { id: 'devices', title: 'Test the passkey on three devices', who: 'Sky', without: 'Business wallets stay off on the real network.', todo: 'Repeat the phone test when the contracts are on the test network, then write down the result. Sebastian turns the switch on after that.' },
      { id: 'papers', title: 'A key that locks company papers', who: 'Sebastian', without: 'A company cannot upload its papers, so nobody can be approved.', todo: 'Make a new key for the live server and keep a copy somewhere else. If it is lost, the papers can never be read again.' },
      { id: 'operator', title: 'Keep the server’s own key at Amazon (AWS KMS)', who: 'Sebastian', without: 'The server does not start. It refuses a key that is written in its settings.', todo: 'Make the key inside AWS KMS. The server may use it to sign, but can never read it.' },
    ],
  },
  {
    id: 'server',
    title: 'Server',
    lead: 'The computer that runs the site.',
    items: [
      { id: 'address', title: 'Put the site on splashz.xyz', who: 'Sebastian', without: 'Passkeys belong to one address. A wallet made on another address does not work here.', todo: 'Start a new server and point the address to it. Never change the passkey address later.' },
      { id: 'database', title: 'A new database with a backup', who: 'Sebastian', without: 'Nobody can sign in, and payments have no history.', todo: 'Make a new one for the live site only, run every change to it before the site starts, and try one restore.' },
      { id: 'attacks', title: 'Protect the site from attacks', who: 'Sebastian', without: 'One person could make the site slow or closed for everybody.', todo: 'Follow part 8 of the handover file, then ask an outside person to test the site.' },
      { id: 'gas', title: 'Put some SUI in the server’s wallet', who: 'Sky and Sebastian', without: 'No payment can be sent. Splashz pays the small network cost for customers.', todo: 'Turn the switch on, then send SUI to the server’s address and look at it every week.' },
      { id: 'timers', title: 'Turn on the timers', who: 'Sebastian', without: 'The sanctions list gets old after two days and money is held. Alerts and slow signatures stop too.', todo: 'Set the eight timers from part 7 of the handover file.' },
      { id: 'alerts', title: 'Send alerts to a chat that both of you read', who: 'Sky and Sebastian', without: 'If something goes wrong at night, nobody knows until a customer writes.', todo: 'Make one chat for alerts and put its address in the server’s settings.' },
    ],
  },
  {
    id: 'people',
    title: 'People',
    lead: 'What customers and staff need on the first day.',
    items: [
      { id: 'email', title: 'Sending email', who: 'Sebastian', without: 'Nobody gets a code, an invitation or a new password.', todo: 'Set up Resend for splashz.xyz and send one test message.' },
      { id: 'google', title: 'Continue with Google', who: 'Sky and Sebastian', without: 'People can still use email and a password. The Google button is hidden.', todo: 'Make a new Google client for the live site from a company account, and open it to people outside our company.' },
      { id: 'staff', title: 'A login for each of us in this console', who: 'Sky and Sebastian', without: 'We share one login, so nobody can see who approved what.', todo: 'Add each person under Staff. One checks companies, one runs money. The shared login closes by itself.' },
      { id: 'zeke', title: 'Zeke’s key', who: 'Sebastian', without: 'Zeke answers only from his own written answers.', todo: 'Open a company account at Anthropic, set a monthly limit, and put the key in the server’s settings.' },
      { id: 'lawyer', title: 'A lawyer reads our rules and countries', who: 'Sky', without: 'We could open an account for a company in a country where we may not.', todo: 'Give the lawyer the country list, the terms and the privacy page.' },
      { id: 'first', title: 'The real test: our own company with 5 USDC', who: 'Sky and Sebastian', without: 'The first customer would find the mistakes, not us.', todo: 'Open sign-up for a few minutes for us two, then close it. Get approved, add 5, pay 1, take out 1, and try the stop button.' },
      { id: 'open', title: 'Tell people they can join', who: 'Sky', without: 'New people cannot make an account. That is right while we test.', todo: 'Do this last, only after our own test passed. Then open sign-up and tell people.' },
    ],
  },
];

export const GO_LIVE_LATER: GoLiveGroup = {
  id: 'later',
  title: 'These can wait',
  lead: 'The first launch works without them.',
  items: [
    { id: 'whatsapp', title: 'WhatsApp codes (Twilio)', who: 'Sebastian', without: 'Approval codes do not come by WhatsApp. People approve with their passkey.', todo: 'Only if customers ask for it.' },
    { id: 'chainalysis', title: 'Paid wallet checks (Chainalysis)', who: 'Sky', without: 'We use the free US Treasury list.', todo: 'Decide with the lawyer how much more we need.' },
    { id: 'near', title: 'Add money from other networks', who: 'Sky and Sebastian', without: 'Customers can add only USDC that is already on Sui.', todo: 'Sky sends the NEAR key in a password manager. Turn on one network at a time, after one small real test on the live site.' },
    { id: 'microsoft', title: 'Continue with Microsoft', who: 'Sebastian', without: 'The Microsoft button is hidden.', todo: 'It works like Google, with its own client.' },
    { id: 'enoki', title: 'Enoki', who: 'Sebastian', without: 'Nothing. The server pays the network cost by itself.', todo: 'Leave it empty.' },
    { id: 'errors', title: 'A tool that collects errors', who: 'Sebastian', without: 'We learn about an error from the alerts or from a customer.', todo: 'Not built yet. Choose one, for example Sentry, after the launch.' },
    { id: 'bank', title: 'Pay to a bank account', who: 'Sky', without: 'Customers pay in USDC only.', todo: 'Needs a partner with a licence in each country.' },
  ],
};
