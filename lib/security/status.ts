/**
 * What the security radar says (Sky, 28 Dec 2026).
 *
 * Two lists. What Splashz watches for this business, each with the time it was last looked at. And what this person can
 * still do to make the account safer, most useful first.
 *
 * Every line is a fact somebody recorded: a check that has never run on this site says so, one that is overdue says so,
 * and the radar only says it is watching day and night when all of them are on. It never says how safe to feel.
 *
 * Pure and client-safe: the server reads the facts (lib/server/security-status.ts), this words them.
 */

export type PasskeyBackup = 'synced' | 'this_device';

export type SecurityFacts = {
  /** An owner of the business. The steps that change the business are theirs. */
  owner: boolean;
  now: string;
  watch: {
    /** The oldest of the sanctions lists' last refreshes. Null when none was ever read here. */
    sanctionsAt: string | null;
    /** The last look at the contracts behind every business wallet. */
    contractsAt: string | null;
    /** The last read of money arriving in this business's wallet. */
    depositsAt: string | null;
    hasWallet: boolean;
    /** The last time everything the wallet signed was matched with what its owners approved here. */
    signaturesAt: string | null;
    /** Payments the wallet signed that Splashz has no record of, still shown. */
    unknownSends: number;
    /** Staff spending alerts that are open now. Null for a person who is not shown them. */
    openAlerts: number | null;
    /** Owners of this business who said their key is lost, and it is not settled. Null for a person who is not shown them. */
    lostKeys: number | null;
    /** People of this business who asked Splashz for new sign-in codes, still going on. Null for a person who is not shown them. */
    codeResets: number | null;
  };
  me: {
    passkey: { set: boolean; backup: PasskeyBackup | null };
    signIn: { password: boolean; google: boolean; microsoft: boolean };
    /** A new device has to give a code. Null where this site cannot offer it. */
    codes: boolean | null;
  };
  business: {
    /** People who can approve a payment: owners and approvers. */
    approvers: number;
    /** Wallets of their own the business has proved it controls. */
    savedWallets: number;
    limitsSet: boolean;
    /** Backup keys the wallet has. Null while this site cannot add one yet. */
    backupKeys: number | null;
  };
};

export type WatchState = 'on' | 'late' | 'off' | 'alert';
export type WatchLine = { id: string; title: string; detail: string; state: WatchState; at: string | null };
export type SafetyStep = { id: string; title: string; why: string; action: string; href: string; done: boolean };

export type SecurityStatus = {
  /** good: all checks on and nothing left to do. next: something this person can add. alert: something needs a look. */
  level: 'good' | 'next' | 'alert';
  headline: string;
  detail: string;
  watching: WatchLine[];
  steps: SafetyStep[];
  done: number;
  total: number;
  quantum: { title: string; detail: string };
  /** Who looks after the code and the keys, and what has not been done yet. */
  care: CareLine[];
};

export type CareLine = { id: string; title: string; detail: string; done: boolean };

const HOUR = 3_600_000;
/** A list or a contract that nobody has looked at for this long is overdue, and the line says so. */
export const LATE_AFTER_MS = { sanctions: 48 * HOUR, contracts: 26 * HOUR, signatures: 3 * HOUR } as const;

/**
 * Said the same to everyone, and only what is true today. When a firm outside has checked the contracts, its name and the
 * link to its report go in OUTSIDE_AUDIT, and nowhere else. Never a firm that has not signed.
 */
export const OUTSIDE_AUDIT: { firm: string; report: string; on: string } | null = null;

export function careLines(audit: typeof OUTSIDE_AUDIT = OUTSIDE_AUDIT): CareLine[] {
  return [
    {
      id: 'keys',
      title: 'Your keys work here and nowhere else',
      detail:
        'A passkey signs only on Splashz. It has no words to copy, so nobody can open your business wallet in another wallet app or connect it to another site.',
      done: true,
    },
    {
      id: 'hands',
      title: 'No single person can change our code',
      detail: 'Every change is tested by machine first, and a second person must approve it.',
      done: true,
    },
    audit
      ? { id: 'audit', title: `Checked by ${audit.firm}`, detail: `An outside firm read our contracts line by line. Report of ${audit.on}: ${audit.report}`, done: true }
      : { id: 'audit', title: 'A check by an outside firm', detail: "Not done yet. The firm's name and its report will be here when it is.", done: false },
  ];
}

function timed(at: string | null, now: number, lateAfter: number | null): WatchState {
  if (!at) return 'off';
  const age = now - Date.parse(at);
  if (!Number.isFinite(age)) return 'off';
  return lateAfter !== null && age > lateAfter ? 'late' : 'on';
}

