/**
 * The step-by-step guides of the dashboard (Sky, 29 Dec 2026: "step 1, and then step 2, step 3 … which button to click, what you
 * need to key in").
 *
 * Who they are for: somebody who has never done this, who reads slowly, or who finds a full page hard to take in. So the rules are:
 *   - one step is one action, and its title says the action;
 *   - a button is named with the exact words on it, never "the button below";
 *   - short sentences, no figures of speech, nothing that needs guessing;
 *   - what happens after the step is said, so nobody wonders if it worked.
 *
 * `press`, `field` and `look` are how the page finds the thing the step is about and puts its number on it. `from` lists the files
 * that hold those words: tests/guides.test.mjs fails when a button is renamed and its guide is not.
 */

export type GuideStep = {
  title: string;
  body: string;
  /** Words on the button, link or tab. More than one when the word depends on who you are; the first one on the page is used. */
  press?: readonly string[];
  /** The label of the box to fill in. */
  field?: string;
  /** What to type in it. */
  example?: string;
  /** A part of the page to look at (CSS selectors, the first one on the page is used). */
  look?: readonly string[];
  /** The step happens outside the page: in a window of the phone or laptop, or in another app. */
  away?: boolean;
  /** Why the thing may not be on the page, and the guide that puts it there. */
  missing?: { text: string; guide?: string };
};

export type Guide = {
  id: string;
  /** The page it belongs to, for the menu of guides. */
  group: string;
  /** What the person wants to do, in their words. */
  name: string;
  /** Where it starts. A hash opens the right tab. */
  start: string;
  steps: readonly GuideStep[];
  from: readonly string[];
};

const SIGN: GuideStep = {
  title: 'Sign it',
  body: 'Press Review and sign. Read the amount one more time, then press Sign with your passkey. Your phone or laptop asks for your face, your finger or your PIN. If your business needs two owners, the other owner does this too.',
  press: ['Sign with your passkey', 'Review and sign'],
};

const NO_WALLET = { text: 'You see this after your business wallet is open.', guide: 'wallet-open' } as const;

