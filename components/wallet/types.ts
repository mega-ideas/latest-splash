/** What GET /api/wallet/overview answers (lib/server/wallet-overview.ts), as the page reads it. */
export type Overview = {
  role: string;
  walletState: 'ready' | 'none' | 'pending' | 'unavailable' | 'off';
  wallet: string | null;
  balance: { usdcMinor: string; heldMinor: string; availableMinor: string; holdsUnknown: boolean } | null;
  balanceError: string | null;
  signers: { threshold: number; totalWeight: number; singleSigner: boolean; members: Array<{ name: string; you: boolean; weight: number }> } | null;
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

/** GET /api/wallet/funding. */
export type FundingOptions = {
  wallet: string;
  channels: {
    provider: Array<{ id: string; label: string; methods: string[]; available: boolean; reason: string | null }>;
    wallet: { address: string; assets: Array<{ asset: string; converts: boolean }> };
    cctp: { chains: Array<{ chain: string; label: string; fast: boolean }> };
    swap: { routes: Array<{ id: string; label: string }> };
    /** Other coins by NEAR Intents. Absent on an older server. */
    near?: { enabled: boolean; origins: Array<{ id: string; chain: string; token: string; label: string; chainLabel: string }> };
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
};