function watchLines(f: SecurityFacts): WatchLine[] {
  const now = Date.parse(f.now);
  const lists = timed(f.watch.sanctionsAt, now, LATE_AFTER_MS.sanctions);
  const contracts = timed(f.watch.contractsAt, now, LATE_AFTER_MS.contracts);
  const deposits = timed(f.watch.depositsAt, now, null);
  const signatures = timed(f.watch.signaturesAt, now, LATE_AFTER_MS.signatures);
  const unknown = f.watch.unknownSends;
  const alerts = f.watch.openAlerts ?? 0;
  const lost = f.watch.lostKeys ?? 0;
  const resets = f.watch.codeResets ?? 0;
  return [
    {
      id: 'payments',
      title: 'Every payment you make',
      detail: 'Checked against your limits and the sanctions lists before anyone can sign it.',
      state: 'on',
      at: null,
    },
    {
      id: 'signatures',
      title: 'Everything your wallet signs',
      detail:
        unknown > 0
          ? `Your wallet signed ${unknown === 1 ? 'something' : `${unknown} things`} we have no record of. If you do not know ${unknown === 1 ? 'it' : 'them'}, stop the account and write to Support now.`
          : !f.watch.hasWallet
            ? 'Starts when your business wallet opens.'
            : signatures === 'off'
              ? 'Not matched on this site yet.'
              : signatures === 'late'
                ? 'A check is overdue.'
                : 'Matched with what your owners approved here. Nothing unknown found.',
      state: unknown > 0 ? 'alert' : f.watch.hasWallet ? signatures : 'off',
      at: f.watch.signaturesAt,
    },
    {
      id: 'lists',
      title: 'Sanctions lists',
      detail:
        lists === 'off'
          ? 'Not read on this site yet. A payment that needs them waits.'
          : lists === 'late'
            ? 'A refresh is overdue.'
            : 'Read again from the source, and compared with everyone you pay.',
      state: lists,
      at: f.watch.sanctionsAt,
    },
    {
      id: 'arriving',
      title: 'Money arriving',
      detail: !f.watch.hasWallet
        ? 'Starts when your business wallet opens.'
        : deposits === 'off'
          ? 'Starts with the first payment into your wallet.'
          : 'Matched to a wallet you saved. Money from anywhere else is held until you explain it.',
      state: f.watch.hasWallet ? deposits : 'off',
      at: f.watch.depositsAt,
    },
    ...(f.watch.openAlerts === null
      ? []
      : [
          {
            id: 'staff',
            title: 'Staff payments',
            detail:
              alerts > 0
                ? `${alerts} ${alerts === 1 ? 'pattern needs' : 'patterns need'} an owner to look.`
                : 'Watched for payments split to stay under an approval line. Nothing found.',
            state: (alerts > 0 ? 'alert' : 'on') as WatchState,
            at: null,
          },
        ]),
    // Only while there is one: an owner who did not ask for it has to see it.
    ...(lost > 0
      ? [
          {
            id: 'lost_key',
            title: 'A lost key',
            detail: `${lost === 1 ? 'An owner says their key is' : `${lost} owners say their keys are`} lost. Open Lost or changed key under Settings, Security, and stop it if you do not know about it.`,
            state: 'alert' as WatchState,
            at: null,
          },
        ]
      : []),
    ...(resets > 0
      ? [
          {
            id: 'lost_codes',
            title: 'New sign-in codes were asked for',
            detail: `${resets === 1 ? 'One person in your business says' : `${resets} people in your business say`} they lost every device, and asked us for new codes. We told you who by email. If they did not ask, write to Support and we stop it.`,
            state: 'alert' as WatchState,
            at: null,
          },
        ]
      : []),
    {
      id: 'contracts',
      title: 'The contracts behind your wallet',
      detail:
        contracts === 'off'
          ? 'Not watched on this site yet.'
          : contracts === 'late'
            ? 'A check is overdue.'
            : 'If anyone announces a change to them, every owner is told before it can start.',
      state: contracts,
      at: f.watch.contractsAt,
    },
    {
      id: 'signin',
      title: 'Your sign-in',
      detail: 'Five wrong passwords stop it for 15 minutes.',
      state: 'on',
      at: null,
    },
  ];
}

const SECURITY = '/dashboard/settings/security';