export const GUIDES: readonly Guide[] = [
  /* ── Home ─────────────────────────────────────────────────────────── */
  {
    id: 'home',
    group: 'Home',
    name: 'Find your way around',
    start: '/dashboard',
    steps: [
      { title: 'See how much money you have', body: 'This box is your business wallet. The number is the money you can use now. If it says Open the wallet, you do not have one yet.', look: ['#home-wallet', '#ph-wallet'] },
      { title: 'See if something waits for you', body: 'Look at the number here. 0 means nothing waits. Any other number means a payment needs a yes or a no.', look: ['#home-approvals', '#ph-approvals'] },
      { title: 'Choose what you want to do', body: 'These are the jobs people do most. Press one, and the right page opens.', look: ['#home-actions', '[data-guide="phone-actions"]'] },
      { title: 'Check your last payments', body: 'Every payment you made is here, newest first. Press one to see its receipt.', look: ['#home-recent', '#ph-recent'] },
      { title: 'Ask for help at any time', body: 'The Guide button is on every page, always in the same place. Press it when you do not know what to do next.', look: ['[data-guide-button]'] },
    ],
    from: ['app/dashboard/page.tsx', 'components/home/PhoneHome.tsx'],
  },

  /* ── Account setup ────────────────────────────────────────────────── */
  {
    id: 'setup',
    group: 'Account setup',
    name: 'Finish setting up my account',
    start: '/dashboard/setup',
    steps: [
      { title: 'See which step is yours', body: 'Each step has one of three words. Done: nothing to do. Your turn: you do something. Waiting on Splashz: we do something, and you wait.', look: ['[aria-label="Setup steps"]', '#setup-progress-title'] },
      { title: 'Open the step that says Your turn', body: 'Press Open beside it. If no step says Your turn, you are finished for now.', press: ['Open'], missing: { text: 'There is no Open button when nothing waits for you.' } },
      { title: 'Type your company’s legal name', body: 'Copy it from your company registration paper. Every letter must be the same.', field: 'Legal name', example: 'Sinar Maju Trading Sdn Bhd', missing: { text: 'You see this box only while your company details are not saved yet.' } },
      { title: 'Save your company details', body: 'Fill in the other boxes, then press Save profile. You can come back and change them until you send your documents.', press: ['Save profile'], missing: { text: 'Your company details are already saved.' } },
      { title: 'Give us your documents', body: 'The page lists the papers we need. Take a clear photo of each one, or choose the file. Give them only inside Splashz. We never ask for them by email or WhatsApp.', look: ['[aria-label="About the business check"]'] },
      { title: 'Wait for us', body: 'We read your papers. You can close the page. The step changes to Done when we finish, and we write to you if something is missing.', look: ['#setup-progress-title'] },
    ],
    from: ['components/onboarding/SetupStepper.tsx', 'app/dashboard/setup/page.tsx'],
  },

  /* ── Wallet ───────────────────────────────────────────────────────── */
  {
    id: 'wallet-open',
    group: 'Wallet',
    name: 'Open my business wallet',
    start: '/dashboard/wallet',
    steps: [
      { title: 'Read how the wallet works', body: 'Press the button to open four short pages. When you have read them, press the big button at the bottom of them to start.', press: ['Open the guide', 'How the wallet works'], missing: { text: 'Your wallet is already open, or your business check is not finished.', guide: 'setup' } },
      { title: 'Open the business account', body: 'Press the button to open it. If you have no passkey yet, the same button makes one first.', press: ['Open the account', 'Set up your passkey and open'], missing: { text: 'This step may already be done.' } },
      { title: 'Use your face, finger or PIN', body: 'A window of your phone or laptop opens. It is not a Splashz page. Say yes, and save the passkey to your own Google, Apple or Microsoft account.', away: true },
      { title: 'Wait for the check mark from Splashz', body: 'We mark the account as yours. Press Check again to look. There is nothing else to do in this step.', press: ['Check again'], missing: { text: 'You see Check again only while we are checking.' } },
      { title: 'Say who signs', body: 'If you are the only owner, tick One person signs alone. If there are more owners, each one needs a passkey first.', look: ['[aria-label="Owners"]', '#setup-keys'], missing: { text: 'This opens after the account is marked as yours.' } },
      { title: 'Create the wallet', body: 'Press Create the wallet.', press: ['Create the wallet'], missing: { text: 'This opens after the account is marked as yours.' } },
      SIGN,
    ],
    from: ['components/wallet/WalletPage.tsx', 'components/wallet/OpenBusinessAccount.tsx', 'components/wallet/SetupWallet.tsx', 'components/wallet/SigningInbox.tsx', 'components/transfer/SignPanel.tsx'],
  },
  {
    id: 'wallet-save',
    group: 'Wallet',
    name: 'Save a wallet that is mine',
    start: '/dashboard/wallet',
    steps: [
      { title: 'Start with a new wallet', body: 'Press Save a wallet. Only an owner can do this. Money then comes in from this wallet, and goes out to it.', press: ['Save a wallet'], missing: NO_WALLET },
      { title: 'Give it a name', body: 'Type a name you will know later.', field: 'Name for this wallet', example: 'Company Slush wallet' },
      { title: 'Paste the address', body: 'Open your own wallet app, press Copy on your address, then paste it here. Do not type it by hand. Check every letter and number.', field: 'Wallet address' },
      { title: 'Save it', body: 'Press Save this wallet.', press: ['Save this wallet'] },
      { title: 'Show us it is yours', body: 'Press Prove it is yours, then follow the page. It asks you to sign a message in your wallet app. No money moves.', press: ['Prove it is yours'], missing: { text: 'You see this after the wallet is saved.' } },
      { title: 'Allow money out, if you want it', body: 'Money can come in as soon as the wallet is proved. For money to go out to it, an owner says yes, and then you wait 24 hours. That wait stops a thief.', look: ['#saved-wallets'] },
    ],
    from: ['components/wallet/SavedWallets.tsx', 'components/wallet/ProveWallet.tsx'],
  },
  {
    id: 'wallet-add',
    group: 'Wallet',
    name: 'Add money',
    start: '/dashboard/wallet',
    steps: [
      { title: 'Press Add funds', body: 'It is on the box with your balance.', press: ['Add funds'], missing: NO_WALLET },
      { title: 'Choose where the money is now', body: 'Sui wallet: you have USDC on Sui. Another chain: you have USDC on Ethereum, Base or a similar network. Other coins: you have another coin, such as USDT. Bank or card: you pay from a bank.', look: ['[aria-label="How to add funds"]'] },
      { title: 'Go on', body: 'Press Continue.', press: ['Continue'] },
      { title: 'Copy the address', body: 'Press the copy button beside the address. Do not type the address by hand.', press: ['Copy the wallet address', 'Copy the address'], missing: { text: 'Some ways ask for the amount first. Fill in what the page asks, and the address comes next.' } },
      { title: 'Send a small amount first', body: 'Open your own wallet app. Paste the address. Send the same coin, on the same network, that the page names. Start with a small amount, then send the rest.', away: true },
      { title: 'Come back and wait', body: 'The page tells you when the money is in your wallet. If you sent from a wallet that is not saved, we hold it and ask you about it first.', look: ['[aria-label="Add funds steps"]'] },
    ],
    from: ['components/wallet/BalanceCard.tsx', 'components/wallet/AddFunds.tsx', 'components/wallet/NearTopUp.tsx'],
  },
  {
    id: 'wallet-withdraw',
    group: 'Wallet',
    name: 'Take money out to my own wallet',
    start: '/dashboard/wallet',
    steps: [
      { title: 'Press Withdraw', body: 'It is on the box with your balance, beside Add funds.', press: ['Withdraw'], missing: NO_WALLET },
      { title: 'Choose A saved wallet', body: 'If the page asks where the money should go, press A saved wallet.', press: ['A saved wallet'], missing: { text: 'If there is only one way out, the page skips this question.' } },
      { title: 'Choose which wallet', body: 'Press the wallet you want. No wallet here? Save one first.', look: ['[aria-label="Which saved wallet"]'], missing: { text: 'You have no saved wallet that is ready yet.', guide: 'wallet-save' } },
      { title: 'Type the amount', body: 'Use numbers only. A dot is for cents.', field: 'Amount to withdraw', example: '100.00' },
      { title: 'See the amounts', body: 'Press See the amounts. The page shows the fee and what leaves your wallet. Nothing is sent yet.', press: ['See the amounts'] },
      { title: 'Check the address, then send', body: 'Compare the address with your own wallet app. Money cannot be called back after it is sent. Then press Send for signatures.', press: ['Send for signatures'], missing: { text: 'You see this after the amounts are shown.' } },
      SIGN,
    ],
    from: ['components/wallet/BalanceCard.tsx', 'components/wallet/Withdraw.tsx', 'components/wallet/WithdrawToWallet.tsx', 'components/transfer/SignPanel.tsx'],
  },

  /* ── Payments ─────────────────────────────────────────────────────── */
  {
    id: 'pay',
    group: 'Payments',
    name: 'Pay someone',
    start: '/dashboard/transfer',
    steps: [
      { title: 'Choose who you pay', body: 'A business on Splashz: they have an account here. A wallet address: they gave you a long address. A business bank account: they want money in their bank.', look: ['[aria-label="Payment type"]'] },
      { title: 'Go to the next part', body: 'Press Continue to recipient.', press: ['Continue to recipient'] },
      { title: 'Say who it is', body: 'Type their business name, or press a person you saved before. Check the name and the country that the page shows.', look: ['#sb-q', '[aria-label="What the address belongs to"]', '[aria-label="Saved supplier accounts"]'] },
      { title: 'Go on', body: 'Press Continue to amount. It works after somebody is chosen.', press: ['Continue to amount'] },
      { title: 'Type the amount', body: 'Use numbers only. A dot is for cents.', field: 'Amount to pay', example: '250.00' },
      { title: 'Say what it is for', body: 'Choose a purpose from the list, and where the money comes from. Banks and the law ask for this.', field: 'Purpose of payment' },
      { title: 'See everything once more', body: 'Press Review the payment. Nothing is sent yet.', press: ['Review the payment'] },
      { title: 'Check three things', body: 'Read the name, the amount and the fee. Is one of them wrong? Press Back and change it.', look: ['[data-guide="pay-review"]'], missing: { text: 'You see this after Review the payment.' } },
      { title: 'Say yes', body: 'Press the button at the bottom. Its words depend on your role: owners collect signatures, staff ask the owners.', press: ['Approve and collect signatures', 'Pay now', 'Ask the owners to approve'], missing: { text: 'You see this after Review the payment.' } },
      SIGN,
    ],
    from: ['components/transfer/StepWho.tsx', 'components/transfer/StepDetails.tsx', 'components/transfer/StepAmount.tsx', 'components/transfer/StepReview.tsx', 'components/transfer/SignPanel.tsx'],
  },
  {
    id: 'pay-schedule',
    group: 'Payments',
    name: 'Pay somebody every week or month',
    start: '/dashboard/transfer?view=scheduled',
    steps: [
      { title: 'Open Scheduled', body: 'Press Scheduled at the top of the page.', press: ['Scheduled'], missing: { text: 'Scheduled payments are not open yet.' } },
      { title: 'Start a new one', body: 'Press New schedule. If you have none yet, the button says Schedule a payment.', press: ['New schedule', 'Schedule a payment'], missing: { text: 'Only an owner or the Finance lead can make one.' } },
      { title: 'Answer the questions', body: 'Choose who, how much, and how often. The page asks one thing after another.', look: ['#dashboard-content form', '#dashboard-content'] },
      { title: 'Check the next date', body: 'The list shows Next run beside each schedule. You can press Skip the next run or Stop schedule at any time.', look: ['[aria-label="Schedules"]'], missing: { text: 'You see the list after one schedule is saved.' } },
    ],
    from: ['components/transfer/TransferTabs.tsx', 'components/schedule/ScheduledPayments.tsx'],
  },
  {
    id: 'batch',
    group: 'Batch payouts',
    name: 'Pay many people at once',
    start: '/dashboard/batch',
    steps: [
      { title: 'Get the empty sheet', body: 'Press Download a sample sheet. It opens in Excel or Google Sheets.', press: ['Download a sample sheet'], missing: { text: 'You see this on the first part of a new batch, when your business wallet is open.', guide: 'wallet-open' } },
      { title: 'Fill in one row for each person', body: 'Put the recipient, the amount and a reference. Do not change the names of the columns. Save the file.', away: true },
      { title: 'Put your sheet on Splashz', body: 'Choose the file you just saved. You can also paste the rows.', look: ['[aria-label="Choose a CSV or Excel file"]', 'input[type="file"]'] },
      { title: 'Fix the rows that need attention', body: 'Rows marked Cleared are good. For the others, correct the words or press Remove.', look: ['[aria-label="Rows of the batch"]'], missing: { text: 'You see the rows after the sheet is read.' } },
      { title: 'Go to approval', body: 'Say what the batch is for and where the money comes from. Then press Continue to approval.', press: ['Continue to approval'], missing: { text: 'You see this when every row is Cleared.' } },
      { title: 'Ask for the signatures', body: 'Check the total. Then press the button. Nothing is paid before your owners sign.', press: ['Start the signatures', 'Prepare for the owners'], missing: { text: 'You see this on the last part.' } },
      SIGN,
    ],
    from: ['components/batch/StepUpload.tsx', 'components/batch/StepReview.tsx', 'components/batch/StepApprove.tsx', 'components/transfer/SignPanel.tsx'],
  },

  /* ── Approvals ────────────────────────────────────────────────────── */
  {
    id: 'approve',
    group: 'Approvals',
    name: 'Say yes or no to a payment',
    start: '/queue',
    steps: [
      { title: 'Look at what waits for you', body: 'Each box is one payment that somebody in your team prepared. If there are no boxes, you have nothing to do.', look: ['#queue-live-heading'] },
      { title: 'Read three things', body: 'Who gets the money. How much. What it is for. If you do not know the person, ask your team before you press anything.', look: ['#queue-live-heading'] },
      { title: 'Press Approve or Reject', body: 'Approve means yes. Reject means no, and no money moves. When you reject, write why, so your team can fix it.', press: ['Approve', 'Reject'], missing: { text: 'The buttons are there only when a payment waits for you.' } },
      { title: 'Sign it, if you are an owner', body: 'Owners sign with their passkey. You find the request at the top of the Wallet page, under Needs your signature.', away: true },
    ],
    from: ['components/queue/ApprovalQueueBoard.tsx', 'components/queue/ApprovalCodeCard.tsx', 'app/queue/page.tsx'],
  },
  {
    id: 'sign',
    group: 'Approvals',
    name: 'Sign on my phone',
    start: '/dashboard/approve',
    steps: [
      { title: 'Look at the list', body: 'Requests that need you are under Needs your signature. If it says Nothing is waiting for your signature, you are finished.', look: ['#dashboard-content h1'] },
      { title: 'Open the request', body: 'Press Review.', press: ['Review'], missing: { text: 'You see Review only when a request waits for you.' } },
      { title: 'Check who and how much', body: 'Read the name and the amount. If something is wrong, do not sign. Press Decline this request and tell your team.', look: ['#dashboard-content h1'] },
      { title: 'Use your face, finger or PIN', body: 'Press the sign button. Your phone asks for your face, your finger or your PIN. That is your signature.', away: true },
    ],
    from: ['components/approve/ApproveInbox.tsx'],
  },

  /* ── Invoices ─────────────────────────────────────────────────────── */
  {
    id: 'invoice-send',
    group: 'Invoices',
    name: 'Send an invoice and get paid',
    start: '/dashboard/invoices',
    steps: [
      { title: 'Choose Get paid', body: 'Press the box Get paid. A form opens.', press: ['Get paid', 'New invoice'] },
      { title: 'Say who pays you', body: 'Type the name of their business.', field: 'Payer’s business', example: 'Global Produce Trading Co', missing: { text: 'You see this after you press Get paid.' } },
      { title: 'Type the amount', body: 'The amount is in USDC. 1 USDC is worth about 1 US dollar.', field: 'Amount (USDC)', example: '1200.00' },
      { title: 'Choose the last day to pay', body: 'Press the box and choose a day.', field: 'Due date' },
      { title: 'Look at it before you make it', body: 'Press Preview. You see what your customer will see.', press: ['Preview'] },
      { title: 'Make the invoice', body: 'Press Create invoice and pay link. Nothing is sent yet.', press: ['Create invoice and pay link'], missing: { text: 'You see this after Preview.' } },
      { title: 'Send the link to your customer', body: 'Copy the pay link. Paste it in an email or a WhatsApp message to your customer. They press it and pay.', field: 'Pay link', missing: { text: 'You see the link after the invoice is made.' } },
    ],
    from: ['app/dashboard/invoices/page.tsx', 'components/invoices/GetPaid.tsx', 'components/invoices/CreateInvoiceDialog.tsx'],
  },
  {
    id: 'invoice-pay',
    group: 'Invoices',
    name: 'Pay an invoice I received',
    start: '/dashboard/invoices',
    steps: [
      { title: 'Choose Pay invoices', body: 'Press the box Pay invoices.', press: ['Pay invoices'] },
      { title: 'Choose the invoice file', body: 'Press Choose file and pick the PDF. No PDF? Paste the words of the invoice in the box below it.', press: ['Choose file', 'Change file'] },
      { title: 'Let Zeke read it', body: 'Press the button to read it. Zeke fills in the supplier, the amount and the due date for you.', look: ['[aria-label="Bring in an invoice"]'] },
      { title: 'Check what Zeke read', body: 'Compare each line with your paper. Zeke can make mistakes. Correct it, then confirm it.', look: ['#dashboard-content h2', '#dashboard-content'] },
      { title: 'Pay it', body: 'When every check is good, press Pay it from Payments. The payment opens with the details filled in.', press: ['Pay it from Payments', 'Continue'], missing: { text: 'You see this when every check is done.', guide: 'pay' } },
    ],
    from: ['app/dashboard/invoices/page.tsx', 'components/invoices/PayInvoices.tsx'],
  },

  /* ── Treasury ─────────────────────────────────────────────────────── */
  {
    id: 'treasury',
    group: 'Treasury',
    name: 'Understand the Treasury page',
    start: '/dashboard/treasury',
    steps: [
      { title: 'See what is already here', body: 'In Treasury is money you moved out of your wallet to earn something. Operating cash is money still in your wallet, ready to pay people.', look: ['#in-treasury'], missing: { text: 'Treasury is not open yet.' } },
      { title: 'See where the money is', body: 'Your positions lists each product you put money in, and how much.', look: ['#positions-title'] },
      { title: 'Read about a product', body: 'Press Compare all. The page shows what each one is, how fast you get your money back, and what can go wrong.', press: ['Compare all'] },
      { title: 'Decide slowly', body: 'You can lose money, and what you earn is never promised. Keep enough in your wallet for next month’s bills. Ask your accountant if you are not sure.', look: ['#operating-cash'] },
    ],
    from: ['app/dashboard/treasury/page.tsx'],
  },

  /* ── Recipients ───────────────────────────────────────────────────── */
  {
    id: 'recipient',
    group: 'Recipients',
    name: 'Save somebody I pay',
    start: '/dashboard/recipients',
    steps: [
      { title: 'Press Add recipient', body: 'It is at the top of the page.', press: ['Add recipient'] },
      { title: 'Choose the kind of account they have', body: 'Ask them if you do not know. A business on Splashz, an exchange, their own wallet, or a bank.', look: ['[aria-label="What kind of account do they have?"]'] },
      { title: 'Fill in their details', body: 'Copy the name and the address from their message or invoice. Paste a long address, do not type it by hand.', field: 'Registered business name', example: 'Global Produce Trading Co', missing: { text: 'The boxes depend on the kind you chose.' } },
      { title: 'Let Splashz check it', body: 'Press Check and save. We look at the address, and we look for the name on the lists of blocked people.', press: ['Check and save'], missing: { text: 'You see this after the details are filled in.' } },
      { title: 'Read the result', body: 'Clear means you can pay them. Needs a review means our team looks first. You do not have to do anything then.', look: ['#dashboard-content h2'] },
    ],
    from: ['components/recipients/RecipientsPage.tsx', 'components/recipients/NewRecipient.tsx', 'components/recipients/WalletRecipientForm.tsx'],
  },

  /* ── History ──────────────────────────────────────────────────────── */
  {
    id: 'history-find',
    group: 'History',
    name: 'Find a payment and its receipt',
    start: '/dashboard/history',
    steps: [
      { title: 'Type what you remember', body: 'A name, a reference or an amount. One of them is enough.', field: 'Search history by payee, reference or amount', example: 'Sinar Maju' },
      { title: 'Make the list shorter', body: 'Press Paid, In progress or Failed to see only those.', press: ['Paid', 'All'] },
      { title: 'Open the payment', body: 'Press its row. You see each thing that happened, with the time.', look: ['#hx-list-h'] },
      { title: 'Take the receipt', body: 'Press Open receipt. You can save it, or send it to your supplier or your accountant.', press: ['Open receipt'], missing: { text: 'You see this after you open a payment.' } },
    ],
    from: ['components/history/HistoryPage.tsx'],
  },
  {
    id: 'history-export',
    group: 'History',
    name: 'Make a file for my accountant',
    start: '/dashboard/history',
    steps: [
      { title: 'Press Export', body: 'It is above the list.', press: ['Export'], missing: { text: 'Export works after your first payment.' } },
      { title: 'Choose the dates', body: 'Under Period, choose the month or the days your accountant asked for.', look: ['[aria-label="Period"]'], missing: { text: 'You see this after you press Export.' } },
      { title: 'Make the file', body: 'Press the button at the bottom, then press Download.', press: ['Download'], missing: { text: 'You see Download when the file is ready.' } },
      { title: 'Send it to your accountant', body: 'The file is in your Downloads folder. It opens in Excel. Attach it to an email.', away: true },
    ],
    from: ['components/history/HistoryPage.tsx'],
  },

  /* ── Settings ─────────────────────────────────────────────────────── */
  {
    id: 'team',
    group: 'Settings',
    name: 'Add a person to my team',
    start: '/dashboard/settings#team',
    steps: [
      { title: 'Open Team and roles', body: 'Press the tab Team and roles.', press: ['Team and roles'] },
      { title: 'Press Invite someone', body: 'The form to add a person opens below.', press: ['Invite someone'], missing: { text: 'Only an owner or the Finance lead can add a person.' } },
      { title: 'Type their work email', body: 'Use their own address, never one that people share.', field: 'Email', example: 'aina@yourcompany.com', missing: { text: 'You see this after you press Invite someone.' } },
      { title: 'Choose what they may do', body: 'Viewer: only looks. Staff: prepares payments. Approver: checks payments. Owner: signs for the wallet. Choose the smallest role that is enough.', field: 'Role', missing: { text: 'You see this after you press Invite someone.' } },
      { title: 'Send it', body: 'Press Send invitation. They get an email, and they join after they sign in.', press: ['Send invitation'], missing: { text: 'You see this after you press Invite someone.' } },
    ],
    from: ['components/settings/SettingsPage.tsx', 'components/settings/TeamCard.tsx', 'lib/team/view.ts'],
  },
  {
    id: 'name',
    group: 'Settings',
    name: 'Choose my name on Splashz',
    start: '/dashboard/settings#name',
    steps: [
      { title: 'Find Your name on Splashz', body: 'Other businesses type this short name to pay you, so they do not need your long address.', look: ['#name-title'] },
      { title: 'Press Change', body: 'If you have no name yet, the box is already open.', press: ['Change'], missing: { text: 'Only an owner can choose it, after the business is approved.' } },
      { title: 'Type a short name', body: 'Use letters and numbers, with no spaces. The page tells you if somebody has it already.', field: 'Choose a name', example: 'sinarmaju', missing: { text: 'You see this after you press Change.' } },
      { title: 'Keep it', body: 'Press Use this name. You can change it only a few times, so check the spelling.', press: ['Use this name'], missing: { text: 'You see this after you type a name.' } },
    ],
    from: ['components/settings/NameCard.tsx'],
  },
  {
    id: 'rule',
    group: 'Settings',
    name: 'Let my staff pay small amounts alone',
    start: '/dashboard/settings#rules',
    steps: [
      { title: 'Open Spending rules', body: 'Press the tab Spending rules.', press: ['Spending rules'] },
      { title: 'Press Give a rule', body: 'A rule says who may pay, how much, and to whom. Without a rule, every payment goes to the owners.', press: ['Give a rule'], missing: { text: 'You need an open business wallet and one staff member first.', guide: 'team' } },
      { title: 'Choose the person', body: 'Choose one person from the list.', field: 'Person', missing: { text: 'You see this after you press Give a rule.' } },
      { title: 'Type the most for one payment', body: 'Start with a small number. You can change it later.', field: 'Most one payment', example: '200.00', missing: { text: 'You see this after you choose the person.' } },
      { title: 'Choose who they may pay', body: 'Tick only the recipients they need. Then choose the last day of the rule.', look: ['#dashboard-content form', '#rules'] },
      { title: 'Ask the owners to sign', body: 'Press Ask the owners to sign. The rule starts after they sign.', press: ['Ask the owners to sign'], missing: { text: 'You see this after the last question.' } },
    ],
    from: ['components/settings/SettingsPage.tsx', 'components/settings/RulesSection.tsx', 'components/settings/RuleForm.tsx'],
  },
  {
    id: 'limit',
    group: 'Settings',
    name: 'Ask for a higher limit',
    start: '/dashboard/settings#limits',
    steps: [
      { title: 'Open Limits', body: 'Press the tab Limits. You see the most that can go out by itself for one payment, one day and one month.', press: ['Limits'] },
      { title: 'Press Ask for more', body: 'It is beside the limit you want to change.', press: ['Ask for more', 'Ask for higher limits'], missing: { text: 'Only an owner can ask.' } },
      { title: 'Type the new number', body: 'Type the most you really need.', field: 'New limit', example: '5000', missing: { text: 'You see this after you press Ask for more.' } },
      { title: 'Say why', body: 'One or two sentences is enough. Our team reads it. The new limit does not start at once: the page shows the day.', field: 'Why do you need it?', example: 'We pay a new supplier every week.', missing: { text: 'You see this after you press Ask for more.' } },
    ],
    from: ['components/settings/SettingsPage.tsx', 'components/settings/LimitsCard.tsx'],
  },

  /* ── Security ─────────────────────────────────────────────────────── */
  {
    id: 'passkey',
    group: 'Security',
    name: 'Set up my passkey',
    start: '/dashboard/settings/security#passkey',
    steps: [
      { title: 'Know what it is', body: 'A passkey is your face, your finger or your PIN, used as a key. There is no secret word to remember.', look: ['#passkey-title'] },
      { title: 'Choose this device or your phone', body: 'Press Set up on this device. If you want it on your phone, press Set up on my phone, then scan the square with your phone camera. Bluetooth must be on.', press: ['Set up on this device', 'Set up on this phone', 'Set up on my phone'], missing: { text: 'Your passkey is already set up.' } },
      { title: 'Save it in the right place', body: 'A window asks where to keep it. Choose your own Google, Apple or Microsoft account. Then it comes back if you lose this device.', away: true },
      { title: 'Check that it is saved', body: 'Press Check now. The page then says Saved to your account.', press: ['Check now', 'Check again'], missing: { text: 'You see this after the passkey is made.' } },
    ],
    from: ['components/auth/PasskeyEnrolment.tsx'],
  },
  {
    id: 'device',
    group: 'Security',
    name: 'Sign in on a new phone or laptop',
    start: '/dashboard/settings/security#devices',
    steps: [
      { title: 'Press Get a code', body: 'Do this on the device where you are signed in now.', press: ['Get a code'], missing: { text: 'You see this after codes are turned on.' } },
      { title: 'Open Splashz on the new device', body: 'Type your email and your password there.', away: true },
      { title: 'Type the 6 numbers', body: 'The new device asks for a code. Type the 6 numbers from this page. They work for a short time.', away: true },
      { title: 'Say if the device is yours', body: 'Tick This is my own device only if nobody else uses it. Then it does not ask again.', away: true },
    ],
    from: ['components/security/TrustedDevices.tsx'],
  },
  {
    id: 'recovery',
    group: 'Security',
    name: 'Get new recovery codes',
    start: '/dashboard/settings/security#devices',
    steps: [
      { title: 'Press Make new recovery codes', body: 'Recovery codes let you in if you lose every device. Old codes stop working when you make new ones.', press: ['Make new recovery codes'], missing: { text: 'You see this after codes are turned on.' } },
      { title: 'Show that it is you', body: 'Press Use my passkey. No passkey here? Type a code from your code app.', press: ['Use my passkey'], missing: { text: 'You see this after the first button.' } },
      { title: 'Write them down', body: 'Write them on paper, or press Download. Keep them away from your phone and laptop.', press: ['Download'], missing: { text: 'You see the codes once only.' } },
      { title: 'Tell us you are finished', body: 'Press I have kept them. The codes are not shown again.', press: ['I have kept them'], missing: { text: 'You see this under the codes.' } },
    ],
    from: ['components/security/TrustedDevices.tsx'],
  },
  {
    id: 'stop',
    group: 'Security',
    name: 'Stop everything, I think somebody got in',
    start: '/dashboard/settings/security#stop',
    steps: [
      { title: 'Press Stop the account', body: 'After this no payment can go out. Your money stays in your wallet. Any one owner can do it.', press: ['Stop the account'], missing: { text: 'Only an owner can stop it, and only when the business account is open.' } },
      { title: 'Use your passkey', body: 'Your phone or laptop asks for your face, your finger or your PIN.', away: true },
      { title: 'Tell us at once', body: 'Write to support@splashz.xyz. Say what you saw, and when.', away: true },
      { title: 'Start again later', body: 'When it is safe, press Lift the stop. Your owners confirm it.', press: ['Lift the stop'], missing: { text: 'You see this only while the account is stopped.' } },
    ],
    from: ['components/wallet/StopAccount.tsx'],
  },
  {
    id: 'lost-key',
    group: 'Security',
    name: 'I lost my passkey',
    start: '/dashboard/settings/security/lost-key',
    steps: [
      { title: 'Look for it first', body: 'On your new phone or laptop, sign in to the Google, Apple or Microsoft account you used. The passkey is often there. Then you do not need this page.', away: true },
      { title: 'Press My key is lost', body: 'Say what happened in a few words.', press: ['My key is lost'], missing: { text: 'You see this only if your key is part of the business wallet.' } },
      { title: 'Let us check that it is you', body: 'We contact you. We never ask for your password, your code or your passkey.', away: true },
      { title: 'Ask another person to say yes', body: 'Another owner, or the person who keeps your backup key, signs for you.', away: true },
      { title: 'Make your new key', body: 'Come back to this page and follow it. Your money does not move while this happens.', look: ['[aria-label="Your new key"]'], missing: { text: 'This opens after the two checks.' } },
    ],
    from: ['components/security/LostKey.tsx'],
  },

  /* ── Support, profile, Zeke ───────────────────────────────────────── */
  {
    id: 'support',
    group: 'Support',
    name: 'Write to a person at Splashz',
    start: '/dashboard/customer-service',
    steps: [
      { title: 'Choose what it is about', body: 'Press one: Something is broken, An idea, A complaint, or Something else.', press: ['Something is broken'] },
      { title: 'Write a short title', body: 'A few words are enough.', field: 'Subject', example: 'My payment has not arrived' },
      { title: 'Tell us what happened', body: 'What did you press? What did you see? If it is about a payment, add its reference. Never write a password or a code here.', field: 'Message' },
      { title: 'Send it', body: 'Press Send ticket. Our answer comes on this page, under Your tickets.', press: ['Send ticket'] },
    ],
    from: ['app/dashboard/customer-service/SupportDesk.tsx'],
  },
  {
    id: 'profile',
    group: 'Profile',
    name: 'Change my details',
    start: '/dashboard/profile',
    steps: [
      { title: 'Change what is wrong', body: 'Type the new name, phone number or country in its box.', field: 'Display name' },
      { title: 'Say why, if you want', body: 'A short note helps our team to say yes faster.', field: 'Note to reviewer (optional)', example: 'We moved to a new office.' },
      { title: 'Send it to us', body: 'Press Save for review. Your old details stay until our team says yes.', press: ['Save for review'] },
    ],
    from: ['app/dashboard/profile/page.tsx'],
  },
  {
    id: 'zeke',
    group: 'Zeke',
    name: 'Ask Zeke',
    start: '/dashboard/zeke',
    steps: [
      { title: 'Type your question', body: 'Write it the way you would say it to a person. Spelling does not matter.', look: ['textarea'], example: 'How do I pay my supplier?' },
      { title: 'Send it', body: 'Press the arrow, or press Enter on your keyboard.', press: ['Send to Zeke'] },
      { title: 'Read the answer', body: 'Zeke is a computer program and can be wrong. Check the amount and the name before you act on it.', look: ['#dashboard-content'] },
      { title: 'You always decide', body: 'Zeke can prepare a payment for you. He cannot approve it, sign it or send it. Only you can.', look: ['#zeke-can-do'] },
    ],
    from: ['components/oxwal/OxWalComposer.tsx'],
  },
];
