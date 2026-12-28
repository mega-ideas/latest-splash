/** What GET /api/wallet/overview answers (lib/server/wallet-overview.ts), as the page reads it. */
export type Overview = {
  role: string;
  walletState: 'ready' | 'none' | 'pending' | 'unavailable' | 'off';
  /** Where the business's account on Sui stands: `none` (an owner opens it first), `pending_verify` (open, not yet marked verified: no wallet yet) or `ready`. Absent on an older server. */
  businessAccount?: 'none' | 'pending_verify' | 'ready' | null;
  wallet: string | null;
  balance: { usdcMinor: string; heldMinor: string; availableMinor: string; holdsUnknown: boolean } | null;
  balanceError: string | null;
  /** Other stablecoins on Sui the wallet keeps as they are (lib/funding/sui-stablecoins.ts), each in its own units. Absent on an older server. */
  otherBalances?: Array<{ asset: string; symbol: string; name: string; decimals: number; totalMinor: string; heldMinor: string; availableMinor: string; taken: boolean }>;
  otherBalancesError?: string | null;
  /** `members` are the owners. `needed` (how many of them sign) and `backups` (keys that never sign a payment) are absent on an older server. */
  signers: {
    threshold: number;
    totalWeight: number;
    needed?: number;
    singleSigner: boolean;
    members: Array<{ name: string; you: boolean; weight: number }>;
    backups?: Array<{ kind: 'spare' | 'holder'; name: string | null; role: string }>;
  } | null;
  canManage: boolean;
  /** What this person may do with Add funds and Withdraw: owners both, others only what an owner granted. */
  access?: { addFunds: boolean; withdraw: boolean };
  /** Set while the business check is not complete: no money moves, and this says why. Absent on an older server. */
  locked?: { reason: string } | null;
};

export type FundingSource = {
  id: string;
  kind: 'bank_account' | 'card' | 'wallet';
  label: string;
  status: string;
  last4: string | null;
  chain: string | null;
  address: string | null;
  provider: string | null;
  verifiedAt: string | null;
};

/** GET /api/wallet/funding/sources: a funding source, and for a wallet where money out to it stands (lib/server/saved-wallets.ts). */
export type SavedWallet = FundingSource & {
  proofKind: string | null;
  savedBy: string | null;
  moneyOut: {
    state: 'unproven' | 'not_here' | 'off' | 'needs_owner' | 'waiting' | 'ready';
    /** When money may first go out to it. */
    from: string | null;
    askedBy: string | null;
    approvedBy: string | null;
    /** What this person's press would do now: ask for it, approve it, or nothing. */
    step: 'ask' | 'approve' | null;
  } | null;
};

/** GET /api/wallet/funding. */
export type FundingOptions = {
  wallet: string;
  channels: {
    provider: Array<{ id: string; label: string; methods: string[]; available: boolean; reason: string | null }>;
    wallet: { address: string; assets: Array<{ asset: string; converts: boolean; held?: boolean; symbol?: string; decimals?: number }> };
    cctp: { chains: Array<{ chain: string; label: string; fast: boolean }> };
    swap: { routes: Array<{ id: string; label: string }> };
    /** Other coins by NEAR Intents. Absent on an older server. */
    near?: { enabled: boolean; origins: Array<{ id: string; chain: string; token: string; label: string; chainLabel: string; decimals?: number; note?: string; kind?: 'stable' | 'volatile' | 'meme' }> };
    /** The business's own account at NEAR Intents with permanent addresses (off unless the server switches it on). */
    receiving?: { enabled: boolean };
    /** IDRX on Base, changed to USDC in the business's own wallet, then sent in as USDC on Base. Absent on an older server. */
    idrx?: { enabled: boolean };
    /** MYRC on Arbitrum, changed the same way, then sent in as USDC on Arbitrum. Absent on an older server. */
    myrc?: { enabled: boolean };
  };
  sources: FundingSource[];
  heldMinor: string;
};

export type Deposit = {
  id: string;
  digest: string;
  asset: string;
  amountMinor: string;
  status: string;
  holdReasons: string[];
  arrivedAt: string | null;
  sourceId: string | null;
  originChain?: string | null;
  originAddress?: string | null;
  returnedDigest?: string | null;
  returnedAt?: string | null;
  /** Whether the owners can send it back, why not, and the request that is open for it. Absent on an older server. */
  back?: { can: boolean; why: string | null; open: { id: string; status: 'awaiting_signatures' | 'sending' } | null };
};