function safetySteps(f: SecurityFacts): SafetyStep[] {
  const { passkey, signIn } = f.me;
  const waysIn = [signIn.password, signIn.google, signIn.microsoft].filter(Boolean).length;
  const steps: SafetyStep[] = [
    {
      id: 'passkey',
      title: 'Set up your passkey',
      why: 'Only your face, fingerprint or PIN can then approve a payment in your name.',
      action: 'Set up a passkey',
      href: `${SECURITY}#passkey`,
      done: passkey.set,
    },
    {
      id: 'passkey_backup',
      title: 'Save your passkey to your work account',
      why: 'If you lose this device, it comes back on the next one. Use your own Google, Apple or Microsoft work account, not a private or shared one.',
      action: passkey.set ? 'Save it now' : 'Set up a passkey first',
      href: `${SECURITY}#backup`,
      done: passkey.set && passkey.backup === 'synced',
    },
    {
      id: 'sign_in',
      title: 'Add a second way to sign in',
      why: 'If one account is closed or locked, you can still get in. A work account is better than a private one.',
      action: 'Add one',
      href: `${SECURITY}#sign-in`,
      done: waysIn >= 2,
    },
    ...(f.me.codes === null
      ? []
      : [
          {
            id: 'codes',
            title: 'Ask for a code on new devices',
            why: 'Somebody who knows your password still cannot get in. Your own laptop and phone are asked once.',
            action: 'Turn codes on',
            href: `${SECURITY}#devices`,
            done: f.me.codes,
          },
        ]),
  ];
  if (!f.owner) return steps;
  steps.push({
    id: 'second_person',
    title: 'Add a second person who can approve',
    why: 'If you cannot get in, they still can. Another owner can also give your new account its place back.',
    action: 'Invite someone',
    href: '/dashboard/settings#team',
    done: f.business.approvers >= 2,
  });
  if (f.business.backupKeys !== null) {
    steps.push({
      id: 'backup_key',
      title: 'Give a backup key to someone you trust',
      why: 'Your lawyer, CFO or custodian. It cannot pay anyone. It helps you back in if you lose your key.',
      action: 'Add a backup key',
      href: `${SECURITY}#backup-key`,
      done: f.business.backupKeys > 0,
    });
  }
  steps.push(
    {
      id: 'saved_wallet',
      title: 'Save the wallets you own',
      why: 'Money then comes in from, and goes out to, only the wallets you have proved are yours.',
      action: 'Save a wallet',
      href: '/dashboard/wallet#saved-wallets',
      done: f.business.savedWallets > 0,
    },
    {
      id: 'limits',
      title: 'Set your payment limits',
      why: 'Even with a stolen device, nobody can pay more than you allow.',
      action: 'Set limits',
      href: '/dashboard/settings#limits',
      done: f.business.limitsSet,
    },
  );
  return steps;
}

export function securityStatus(facts: SecurityFacts): SecurityStatus {
  const watching = watchLines(facts);
  const steps = safetySteps(facts);
  const done = steps.filter((s) => s.done).length;
  const left = steps.length - done;
  const alert = watching.some((w) => w.state === 'alert' || w.state === 'late');
  // A line that has nothing to look at yet (no wallet, no money in) is not a check that is missing.
  const missing = watching.filter((w) => w.state === 'off' && w.id !== 'arriving' && (w.id !== 'signatures' || facts.watch.hasWallet)).length;

  const headline = alert
    ? 'Something needs a look'
    : missing > 0
      ? 'Watching your account'
      : 'Watching your account, day and night';
  const detail =
    left === 0
      ? 'Everything we suggest is done.'
      : left === 1
        ? 'One more step makes your account safer.'
        : `${left} more steps make your account safer.`;

  return {
    level: alert ? 'alert' : left > 0 ? 'next' : 'good',
    headline,
    detail,
    watching,
    // What is left comes first, in the order above; what is done is kept below it.
    steps: [...steps.filter((s) => !s.done), ...steps.filter((s) => s.done)],
    done,
    total: steps.length,
    care: careLines(),
    quantum: {
      title: 'Ready for post-quantum keys',
      detail:
        'Your wallet is on Sui, which already accepts post-quantum signatures. When phones and laptops can make a post-quantum key, your wallet can add one. You keep the same account.',
    },
  };
}

/** "just now", "4 minutes ago", "3 hours ago", "2 days ago". */
export function lookedAt(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (minutes < 60) return say(minutes, 'minute');
  if (minutes < 48 * 60) return say(Math.floor(minutes / 60), 'hour');
  return say(Math.floor(minutes / (24 * 60)), 'day');
}

/** The one step Zeke and Account setup remind this person of: the first that is left. */
export function nextStep(status: Pick<SecurityStatus, 'steps'>): SafetyStep | null {
  return status.steps.find((s) => !s.done) ?? null;
}
