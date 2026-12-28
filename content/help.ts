/**
 * The one sheet of answers about Splashz.
 *
 * Zeke (lib/agent/oxwal.ts) answers about Splashz only from this file, the
 * landing FAQ (content/landing-faq.ts) takes its six questions from it, and
 * the Support page lists some of it. An answer that changes here changes in
 * all three.
 *
 * Nothing here types a fee, a limit, a network or a date. Those come in as
 * facts: on the server from lib/server/help-facts.ts, which reads them from
 * the code that enforces them.
 *
 * `undecided` means the founder has not settled it. Such an entry only ever
 * says so and offers Support; it never states an answer as fact.
 *
 * Pure and client-safe.
 */
import { BRAND } from './brand.ts';
import { REQUIRED_HONESTY_SENTENCE } from './money-path.ts';

export type HelpTopic = 'safety' | 'access' | 'adding' | 'paying' | 'fees' | 'team' | 'records' | 'treasury' | 'zeke';
export type HelpLang = 'en' | 'ms' | 'id' | 'zh';
export type HelpStatus = 'ready' | 'undecided';

/** The two price facts the public landing has, from the schedule in force. */
export type PriceFacts = {
  /** The whole price line, one phrase per destination, already in words. */
  priceLine: string;
  /** The price between two Splashz businesses: "Free", or a price. */
  businessPrice: string;
};

export type HelpFacts = PriceFacts & {
  feesOn: boolean;
  walletPrice: string;
  outsidePrice: string;
  bankPrice: string;
  bankFrom: string;
  bankAllIn: string;
  ceiling: string;
  /** The fee on the amount the question names, in one sentence, or null. */
  amountExample: string | null;
  home: string;
  homeCoin: string;
  gasless: boolean;
  /** Coins and networks the Add money page takes now, other than the home network. */
  origins: ReadonlyArray<{ token: string; chain: string }>;
  /** Networks a price-moving coin or a finality wait applies to, with the minutes. */
  slow: ReadonlyArray<{ chain: string; minutes: string }>;
  localCoins: ReadonlyArray<{ name: string; open: boolean }>;
  otherChainPayoutOpen: boolean;
  otherChain: string;
  limits: { perPayment: string; daily: string; monthly: string; days: string };
  secondApproval: string;
  batchMax: number;
  newWalletWaitHours: number;
  bankCurrencies: readonly string[];
  bankOpens: string;
  launchStablecoin: boolean;
  supportEmail: string;
  noBalance: string;
  treasury: string;
  treasuryRedemption: string;
  treasuryOpen: boolean;
};

export type HelpEntry = {
  id: string;
  topic: HelpTopic;
  status: HelpStatus;
  /** Ways the question is asked. The first English one is how it is printed. */
  q: Readonly<Record<HelpLang, readonly string[]>>;
  /** Patterns over the lower-cased message that also mean this question. */
  keys: readonly RegExp[];
  answer: (f: HelpFacts) => string;
  link?: { href: string; label: string };
};

/** One of the six questions the landing prints; its answer needs only the prices. */
export type PublicEntry = Omit<HelpEntry, 'answer'> & {
  answer: (f: PriceFacts) => string;
  /** The one sentence that answers it, set large on the landing. */
  short: string;
};

const list = (items: readonly string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const unique = (items: readonly string[]) => [...new Set(items)];
const bankLine = (f: HelpFacts) => `Bank payouts in ${list(f.bankCurrencies)} open in ${f.bankOpens}.`;
const coinsIn = (f: HelpFacts) => {
  if (f.origins.length === 0) return 'The Add money page shows which coins and networks are open for you now.';
  const chains = unique(f.origins.map((o) => o.chain));
  const coins = unique(f.origins.map((o) => o.token));
  return `The Add money page takes USDC on ${f.home}, and these coins: ${list(coins)}. They can come from ${list(chains)}. Each coin has its own networks, and the page shows them.`;
};
const notSettled = (what: string) => (f: HelpFacts) =>
  `${what} is not settled yet, so I cannot tell you. Please ask Support at ${f.supportEmail}, and a person will answer.`;

const BUSINESS = { href: '/dashboard/setup', label: 'Open account setup' };
const WALLET = { href: '/dashboard/wallet', label: 'Open Wallet' };
const PAY = { href: '/dashboard/transfer', label: 'Open Send' };
const HISTORY = { href: '/dashboard/history', label: 'Open History' };
const SETTINGS = { href: '/dashboard/settings', label: 'Open Settings' };
const RECIPIENTS = { href: '/dashboard/recipients', label: 'Open Recipients' };
const TREASURY = { href: '/dashboard/treasury', label: 'Open Treasury' };
const SUPPORT = { href: '/dashboard/customer-service', label: 'Contact support' };
const TERMS = { href: '/terms-of-service', label: 'Read the terms' };
const SECURITY_NOTE = { href: '/notes/security', label: 'Read why Splashz cannot hold your money' };

// ─── The landing's six ──────────────────────────────────────────────────────

export const PUBLIC_ENTRIES: readonly PublicEntry[] = [
  {
    id: 'money-safe',
    topic: 'safety',
    status: 'ready',
    short: 'Your money stays in your own wallet.',
    q: {
      en: [`Is my money safe with ${BRAND.name}?`, 'Is my money safe?', 'How safe is Splashz?'],
      ms: ['Adakah wang saya selamat?', 'Selamat tak duit saya?'],
      id: ['Apakah uang saya aman?', 'Amankah uang saya di Splashz?'],
      zh: ['我的钱安全吗？', '资金安全吗'],
    },
    keys: [/(money|funds?|usdc)\b.*\b(safe|secure|at risk)/, /\bis (splashz|it) (safe|secure)/, /(wang|duit|dana).*selamat|selamat.*(wang|duit|dana)/, /(uang|dana).*aman|aman.*(uang|dana)/, /(钱|资金).*安全|安全吗/],
    answer: () => `Your money stays in your own wallet. Only the owners of your business can approve a payment, and ${BRAND.name} holds no key to that wallet.`,
    link: SECURITY_NOTE,
  },
  {
    id: 'what-is-usdc',
    topic: 'adding',
    status: 'ready',
    short: 'USDC is a digital US dollar.',
    q: {
      en: ['What is USDC?', 'What is a stablecoin?'],
      ms: ['Apa itu USDC?'],
      id: ['Apa itu USDC?', 'USDC itu apa?'],
      zh: ['什么是USDC？', 'USDC是什么'],
    },
    keys: [/what('| i)s (a )?(usdc|stable ?coin)/, /apa(kah)? (itu |maksud )?usdc|usdc itu apa/, /什么是\s?usdc|usdc\s?是什么|什么是稳定币/],
    answer: () => 'USDC is a digital US dollar. Circle issues it, and backs each one with cash and short-term US government bonds.',
  },
  {
    id: 'supplier-needs-account',
    topic: 'paying',
    status: 'ready',
    short: 'No. You can pay any wallet.',
    q: {
      en: [`Does my supplier need ${BRAND.name}?`, 'Does the person I pay need an account?'],
      ms: ['Adakah pembekal saya perlu akaun Splashz?', 'Pembekal saya perlu daftar ke?'],
      id: ['Apakah pemasok saya perlu akun Splashz?', 'Apakah supplier saya harus daftar?'],
      zh: ['我的供应商需要Splashz账户吗？', '收款方需要注册吗'],
    },
    keys: [/(supplier|vendor|payee|recipient|they)\b.*\bneed.*(splashz|account|sign ?up|register)/, /(pembekal|supplier|pemasok).*(perlu|harus|kena).*(akaun|akun|daftar|splashz)/, /(供应商|收款方|对方).*(需要|要).*(注册|账户|账号|splashz)/],
    answer: (f) => {
      const toBusiness = f.businessPrice === 'Free' ? `Paying another ${BRAND.name} business is free and arrives in seconds.` : `Paying another ${BRAND.name} business costs ${f.businessPrice} and arrives in seconds.`;
      return `No. You can pay any wallet. ${toBusiness} Bank payouts in ringgit and rupiah open in Q1 2027.`;
    },
    link: PAY,
  },
  {
    id: 'cost',
    topic: 'fees',
    status: 'ready',
    short: 'You see the fee before you approve.',
    q: {
      en: ['What does it cost?', 'What are your fees?', 'How much do you charge?'],
      ms: ['Berapa kosnya?', 'Berapa caj Splashz?', 'Berapa yuran?'],
      id: ['Berapa biayanya?', 'Berapa tarif Splashz?'],
      zh: ['费用是多少？', '收费多少', '手续费多少'],
    },
    keys: [/\b(fees?|pricing|prices?|cost|charges?|commission|how much (do|does|will) (it|you|this|splashz) (cost|charge))\b/, /berapa.*(kos|caj|yuran|fi|bayaran|biaya|tarif|ongkos)|(yuran|caj|biaya|tarif).*berapa/, /(费用|收费|手续费|价格)/],
    answer: (f) => `${f.priceLine} You see the fee before you approve.`,
  },
  {
    id: 'add-money',
    topic: 'adding',
    status: 'ready',
    short: 'Send USDC or USDT from your own wallet.',
    q: {
      en: ['How do I add money?', 'How do I top up?', 'How do I deposit?'],
      ms: ['Bagaimana saya tambah wang?', 'Macam mana nak masukkan duit?'],
      id: ['Bagaimana cara menambah uang?', 'Bagaimana cara top up?'],
      zh: ['怎么充值？', '如何存入资金'],
    },
    keys: [/(add|put|load) (money|funds|usdc)/, /how (do|can) (i|we) (deposit|top ?up|fund)/, /(tambah|masukkan|deposit|top ?up).*(wang|duit|uang|dana)|cara (top ?up|deposit|menambah)/, /充值|存入|入金|加钱/],
    answer: () => `Add your business's own wallet first and prove it is yours. Send USDC or USDT from your own wallet. It lands in your wallet as one dollar balance. ${BRAND.name} adds no fee: a coin that needs converting pays only the route's own fee, shown before you send.`,
    link: WALLET,
  },
  {
    id: 'who-can-use',
    topic: 'access',
    status: 'ready',
    short: 'Businesses outside the US.',
    q: {
      en: [`Who can use ${BRAND.name}?`, 'Who is it for?', 'Can an individual use Splashz?'],
      ms: ['Siapa boleh guna Splashz?'],
      id: ['Siapa yang bisa menggunakan Splashz?'],
      zh: ['谁可以使用Splashz？', '什么人能用'],
    },
    keys: [/who (can|may|is it for)/, /\b(individual|personal account|sole (trader|proprietor)|freelancer)\b/, /siapa.*(boleh|bisa|dapat).*(guna|pakai|menggunakan|daftar)/, /(谁|什么人).*(可以|能).*(用|使用|注册)/],
    answer: () => `Businesses outside the US. It takes a short business check. ${BRAND.name} is not available to US persons.`,
    link: BUSINESS,
  },
];

// ─── Everything else ────────────────────────────────────────────────────────
// Ordered from the more specific to the more general: the first key that
// matches wins (lib/agent/help-match.ts), after an exact wording.

const MORE: readonly HelpEntry[] = [
  // Safety
  {
    id: 'backup-key',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['What is a backup key?', 'Who should keep my backup key?', 'What is a spare key?', 'Can my backup key move money?'],
      ms: ['Apa itu kunci sandaran?', 'Siapa patut simpan kunci sandaran saya?'],
      id: ['Apa itu kunci cadangan?', 'Siapa yang harus menyimpan kunci cadangan saya?'],
      zh: ['什么是备用密钥？', '备用密钥应该给谁保管？'],
    },
    keys: [/\b(backup|back-up|spare|third|3rd|recovery) keys?\b/, /kunci (sandaran|simpanan|ketiga)/, /kunci (cadangan|ketiga)/, /(备用|第三).{0,2}(密钥|钥匙)/],
    answer: () => `A backup key is one more key to your wallet, kept by someone you trust, such as your lawyer, your CFO or a custodian. It cannot pay anyone. Its one job is to help you replace a key that was lost, together with another key of your business. If you are the only owner, make a spare on a second device of yours too, because it takes both of them together. You make them when you open your wallet, or later under Settings, Security, and a lost one is replaced there too. If you do not see them there, they are not open for your account yet.`,
    link: { href: '/dashboard/settings/security', label: 'Open Security' },
  },
  {
    id: 'lost-access',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['I lost my passkey or phone', 'I lost my phone', 'I cannot sign in any more'],
      ms: ['Saya hilang telefon saya', 'Telefon saya hilang, macam mana?'],
      id: ['Ponsel saya hilang', 'Saya kehilangan passkey'],
      zh: ['我的手机丢了', '通行密钥丢失了怎么办'],
    },
    keys: [/(lost|lose|losing|stolen|broke)\b.*\b(passkey|keys?|phone|device|laptop|access|sign ?in)/, /(passkey|phone|device).*(lost|stolen|broken)/, /(hilang|kehilangan|curi).*(telefon|ponsel|hp|passkey|peranti|perangkat)|(telefon|ponsel|hp|passkey).*(hilang|dicuri)/, /(手机|通行密钥|设备).*(丢|被盗)|丢.*(手机|密钥)/],
    answer: (f) => `Look in your Google, Apple or Microsoft account first: if your passkey was saved there, sign in to that account on a new device and it is back. If it is gone, open Security and choose Lost or changed key. ${BRAND.name} makes sure it is you, another owner or your backup key says yes, and you make a new key. Your money does not move while that happens. If the keys that are left are not enough, ${BRAND.name} cannot open the wallet, because it never had your keys. Write to Support at ${f.supportEmail} if you are stuck.`,
    link: { href: '/dashboard/settings/security/lost-key', label: 'Open Lost or changed key' },
  },
  {
    id: 'sign-in-codes',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['Can I get a code when someone signs in?', 'How do I add a trusted device?', 'It asks me for a code and I have none'],
      ms: ['Macam mana nak tambah peranti dipercayai?', 'Ia minta kod tapi saya tiada kod'],
      id: ['Bagaimana cara menambah perangkat tepercaya?', 'Diminta kode tetapi saya tidak punya'],
      zh: ['怎么添加受信任的设备？', '登录时要验证码，但我没有'],
    },
    keys: [/\b(verification|sign ?in|login|log ?in|6.?digit|security) codes?\b/, /\b(two|2).?(step|factor)\b|\b2fa\b|\bmfa\b/, /\btrust(ed)? (device|laptop|phone)/, /\brecovery codes?\b/, /\b(lost|lose|losing|no|new)\b.*\bcodes\b/, /\b(add|remove) (a |my )?(new )?(device|laptop|phone)\b/, /(peranti|perangkat) (dipercayai|tepercaya)/, /\b(minta|diminta) (kod|kode)\b/, /(验证码|受信任的设备|两步)/],
    answer: () => `Owners always have codes: they are set up the first time an owner signs in. Everybody else can turn them on in Security, under Codes and trusted devices. After that, a new device needs a 6-digit code as well as your password. The code comes from the code app on your phone (Passwords on an iPhone, or Google Authenticator), or from a device you already trust: press Get a code there. Tick "This is my own device" on your laptop and your phone, and they are not asked again. No device with you? Use one of your recovery codes, or your passkey. Those are gone too? On the screen that asks for the code, choose "use a recovery code", then "Ask us". We call you on the number we already have, and 24 hours after that you set new codes in the same browser. Never give a sign-in code to anyone, ${BRAND.name} included.`,
    link: { href: '/dashboard/settings/security#devices', label: 'Open trusted devices' },
  },
  {
    id: 'private-key',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['Can I see my private key?', 'Where is my recovery phrase?', 'How do I back up my passkey?'],
      ms: ['Boleh saya lihat kunci peribadi saya?', 'Bagaimana saya simpan salinan passkey?'],
      id: ['Bisakah saya melihat kunci pribadi saya?', 'Bagaimana cara mencadangkan passkey?'],
      zh: ['可以查看我的私钥吗？', '怎么备份通行密钥？'],
    },
    keys: [/(private|secret) keys?\b|(seed|recovery) (phrase|words?)/, /(back ?up|backup|save|sync)\w*.*passkey|passkey.*(back ?up|backup|sync|google|apple|icloud)/, /kunci (peribadi|pribadi)|frasa (benih|pemulihan)/, /私钥|助记词|备份.*(密钥|钥匙)/],
    answer: () => `A passkey has no words to write down, and nobody can read its key, not you and not ${BRAND.name}. Save it to your work Google, Apple or Microsoft account, or to your password manager, when your device asks where to keep it. Use your own account, never one that people share. Then it comes back on your next device. Security shows whether yours is saved.`,
    link: { href: '/dashboard/settings/security', label: 'Open Security' },
  },
  {
    id: 'second-sign-in',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['How do I connect my Google account?', 'Can I add a second way to sign in?', 'Can I sign in with Microsoft and Google?'],
      ms: ['Bagaimana saya sambung akaun Google?'],
      id: ['Bagaimana cara menghubungkan akun Google?'],
      zh: ['怎么绑定谷歌账户？', '可以加第二种登录方式吗？'],
    },
    keys: [/(connect|link|add|use)\w*.*\b(google|microsoft|gmail|outlook)\b/, /(second|another|other|backup) way to (sign|log) ?in/, /(sambung|hubungkan|menghubungkan|tambah).*(google|microsoft)/, /(绑定|连接).*(谷歌|微软|google|microsoft)|第二种登录/],
    answer: () => `Open Security and choose Connect beside Google or Microsoft. It works just after you sign in, so sign in again first if it asks. From then on you can use either one. A work account is better than a private one, because your company can keep it. It only signs you in: it moves no money and gives nobody a role.`,
    link: { href: '/dashboard/settings/security', label: 'Open Security' },
  },
  {
    id: 'security-watch',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['What does the Security button do?', 'What do you watch for me?', 'How do I make my account safer?'],
      ms: ['Bagaimana saya jadikan akaun lebih selamat?'],
      id: ['Bagaimana cara membuat akun saya lebih aman?'],
      zh: ['怎么让我的账户更安全？', '你们监控什么？'],
    },
    keys: [/security (button|radar|scan|check)|\bradar\b/, /(make|keep) (my|our) account (safe|safer|secure)/, /what do you (watch|monitor)/, /akaun lebih selamat|akun.*lebih aman/, /更安全|监控什么/],
    answer: () => `The Security button in the top bar shows what ${BRAND.name} watches for your business, with the time each was last looked at: your payments, the sanctions lists, money arriving, staff payments and the contracts behind your wallet. Under it are the steps that make your account safer, the most useful one first.`,
    link: { href: '/dashboard/settings/security', label: 'Open Security' },
  },
  {
    id: 'post-quantum',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['Are you ready for quantum computers?', 'What does post-quantum mean?', 'Is my wallet post-quantum?'],
      ms: ['Adakah dompet saya sedia untuk komputer kuantum?'],
      id: ['Apakah dompet saya siap untuk komputer kuantum?'],
      zh: ['你们支持抗量子签名吗？', '量子计算机安全吗'],
    },
    keys: [/quantum/, /kuantum/, /量子/],
    answer: () => `Your wallet is on Sui, and Sui already accepts post-quantum signatures on its main network. Your passkey is not one yet, because phones and laptops cannot make a post-quantum passkey for Sui today. When they can, you can add one to your wallet and keep the same business account.`,
    link: SECURITY_NOTE,
  },
  {
    id: 'who-holds',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['Who holds my money?', 'Who holds it?', 'Where is my money kept?', 'Do you hold my funds?'],
      ms: ['Siapa yang pegang wang saya?', 'Di mana wang saya disimpan?'],
      id: ['Siapa yang memegang uang saya?', 'Di mana uang saya disimpan?'],
      zh: ['谁保管我的钱？', '钱存在哪里'],
    },
    keys: [/who (holds|keeps|has|controls)/, /where (is|are|do you keep) (my|our) (money|funds)\b.*(kept|held|stored)?/, /do(es)? (you|splashz) (hold|keep|custody)/, /siapa.*(pegang|simpan|memegang|menyimpan)|(wang|duit|uang).*disimpan/, /(谁).*(保管|持有)|钱.*(放在|存在)哪/],
    answer: () => `You do. Your money sits in your business's own wallet, which your owners control. It never passes through a ${BRAND.name} account, so ${BRAND.name} has nothing to hold or lend.`,
    link: SECURITY_NOTE,
  },
  {
    id: 'freeze-or-take',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['Can Splashz freeze or take my money?', 'Can you take my money?', 'Can you freeze my account?'],
      ms: ['Bolehkah Splashz bekukan atau ambil wang saya?'],
      id: ['Bisakah Splashz membekukan atau mengambil uang saya?'],
      zh: ['Splashz能冻结或拿走我的钱吗？'],
    },
    keys: [/(freeze|seize|block|steal|confiscat)\w*.*(my|our) (money|funds|account|wallet|usdc)/, /(you|splashz).*(freeze|seize|take (my|our))/, /(bekukan|membekukan|ambil|mengambil).*(wang|duit|uang|akaun|akun)/, /冻结|拿走|没收/],
    answer: () => `${BRAND.name} holds no key that can move your money on its own, and it cannot start or approve a payment. It can stop its own service to you, for example if the terms are broken, and your wallet stays yours. A coin's issuer, such as Circle for USDC, sets its own rules and can freeze its coin.`,
    link: SECURITY_NOTE,
  },
  {
    id: 'stop-account',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['How do I stop my account in an emergency?', 'Can I stop all payments?', 'Someone may have my password, how do I stop payments?'],
      ms: ['Bagaimana saya hentikan semua bayaran?', 'Macam mana nak hentikan akaun saya?'],
      id: ['Bagaimana cara menghentikan semua pembayaran?', 'Bagaimana saya menghentikan akun saya?'],
      zh: ['怎么紧急停止我的账户？', '可以停止所有付款吗？'],
    },
    keys: [/\b(stop|pause|halt)\b.*\b(all|every|any)?\s*(payments?|my account|our account|the account)\b/, /emergency.*(stop|pause)|(stop|pause).*emergency/, /(hentikan|menghentikan).*(bayaran|pembayaran|akaun|akun)/, /(停止|暂停).*(付款|账户)/],
    answer: () => `Any one owner can do it. Open Settings, then Security, and choose Stop the account. You confirm with your passkey, and no payment through ${BRAND.name} can go out after that. Your money stays in your wallet. The signers of your wallet lift the stop together.`,
    link: { href: '/dashboard/settings/security', label: 'Open Security' },
  },
  {
    id: 'shutdown',
    topic: 'safety',
    status: 'undecided',
    q: {
      en: ['What if Splashz shuts down?', 'What happens if Splashz closes?'],
      ms: ['Apa jadi kalau Splashz tutup?'],
      id: ['Bagaimana jika Splashz tutup?'],
      zh: ['如果Splashz倒闭了怎么办？', 'Splashz关闭怎么办'],
    },
    keys: [/(shut ?down|shuts|closes?|closing|bankrupt|goes under|disappear|out of business)/, /(tutup|bankrap|bangkrut|gulung tikar)/, /(倒闭|关闭|停业|破产)/],
    answer: notSettled(`What happens if ${BRAND.name} closes`),
    link: SUPPORT,
  },
  {
    id: 'licence',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['Do you have a licence?', 'Is Splashz regulated?'],
      ms: ['Adakah Splashz berlesen?'],
      id: ['Apakah Splashz berlisensi?', 'Apakah Splashz diawasi regulator?'],
      zh: ['你们有牌照吗？', 'Splashz受监管吗'],
    },
    keys: [/licen[sc]|regulat|\bregistered with\b/, /berlesen|lesen|berlisensi|lisensi|izin|diawasi/, /牌照|执照|监管|合法/],
    answer: () => REQUIRED_HONESTY_SENTENCE,
    link: TERMS,
  },
  {
    id: 'privacy',
    topic: 'safety',
    status: 'ready',
    q: {
      en: ['What happens to my data?', 'Is my data private?'],
      ms: ['Apa jadi pada data saya?'],
      id: ['Bagaimana dengan data saya?'],
      zh: ['我的数据安全吗？', '隐私政策'],
    },
    keys: [/privacy|private|my data|personal data|data (protection|residency)|confidential|encrypt/, /data saya|privasi|kerahsiaan/, /隐私|数据/],
    answer: () => 'Sensitive documents are encrypted before they are stored, and only allowed people can open them. Questions you ask Zeke, with the account details needed to answer, go to the AI model provider. The privacy policy says what is kept and why.',
    link: { href: '/privacy-policy', label: 'Read the privacy policy' },
  },
  // Access
  {
    id: 'us-company',
    topic: 'access',
    status: 'ready',
    q: {
      en: ['Can a US company join?', 'Is Splashz available in the United States?', 'I am a US citizen, can I use it?'],
      ms: ['Bolehkah syarikat US menyertai?', 'Syarikat Amerika boleh guna?'],
      id: ['Apakah perusahaan AS bisa bergabung?', 'Apakah perusahaan Amerika bisa daftar?'],
      zh: ['美国公司可以注册吗？', '美国人能用吗'],
    },
    keys: [/\b(u\.?s\.?a?|united states|american)\b.*\b(company|business|citizen|person|join|use|sign ?up|available|open)/, /\b(company|business|citizen|join|available)\b.*\b(u\.s\.|usa|the us\b|united states|america)/, /(syarikat|perusahaan|orang).*(\bus\b|amerika|\bas\b)/, /美国/],
    answer: () => `No. ${BRAND.name} is not available to US persons.`,
    link: TERMS,
  },
  {
    id: 'countries',
    topic: 'access',
    status: 'undecided',
    q: {
      en: ['Which countries are supported?', 'Which countries can use Splashz?', 'Is my country supported?', 'Which countries are blocked?'],
      ms: ['Negara mana yang disokong?'],
      id: ['Negara mana saja yang didukung?'],
      zh: ['支持哪些国家？'],
    },
    keys: [/countr(y|ies)|jurisdiction|which markets|available in (my|our|[a-z]+)\b/, /negara/, /国家|地区/],
    answer: (f) => `${BRAND.name} is not available to US persons. The full list of supported and blocked countries is not settled yet. Please ask Support at ${f.supportEmail} about your country.`,
    link: SUPPORT,
  },
  {
    id: 'kyb-documents',
    topic: 'access',
    status: 'ready',
    q: {
      en: ['Which documents do I need?', 'What documents do you need to verify my company?'],
      ms: ['Dokumen apa yang diperlukan?'],
      id: ['Dokumen apa saja yang dibutuhkan?'],
      zh: ['需要哪些文件？', '认证要什么材料'],
    },
    keys: [/(documents?|paperwork|papers)\b.*\b(need|required|require|verify|kyb|kyc|sign ?up|onboard)/, /(what|which).*\b(documents?|paperwork)/, /dokumen|berkas/, /(文件|材料|资料|证件)/],
    answer: () => 'Have these ready: your company registration, the directors and owners with how much each owns, proof of your business address, an ID for each owner, what you will pay and where, and where your money comes from. Account setup shows what to upload.',
    link: BUSINESS,
  },
  {
    id: 'kyb-time',
    topic: 'access',
    status: 'undecided',
    q: {
      en: ['How long does verification take?', 'How long is the company check?'],
      ms: ['Berapa lama pengesahan mengambil masa?'],
      id: ['Berapa lama proses verifikasi?'],
      zh: ['审核要多久？', '认证需要多长时间'],
    },
    keys: [/(how long|how many days|when will).*\b(verif|kyb|kyc|company check|review|approval of (my|our) (business|company|account))/, /(verif\w*|kyb|kyc|company check).*(how long|take)/, /berapa lama.*(pengesahan|semakan|verifikasi|kelulusan)/, /(审核|认证|验证).*(多久|多长|几天)/],
    answer: notSettled('How long the company check takes'),
    link: BUSINESS,
  },
  {
    id: 'kyb-rejected',
    topic: 'access',
    status: 'ready',
    q: {
      en: ['Why was I rejected?', 'Why was my business rejected?', 'My verification failed'],
      ms: ['Kenapa permohonan saya ditolak?'],
      id: ['Mengapa pengajuan saya ditolak?'],
      zh: ['为什么我的申请被拒绝了？'],
    },
    keys: [/(why|reason).*(rejected|declined|refused|not approved|failed)/, /(verification|kyb|application|account).*(rejected|declined|failed|not approved)/, /ditolak|tidak diluluskan|tidak disetujui/, /被拒|拒绝了|未通过|没通过/],
    answer: (f) => `Account setup shows the state of your company check, and any note Splashz left or anything more it needs. If the reason is not there, ask Support at ${f.supportEmail} and a person will look at it.`,
    link: BUSINESS,
  },
  {
    id: 'kyb-steps',
    topic: 'access',
    status: 'ready',
    q: {
      en: ['How do I get verified?', 'How do I open an account?', 'How do I get started?', 'What is the company check?'],
      ms: ['Bagaimana saya nak daftar dan disahkan?', 'Macam mana nak mula?'],
      id: ['Bagaimana cara mendaftar dan verifikasi?', 'Bagaimana cara memulai?'],
      zh: ['怎么开户认证？', '如何开始使用'],
    },
    keys: [/(get|become|be) (verified|started)|how (do|can) (i|we) (start|begin|sign ?up|register|onboard|verify|open an account)|new here|tutorial|company check|\bkyb\b|\bkyc\b|verification/, /(daftar|mendaftar|disahkan|pengesahan|verifikasi|cara mula|memulai)/, /开户|注册|认证|怎么开始|如何开始/],
    answer: () => `Sign in, then open Account setup. Your business sends its details and documents, and ${BRAND.name} checks the company itself. No money can move, in or out, until your business is approved.`,
    link: BUSINESS,
  },
  // Adding money
  {
    id: 'wrong-network',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['I sent on the wrong network or to the wrong deposit address', 'What if I send on the wrong network?', 'I used the wrong network'],
      ms: ['Saya hantar di rangkaian yang salah', 'Kalau salah network macam mana?'],
      id: ['Saya kirim di jaringan yang salah', 'Bagaimana jika salah jaringan?'],
      zh: ['我发错网络了怎么办？', '充值用错链了'],
    },
    keys: [/wrong (network|chain|deposit|coin|token)/, /(rangkaian|jaringan|network|chain).*salah|salah.*(rangkaian|jaringan|network|chain)/, /(错|错误).*(网络|链)|(网络|链).*错/],
    answer: (f) => `A coin sent on the wrong network or to the wrong address may not arrive and may be lost. Send only on the network the page shows, and copy the address from ${BRAND.name}. If it has happened, contact Support at ${f.supportEmail} with the transaction number.`,
    link: WALLET,
  },
  {
    id: 'held-money',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['Why is my money held?', 'My deposit is on hold', 'I sent from another wallet'],
      ms: ['Kenapa wang saya ditahan?'],
      id: ['Mengapa uang saya ditahan?'],
      zh: ['为什么我的钱被扣住了？', '资金被暂扣'],
    },
    keys: [/\b(held|on hold|frozen deposit|stuck deposit|not credited|not showing|has not arrived|hasn.t arrived|missing deposit)\b/, /(sent|send) (it )?from (another|a different|an unsaved|a new) wallet/, /ditahan|belum (masuk|sampai)|tidak masuk/, /暂扣|扣住|没到账|未到账/],
    answer: () => `${BRAND.name} takes your own money only from a wallet your business has added and proved. Money from any other wallet is held and can be sent back. Money can also wait while a check runs. The Wallet page shows what is held, and Support can help you return it.`,
    link: WALLET,
  },
  {
    id: 'saved-wallets',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['What is a saved wallet?', 'How do I add my own wallet?', 'How do I prove my wallet?', 'Why is there a 24 hour wait?'],
      ms: ['Bagaimana tambah dompet sendiri?'],
      id: ['Bagaimana cara menambah dompet sendiri?'],
      zh: ['怎么添加自己的钱包？', '如何验证钱包'],
    },
    keys: [/(save|saved|add|prove|verify|link|connect|register)\w*.*(my|own|our|a|new)? ?wallet/, /wait.*(new|saved) wallet|new(ly)? (saved )?wallet|24.?hour/, /(tambah|sahkan|buktikan|verifikasi).*(dompet|wallet)/, /(添加|绑定|验证).*钱包|钱包.*(添加|绑定|验证)/],
    answer: (f) => `Your business adds its own wallet and proves it is yours, usually by signing a message with it. ${BRAND.name} accepts and sends your own-account money only to saved wallets. Money out to a wallet you have just saved waits ${f.newWalletWaitHours} hours.`,
    link: WALLET,
  },
  {
    id: 'from-exchange',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['Can I send from Binance?', 'From Binance?', 'Can I send from an exchange?'],
      ms: ['Boleh saya hantar dari Binance?'],
      id: ['Bisakah saya kirim dari Binance?'],
      zh: ['可以从币安转入吗？', '能从交易所充值吗'],
    },
    keys: [/(from|using).*\b(binance|okx|bybit|coinbase|kraken|an exchange|my exchange|tokocrypto|luno|indodax)\b/, /(dari|daripada).*(binance|bursa|exchange|tokocrypto|indodax|luno)/, /(币安|交易所).*(转|充|提)|从.*(币安|交易所)/],
    answer: (f) => `Not straight from the exchange. ${BRAND.name} accepts your money only from a wallet your business has added and proved, and an exchange pays from its own wallet. Move it to your own saved wallet first, then send it on. Money from any other wallet is held and can be returned. Money out to a wallet you have just saved waits ${f.newWalletWaitHours} hours.`,
    link: WALLET,
  },
  {
    id: 'usdt-tron',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['Can I send USDT from Tron?', 'USDT from Tron?', 'Do you take TRC20?'],
      ms: ['Boleh hantar USDT dari Tron?'],
      id: ['Bisakah kirim USDT dari Tron?'],
      zh: ['可以用Tron上的USDT充值吗？', '支持TRC20吗'],
    },
    keys: [/usdt.*tron|tron.*usdt|trc.?20/],
    answer: (f) => (f.origins.some((o) => o.token === 'USDT' && /^tron$/i.test(o.chain))
      ? 'Yes. Send USDT on that network from your own saved wallet, to the address the Add money page shows. It arrives as USDC.'
      : `That is not open for you right now. The Add money page shows which coins and networks are open, or ask Support at ${f.supportEmail}.`),
    link: WALLET,
  },
  {
    id: 'local-coins',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['Can I use MYRC or IDRX?', 'MYRC or IDRX?', 'Do you take ringgit or rupiah stablecoins?'],
      ms: ['Boleh guna MYRC atau IDRX?'],
      id: ['Bisakah pakai IDRX atau MYRC?'],
      zh: ['支持MYRC或IDRX吗？'],
    },
    keys: [/myrc|idrx/, /(ringgit|rupiah).*(stable ?coin|token|coin)/],
    answer: (f) => {
      const open = f.localCoins.filter((c) => c.open).map((c) => c.name);
      return open.length > 0
        ? `You can bring in ${list(open)}. You change it to USDC in your own wallet on the Add money page, then the USDC comes in.`
        : `Changing ${list(f.localCoins.map((c) => c.name))} to USDC is not open right now. The Add money page shows what is open.`;
    },
    link: WALLET,
  },
  {
    id: 'card-bank-topup',
    topic: 'adding',
    status: 'undecided',
    q: {
      en: ['Can I add money by card or bank transfer?', 'Card or bank transfer?', 'Can I pay in with a credit card?'],
      ms: ['Boleh tambah wang guna kad atau pindahan bank?'],
      id: ['Bisakah top up pakai kartu atau transfer bank?'],
      zh: ['可以用银行卡或银行转账充值吗？'],
    },
    keys: [/(card|bank transfer|wire|fpx|duitnow|virtual account)\b.*(add|top ?up|deposit|fund|pay in|money)/, /(add|top ?up|deposit|fund|pay in)\b.*(card|bank transfer|wire|fpx|duitnow|fiat)/, /^(card or bank|credit card|debit card)/, /(kad|kartu|transfer bank|pindahan bank).*(tambah|top ?up|deposit)|(tambah|top ?up|deposit).*(kad|kartu|transfer bank|pindahan bank)/, /(银行卡|信用卡|银行转账).*(充值|入金|存)/],
    answer: notSettled('Adding money by card or bank transfer'),
    link: SUPPORT,
  },
  {
    id: 'receiving-account',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['What is the receiving account?', 'What are my receiving addresses?'],
      ms: ['Apa itu akaun penerimaan?'],
      id: ['Apa itu rekening penerimaan?'],
      zh: ['什么是收款账户？', '我的收款地址'],
    },
    keys: [/receiving (account|address)|deposit address/, /(akaun|akun|rekening|alamat) (penerimaan|deposit|terima)/, /收款(账户|地址)|充值地址/],
    answer: () => 'It is your set of permanent addresses, one for each network that is open. Send each coin only on its own network. What arrives is changed to USDC and moved to your own wallet, and money from a wallet you have not saved is held.',
    link: WALLET,
  },
  {
    id: 'networks',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['Which networks and coins do you take?', 'Which networks and coins?', 'Which coins do you support?', 'Which chains are supported?'],
      ms: ['Rangkaian dan syiling apa yang diterima?'],
      id: ['Jaringan dan koin apa yang diterima?'],
      zh: ['支持哪些网络和币种？'],
    },
    keys: [/(which|what) (networks?|chains?|coins?|tokens?|currenc)/, /(rangkaian|jaringan|syiling|koin|token|mata wang|mata uang) (apa|mana)/, /哪些(网络|链|币)|币种/],
    answer: (f) => coinsIn(f),
    link: WALLET,
  },
  // Paying
  {
    id: 'cancel',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['Can I cancel or reverse a payment?', 'Cancel or reverse?', 'Can I undo a payment?', 'Can I get a refund?', 'My payment failed'],
      ms: ['Boleh saya batalkan pembayaran?', 'Boleh tarik balik bayaran?'],
      id: ['Bisakah saya membatalkan pembayaran?'],
      zh: ['可以取消或撤销付款吗？', '能退款吗'],
    },
    keys: [/cancel|revers|undo|call it back|refund|money back|charge ?back|fail(ed|s|ure)?\b|stuck|bounce/, /batal|tarik balik|bayaran balik|pengembalian|gagal/, /取消|撤销|撤回|退款|退回|失败/],
    answer: () => 'Before it is approved, you can decline it and nothing moves. Once it is approved, signed and confirmed, it cannot be reversed. To give money back, the person you paid sends a new payment. If a payment is stuck or failed, History shows where it stands.',
    link: HISTORY,
  },
  {
    id: 'wrong-address',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['I sent to the wrong address', 'I paid the wrong address'],
      ms: ['Saya hantar ke alamat yang salah'],
      id: ['Saya kirim ke alamat yang salah'],
      zh: ['我转错地址了', '发错地址怎么办'],
    },
    keys: [/wrong (address|wallet|person|account|recipient)/, /(alamat|dompet|penerima).*salah|salah.*(alamat|dompet|penerima|hantar|kirim)/, /(错|错误).*(地址|钱包|账户)|(地址|钱包).*错|转错|打错/],
    answer: (f) => `A confirmed payment cannot be reversed, and ${BRAND.name} cannot pull it back. Ask the person who holds that address to send it back. Check the address before you approve. Support at ${f.supportEmail} can help you find the record.`,
    link: HISTORY,
  },
  {
    id: 'pay-many',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['Can I pay many at once?', 'Pay many at once?', 'Can I do a batch payment or payroll?', 'What format is the payout sheet?'],
      ms: ['Boleh bayar ramai serentak?'],
      id: ['Bisakah bayar banyak sekaligus?'],
      zh: ['可以批量付款吗？'],
    },
    keys: [/(many|several|multiple|everyone).*(at once|together|one go)|batch|bulk|payroll|payout sheet|\bcsv\b|file format|columns|template|upload.*(file|sheet)/, /serentak|sekaligus|gaji|pukal|massal/, /批量|一次.*(付|转)|工资/],
    answer: (f) => (f.launchStablecoin
      ? `Not in this first launch. Pay one person at a time from Send for now: a saved recipient makes the next payment to them quick. Paying many people at once comes later.`
      : `Yes. Attach a payout sheet to Zeke, or paste the rows, with the columns recipient, amount and reference. Splashz checks each row against your saved recipients and shows them to you. A batch holds up to ${f.batchMax} payments, and your owners sign it once.`),
    link: RECIPIENTS,
  },
  {
    id: 'batch-approve',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['How do I authorize a batch payout?', 'How do I approve a batch?'],
      ms: ['Bagaimana luluskan pembayaran berkelompok?'],
      id: ['Bagaimana menyetujui pembayaran massal?'],
      zh: ['怎么批准批量付款？'],
    },
    keys: [/(authori[sz]e|approve|sign|confirm).*(batch|payroll)|(batch|payroll).*(authori[sz]|approv|sign)/],
    answer: (f) => (f.launchStablecoin
      ? 'Batches are not open in this first launch, so there is nothing to approve. Your owners approve each payment on its own, with their passkeys.'
      : 'Open Batch payouts, upload your sheet, and check each row. Your business owners then approve the batch with their own passkeys, and it is paid in one transaction.'),
    link: { href: '/dashboard/transfer', label: 'Open Send' },
  },
  {
    id: 'bank-fee',
    topic: 'fees',
    status: 'ready',
    q: {
      en: ['What is the fee to a bank?', 'Fee to a bank?', 'How much to send to a bank account?'],
      ms: ['Berapa caj hantar ke bank?'],
      id: ['Berapa biaya kirim ke bank?'],
      zh: ['转到银行的手续费是多少？'],
    },
    keys: [/(fee|cost|price|charge|how much|rate).*\bbank\b|\bbank\b.*(fee|cost|price|charge)/, /(caj|yuran|biaya|kos|tarif).*bank/, /银行.*(费用|手续费|收费)|(费用|手续费).*银行/],
    answer: (f) => `To a bank, ${BRAND.name}'s fee is from ${f.bankFrom}, and the bank off-ramp quote comes on top. All in it is ${f.bankAllIn}. ${f.feesOn ? '' : `No ${BRAND.name} fee is charged yet. `}${bankLine(f)} You see the exact quote before you approve.`,
  },
  {
    id: 'bank-opens',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['When do bank payouts open?', 'When can I pay to a bank?', 'Which bank currencies can you pay?'],
      ms: ['Bila pembayaran bank dibuka?'],
      id: ['Kapan pembayaran ke bank dibuka?'],
      zh: ['银行付款什么时候开放？'],
    },
    keys: [/(when|which).*\bbank (payouts?|payments?|transfers?|currenc)|bank payouts?.*(open|start|launch|ready|available)/, /(bila|kapan).*bank/, /银行.*(什么时候|何时|开放|上线)/],
    answer: (f) => `${bankLine(f)} Until then you pay in USDC, to a wallet or a ${BRAND.name} business.`,
    link: PAY,
  },
  {
    id: 'bank-supplier',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['Can I pay a supplier with a bank account in Malaysia?', 'A bank in Malaysia?', 'Can I pay a bank account in Indonesia?', 'Can I pay to my supplier bank?'],
      ms: ['Boleh bayar ke akaun bank di Malaysia?'],
      id: ['Bisakah bayar ke rekening bank di Indonesia?'],
      zh: ['可以付到马来西亚的银行账户吗？'],
    },
    keys: [/\bbank\b.*\b(malaysia|indonesia|philippines|vietnam|thailand|singapore)|(pay|send|transfer|payout).*(to|into) (a |my |our |the |their )?(\w+ )?bank|cash ?out|off-?ramp|money out|withdraw.*bank|to (my|our|the|a) bank|bank account/, /(akaun|akun|rekening) bank|ke bank/, /银行账户|提现|出金/],
    answer: (f) => `Not yet. ${bankLine(f)} Money out to a bank account is then a withdrawal from your business wallet: the USDC goes to a payout partner, which pays your bank. Splashz's fee on a bank payout is ${f.bankPrice}${f.feesOn ? '' : ', once fees start'}, and the partner's off-ramp quote is shown before you approve.`,
    link: PAY,
  },
  {
    id: 'pay-exchange',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['Can I pay to an exchange account?', 'An exchange account?', 'Can my supplier receive on an exchange?'],
      ms: ['Boleh bayar ke akaun bursa?'],
      id: ['Bisakah bayar ke akun exchange?'],
      zh: ['可以付到交易所账户吗？'],
    },
    keys: [/(to|into|on) (a |an |my |their )?(\w+ )?(exchange|binance|indodax|luno)|exchange (account|address|deposit)/, /(ke|akaun|akun) (bursa|exchange|binance)/, /(付|转).*交易所|交易所账户/],
    answer: (f) => `Yes, you can pay USDC to an exchange deposit address on ${f.home}. Save it as a recipient first, and check that the exchange takes USDC on ${f.home}. The price there: ${f.outsidePrice}.`,
    link: RECIPIENTS,
  },
  {
    id: 'pay-other-chain',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['Can I pay a BNB Chain wallet?', 'A BNB Chain wallet?', 'Can I pay someone on another chain?'],
      ms: ['Boleh bayar ke dompet rangkaian lain?'],
      id: ['Bisakah bayar ke dompet di jaringan lain?'],
      zh: ['可以付到其他链的钱包吗？'],
    },
    keys: [/bnb|bsc|(another|other|different) (chain|network)|(pay|send).*(ethereum|solana|tron|arbitrum|base) (wallet|address)/, /(rangkaian|jaringan) lain/, /其他(链|网络)|币安链/],
    answer: (f) => (f.otherChainPayoutOpen
      ? `Yes. You can pay a supplier in USDT or USDC on ${f.otherChain}, from your ${f.home} balance. The route's fee is shown before you approve, and your owners sign it. The ${BRAND.name} price: ${f.outsidePrice}.`
      : `${f.otherChain} payouts are not open right now. You can pay USDC on ${f.home}. Ask Support at ${f.supportEmail} about other networks.`),
    link: PAY,
  },
  {
    id: 'pay-supplier',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['How do I pay a supplier?', 'How do I send money?', 'How do I make a payment?', 'Can I pay a hotel or a freelancer?'],
      ms: ['Bagaimana saya bayar pembekal?'],
      id: ['Bagaimana cara membayar pemasok?'],
      zh: ['怎么付款给供应商？', '如何转账'],
    },
    keys: [/(how (do|can|to)|can (i|we)).*\b(pay|send|transfer)\b/, /(bagaimana|macam mana|cara|boleh|bisakah).*(bayar|membayar|hantar|kirim)/, /(怎么|如何|可以).*(付款|支付|转账|汇款)/],
    answer: (f) => `Open Send, choose a saved recipient or add one, and enter the amount. You see the fee and what they receive before you confirm. Your owners approve it and it is signed from your own wallet. Money out to a wallet you have just saved waits ${f.newWalletWaitHours} hours.`,
    link: PAY,
  },
  {
    id: 'recipients',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['How do I add a recipient?', 'Where are my saved recipients?'],
      ms: ['Bagaimana tambah penerima?'],
      id: ['Bagaimana cara menambah penerima?'],
      zh: ['怎么添加收款人？'],
    },
    keys: [/recipients?|beneficiar|payee|supplier list|vendor list|contacts/, /penerima/, /收款人/],
    answer: () => 'Recipients are under Recipients in the menu. Add a name and their address once, and check it. Zeke only prepares payments to a saved recipient, never to an address typed into the chat.',
    link: RECIPIENTS,
  },
  {
    id: 'splashz-name',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['What is a Splashz name?', 'How do I get a name like acme@splashz?', 'Can someone pay me by name?'],
      ms: ['Apa itu nama Splashz?', 'Boleh orang bayar saya guna nama?'],
      id: ['Apa itu nama Splashz?', 'Bisakah orang membayar saya dengan nama?'],
      zh: ['什么是Splashz名称？', '可以用名称收款吗？'],
    },
    keys: [/@splashz\b.*(name|get|choose|change)|splashz name|name on splashz|pay (me|us) by name|(choose|change|pick|get) (my|our|a) (splashz |business )?name/, /nama splashz/, /splashz名称/i],
    answer: () => `It is a short name another business types to pay you, in place of a wallet address, like acme@splashz. An owner chooses it in Settings, under Team and roles, once your business is approved. Whoever pays sees your registered name and country before they choose you. If you change it, the old name stays yours.`,
    link: { href: '/dashboard/settings#name', label: 'Choose your name' },
  },
  {
    id: 'invoices',
    topic: 'paying',
    status: 'ready',
    q: {
      en: ['How do I get paid by an invoice?', 'How do invoices work?'],
      ms: ['Bagaimana invois berfungsi?'],
      id: ['Bagaimana cara kerja invoice?'],
      zh: ['发票怎么用？', '如何收款'],
    },
    keys: [/invoice|get paid|receivable|pay ?link/, /invois|faktur|tagihan/, /发票|账单|收款/],
    answer: () => 'Invoices lets you make an invoice with a pay link your customer can settle in USDC. You can also attach an invoice to Zeke and it reads the details for you to check.',
    link: { href: '/dashboard/invoices', label: 'Open Invoices' },
  },
  // Fees
  {
    id: 'fee-amount',
    topic: 'fees',
    status: 'ready',
    q: {
      en: ['What is the fee on 5,000 USDC to a Sui wallet?', 'Fee on 5,000 USDC to a Sui wallet?', 'How much to send 1,000 USDC?'],
      ms: ['Berapa caj untuk hantar 5,000 USDC?'],
      id: ['Berapa biaya kirim 5.000 USDC?'],
      zh: ['转5000 USDC手续费多少？'],
    },
    keys: [/(fee|cost|charge|how much).*\d[\d,.]*\s?(k )?(usdc|usd|dollars?)/, /(caj|yuran|biaya|kos).*\d[\d,.]*\s?(usdc|usd)/, /\d[\d,.]*\s?(usdc|usd).*(手续费|费用|收费)|(手续费|费用).*\d[\d,.]*\s?(usdc|usd)/],
    answer: (f) => `${f.amountExample ?? f.priceLine} You see the exact fee before you approve.`,
    link: PAY,
  },
  {
    id: 'monthly-fee',
    topic: 'fees',
    status: 'undecided',
    q: {
      en: ['Is there a monthly fee?', 'Do I pay a subscription?'],
      ms: ['Ada yuran bulanan?'],
      id: ['Apakah ada biaya bulanan?'],
      zh: ['有月费吗？'],
    },
    keys: [/monthly (fee|charge|cost)|subscription|per month|annual fee|setup fee/, /(yuran|biaya|caj) (bulanan|langganan)|langganan/, /月费|订阅/],
    answer: notSettled('Whether there is a monthly fee'),
    link: SUPPORT,
  },
  {
    id: 'volume',
    topic: 'fees',
    status: 'ready',
    q: {
      en: ['Is there a discount for high volume?'],
      ms: ['Ada diskaun untuk jumlah besar?'],
      id: ['Apakah ada diskon untuk volume besar?'],
      zh: ['大额有优惠吗？'],
    },
    keys: [/volume|discount|cheaper|enterprise pricing/, /diskaun|diskon|potongan harga/, /优惠|折扣/],
    answer: (f) => `${BRAND.name} has no volume or batch rate: each payment is priced on its own, by where it goes and how large it is. ${f.priceLine} A business discount, when ${BRAND.name} agrees one, only ever lowers the fee, and your quote shows it before you approve. No fee can exceed ${f.ceiling} of the amount: the network refuses one above it.`,
  },
  {
    id: 'gas',
    topic: 'fees',
    status: 'ready',
    q: {
      en: ['Do I need SUI?', 'Who pays gas?', 'Is there a network fee?'],
      ms: ['Perlu ke saya ada SUI?', 'Siapa bayar gas?'],
      id: ['Apakah saya perlu SUI?', 'Siapa yang membayar gas?'],
      zh: ['我需要SUI吗？', '谁付gas费'],
    },
    keys: [/\bgas\b|network fee|(need|hold|buy|have)( any| some)? sui\b|sponsor/, /(perlu|butuh|kena).*\bsui\b|biaya jaringan|yuran rangkaian/, /gas费|矿工费|网络费|需要.*sui/],
    answer: (f) => (f.gasless
      ? `No ${f.homeCoin} is needed to send USDC: a USDC transfer from your wallet has no network fee at all, because ${f.home} carries USDC between wallets without gas.${f.launchStablecoin ? '' : ` An x402 API payment, or a claim of USDC bridged in from another chain, still needs a little ${f.homeCoin} for gas.`}`
      : `For USDC you send from your own wallet, that wallet pays the ${f.home} network fee in ${f.homeCoin}, a few thousandths of a ${f.homeCoin} a transfer.`),
  },
  // Team
  {
    id: 'approvals',
    topic: 'team',
    status: 'ready',
    q: {
      en: ['How do approvals work?', 'Who has to approve a payment?', 'Who signs a payment?'],
      ms: ['Bagaimana kelulusan berfungsi?'],
      id: ['Bagaimana persetujuan bekerja?'],
      zh: ['审批是怎么运作的？', '付款需要谁批准'],
    },
    keys: [/approv|maker.?checker|who (signs|approves)|second (person|approval)|dual control/, /(kelulusan|lulus|persetujuan|setuju)/, /审批|批准|签名/],
    answer: (f) => `Every payment is approved by people on your team and signed from your business's own wallet. A payment above your second approval line, which starts at ${f.secondApproval}, needs an owner as well. Zeke can prepare a payment but never approve or send it.`,
    link: { href: '/dashboard/approve', label: 'Open approvals' },
  },
  {
    id: 'invite',
    topic: 'team',
    status: 'ready',
    q: {
      en: ['How do I invite staff?', 'Invite staff?', 'How do I add a team member?'],
      ms: ['Bagaimana saya jemput staf?'],
      id: ['Bagaimana cara mengundang staf?'],
      zh: ['怎么邀请员工？', '添加团队成员'],
    },
    keys: [/(invite|add|remove).*(staff|team|member|user|colleague|accountant|approver|owner)/, /(jemput|undang|mengundang|tambah).*(staf|pekerja|karyawan|ahli|pasukan|tim)/, /邀请|添加.*(员工|成员)|团队成员/],
    answer: () => 'An owner or the Finance lead opens Settings, then Team and roles, and presses Invite someone. Choose their role there. Changes to who can sign for the wallet stay with the owners.',
    link: SETTINGS,
  },
  {
    id: 'roles',
    topic: 'team',
    status: 'ready',
    q: {
      en: ['What are the team roles?', 'What can each role do?', 'What can an approver do?'],
      ms: ['Apakah peranan dalam pasukan?'],
      id: ['Apa saja peran dalam tim?'],
      zh: ['团队有哪些角色？'],
    },
    keys: [/\broles?\b|finance lead|viewer|what can (a|an) (owner|staff|approver)/, /peranan|peran/, /角色|权限/],
    answer: () => 'Owners sign for the business wallet and run the team. A Finance lead manages staff, approvers and viewers. Staff pay within the rule they hold, approvers approve, and viewers read.',
    link: SETTINGS,
  },
  {
    id: 'limits',
    topic: 'team',
    status: 'ready',
    q: {
      en: ['What are my limits?', 'What is the payment limit?', 'How do I raise my limit?'],
      ms: ['Apakah had saya?'],
      id: ['Berapa batas saya?'],
      zh: ['我的限额是多少？', '怎么提高限额'],
    },
    keys: [/\blimits?\b|maximum (amount|payment)|how much can (i|we) (pay|send)/, /had|batas|limit/, /限额|上限/],
    answer: (f) => `These are the standard limits for automatic payments: ${f.limits.perPayment} each, ${f.limits.daily} a day and ${f.limits.monthly} a month, and an allowance lasts ${f.limits.days} days. Your business may start lower. Settings shows yours. An owner can lower them at once, or ask Splashz for more.`,
    link: { href: '/dashboard/settings/spending-rules', label: 'Open spending rules' },
  },
  {
    id: 'stop',
    topic: 'team',
    status: 'ready',
    q: {
      en: ['How do I stop everything?', 'Stop everything?', 'How do I pause all payments?', 'My account is compromised'],
      ms: ['Bagaimana hentikan semua pembayaran?'],
      id: ['Bagaimana cara menghentikan semua pembayaran?'],
      zh: ['怎么停止所有付款？', '紧急暂停'],
    },
    keys: [/stop (everything|all)|pause (all|everything|payments)|emergency|compromised|hacked|kill switch|freeze (my|our|the) (account|wallet)/, /(henti|hentikan|menghentikan|jeda).*(semua|pembayaran)|kecemasan|darurat/, /停止|暂停|紧急|被盗/],
    answer: (f) => `An owner can pause all automatic payments on the spending rules page, decline any request that is waiting, and remove a person from the team. A payment already confirmed cannot be reversed. If you think someone got in, tell Support at ${f.supportEmail} at once.`,
    link: { href: '/dashboard/settings/spending-rules', label: 'Open spending rules' },
  },
  // Records and help
  {
    id: 'einvoice-tax',
    topic: 'records',
    status: 'ready',
    q: {
      en: ['What about tax or MyInvois?', 'Tax or MyInvois?', 'Do I need to pay tax on this?'],
      ms: ['Bagaimana dengan cukai atau MyInvois?'],
      id: ['Bagaimana dengan pajak?'],
      zh: ['税务和MyInvois怎么处理？', '要交税吗'],
    },
    keys: [/\btax|myinvois|e-?invoice|lhdn|\bvat\b|\bgst\b|accounting treatment/, /cukai|pajak/, /税|电子发票/],
    answer: () => `I cannot give tax advice; ask your accountant. For a Malaysian business paying a supplier outside Malaysia, ${BRAND.name} can make a self-billed e-invoice file on the payment's receipt. You upload it in MyInvois yourself.`,
    link: HISTORY,
  },
  {
    id: 'export',
    topic: 'records',
    status: 'ready',
    q: {
      en: ['Can I export my records?', 'Export?', 'How do I download my payment history?'],
      ms: ['Boleh eksport rekod saya?'],
      id: ['Bisakah mengekspor catatan saya?'],
      zh: ['可以导出记录吗？'],
    },
    keys: [/export|download.*(history|records?|transactions?|csv|report)|accounting file/, /eksport|ekspor|muat turun|unduh/, /导出|下载/],
    answer: () => 'Yes. Open History and press Export, then choose the period and what to include. The file is made on the spot for your accountant.',
    link: HISTORY,
  },
  {
    id: 'statements',
    topic: 'records',
    status: 'ready',
    q: {
      en: ['Where are my receipts and statements?', 'Can I get a statement?', 'Where is my payment history?', 'What is the status of my payment?', 'Where are receipts stored?'],
      ms: ['Di mana resit dan penyata saya?'],
      id: ['Di mana kuitansi dan laporan saya?'],
      zh: ['在哪里看收据和账单记录？', '付款状态'],
    },
    keys: [/receipts?|statements?|history|transactions|past payments|proof of payment|audit trail|status of|where is (my|the) (transfer|payment|payout)|track/, /resit|penyata|sejarah|kuitansi|riwayat|status/, /收据|对账单|记录|状态/],
    answer: () => 'History lists every payment with its receipt, which you can download as a PDF, and where it stands. Use Export there for a period.',
    link: HISTORY,
  },
  {
    id: 'balance',
    topic: 'records',
    status: 'ready',
    q: {
      en: ['What is my balance?', 'How much do I have?'],
      ms: ['Berapa baki saya?'],
      id: ['Berapa saldo saya?'],
      zh: ['我的余额是多少？'],
    },
    keys: [/balances?|how much (do|have) (i|we) (have|got)|available funds/, /baki|saldo/, /余额/],
    answer: (f) => f.noBalance,
    link: WALLET,
  },
  {
    id: 'support',
    topic: 'records',
    status: 'ready',
    q: {
      en: ['How do I contact support?', 'Contact support?', 'I want to talk to a human', 'I have a complaint'],
      ms: ['Bagaimana hubungi sokongan?', 'Saya nak cakap dengan orang'],
      id: ['Bagaimana menghubungi dukungan?', 'Saya mau bicara dengan manusia'],
      zh: ['怎么联系客服？', '我要找人工客服'],
    },
    keys: [/support|customer service|talk to (a |some)?(human|person|someone)|real person|complaint|contact (you|us|splashz)|help desk/, /sokongan|khidmat pelanggan|dukungan|layanan pelanggan|manusia|hubungi|aduan|keluhan/, /客服|人工|联系|投诉/],
    answer: (f) => `Write to ${f.supportEmail}, or open Support in the menu and send a ticket. Your ticket and every reply stay there. I can fill in the form for you, and you press send.`,
    link: SUPPORT,
  },
  // Treasury
  {
    id: 'shariah',
    topic: 'treasury',
    status: 'undecided',
    q: {
      en: ['Is Splashz Shariah-compliant?', 'Shariah-compliant?', 'Is it halal?'],
      ms: ['Adakah Splashz patuh Syariah?', 'Halal ke?'],
      id: ['Apakah Splashz sesuai syariah?', 'Apakah halal?'],
      zh: ['符合伊斯兰教法吗？', '清真吗'],
    },
    keys: [/shar[i']?i?ah?|sharia|syariah|halal|islamic/, /伊斯兰|清真/],
    answer: (f) => `A Shariah statement for ${BRAND.name} itself is not settled yet. The Treasury product USDY is not Shariah-compliant. Please ask Support at ${f.supportEmail}.`,
    link: SUPPORT,
  },
  {
    id: 'redeem',
    topic: 'treasury',
    status: 'ready',
    q: {
      en: ['Is there a notice period for Treasury?', 'How do I redeem USDY?', 'How long does it take to get my money out of Treasury?'],
      ms: ['Bagaimana tebus USDY?'],
      id: ['Bagaimana cara mencairkan USDY?'],
      zh: ['怎么赎回USDY？'],
    },
    keys: [/notice period|redeem|redemption|(withdraw|money out|get .* out).*(treasury|usdy)|(treasury|usdy).*(withdraw|money out)/, /tebus|cairkan|mencairkan/, /赎回/],
    answer: (f) => f.treasuryRedemption,
    link: TREASURY,
  },
  {
    id: 'yield',
    topic: 'treasury',
    status: 'ready',
    q: {
      en: ['Is yield promised?', 'What is the treasury yield?', 'Can I earn interest on idle money?'],
      ms: ['Adakah pulangan dijamin?'],
      id: ['Apakah imbal hasil dijamin?'],
      zh: ['收益有保证吗？', '闲置资金能赚利息吗'],
    },
    keys: [/yield|apy|\binterest\b|\bearn|idle (cash|money|funds)|t-?bills?|usdy|returns? on/, /pulangan|faedah|imbal hasil|bunga/, /收益|利息|理财/],
    answer: (f) => `${f.treasury} Yield is never promised.`,
    link: TREASURY,
  },
  {
    id: 'treasury-bulan',
    topic: 'treasury',
    status: 'ready',
    q: {
      en: ['What is Treasury and Bulan?', 'What is Bulan?', 'What is Treasury?'],
      ms: ['Apa itu Bulan?', 'Apa itu Treasury?'],
      id: ['Apa itu Bulan?'],
      zh: ['什么是Bulan？', '国库功能是什么'],
    },
    keys: [/\bbulan\b|treasury/, /国库/],
    answer: (f) => `Treasury is by Bulan, ${BRAND.name}'s own treasury house, for putting idle dollars to work. ${f.treasuryOpen ? 'The Treasury page shows what is open, and your wallet owners sign anything there.' : `It is not open in this first launch, which is stablecoin transfers. Ask Support at ${f.supportEmail} to hear about it.`} Yield is never promised.`,
    link: TREASURY,
  },
  {
    id: 'timing',
    topic: 'adding',
    status: 'ready',
    q: {
      en: ['How long does it take?', 'How long does a transfer take?', 'When will my money arrive?', 'Do payments work on weekends and public holidays?'],
      ms: ['Berapa lama masa diambil?', 'Berapa lama pindahan sampai?'],
      id: ['Berapa lama prosesnya?', 'Kapan uang saya sampai?'],
      zh: ['需要多长时间？', '多久到账'],
    },
    keys: [/how (long|fast|quick|soon)|when (will|does) .*(arrive|land|reach|show)|settlement (time|speed)|\binstant\b|weekend|public holiday|business hours|24\/?7|cut ?off/, /berapa lama|bila.*(sampai|masuk)|kapan.*(sampai|masuk)|hujung minggu|cuti/, /多久|多长时间|什么时候到|到账时间|周末|节假日/],
    answer: (f) => {
      const slow = f.slow.map((s) => `${s.chain} takes about ${s.minutes} minutes`);
      return `A payment on ${f.home} settles in seconds, at any hour, weekends and holidays included. Money from another network usually takes a few minutes${slow.length ? `; ${list(slow)}, because that network is slow to make a payment final` : ''}.`;
    },
  },
  // Zeke
  {
    id: 'zeke',
    topic: 'zeke',
    status: 'ready',
    q: {
      en: ['What can you do?', 'Can you move money?', 'What can you do? Can you move money?', 'Who are you?'],
      ms: ['Apa yang awak boleh buat?', 'Boleh awak pindahkan wang?'],
      id: ['Apa yang bisa kamu lakukan?', 'Bisakah kamu memindahkan uang?'],
      zh: ['你能做什么？', '你能转钱吗'],
    },
    keys: [/what can you (do|read|prepare)|can you (move|send|sign|approve)( my| our| the)? money|who are you|what are you|your name|\b0xwal\b|\boxwal\b|capabilities|what is zeke/, /(awak|anda|kamu).*(boleh|bisa|dapat).*(buat|lakukan|pindah)|siapa (awak|anda|kamu)/, /你(能|可以|会)做什么|你是谁|你能转/],
    answer: (f) => (f.launchStablecoin
      ? `I am Zeke. I can read balances, rates, recipients, invoices and compliance status, and prepare a USDC transfer to a saved wallet recipient for you to review. I cannot sign or send anything: you approve it and your own wallet signs. ${BRAND.name} is open for USDC on ${f.home} only for now, so I do not draft bank payouts, batches or treasury moves.`
      : 'I am Zeke. I can read balances, treasury state, corridor liquidity, rates, counterparties, invoices, netting opportunities and compliance status. I can also draft unsigned proposals and read a payout sheet you attach, so you can prepare a batch from it, but I cannot sign or submit transactions. That authority stays with you.'),
  },
];

export const HELP: readonly HelpEntry[] = [...MORE, ...PUBLIC_ENTRIES];

export function helpEntry(id: string): HelpEntry {
  const found = HELP.find((e) => e.id === id);
  if (!found) throw new RangeError(`no help entry ${id}`);
  return found;
}
