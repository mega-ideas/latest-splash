/**
 * What this server can see for itself on the Go-live list (lib/admin/go-live-items.ts), without printing any setting.
 *
 * `done`: the server sees it. `todo`: the server sees that it is missing. `ask`: only a person knows, so the page never says it is done.
 * Pure: the page gives it the environment and the report it already has. A test network server has almost nothing done, on purpose.
 */
import { GO_LIVE_LATER, GO_LIVE_MUST, type GoLiveGroup, type GoLiveItem } from '../admin/go-live-items.ts';
import type { HealthReport } from './health-checks.ts';

export type GoLiveState = 'done' | 'todo' | 'ask';
export type GoLiveRow = GoLiveItem & { state: GoLiveState };
export type GoLiveList = {
  must: Array<Omit<GoLiveGroup, 'items'> & { items: GoLiveRow[] }>;
  later: Omit<GoLiveGroup, 'items'> & { items: GoLiveRow[] };
  /** Where this server runs, for the person reading: "localhost:3000, test network". */
  server: string;
  realNetwork: boolean;
};

type Input = { env: NodeJS.ProcessEnv; checks: HealthReport['checks']; staffReady: boolean };

const CONTRACT_IDS = [
  'SPLASH_PACKAGE_ID', 'SPLASH_CORE_PACKAGE_ID', 'SPLASH_CORE_ORIGINAL_PACKAGE_ID', 'SPLASH_COMPLIANCE_CONFIG_ID', 'SPLASH_FEE_CONFIG_ID',
  'SPLASH_ADDRESS_REGISTRY_ID', 'SPLASH_ANCHOR_CAP_ID', 'SPLASH_CAP_REGISTRY_ID', 'SPLASH_SPEND_PACKAGE_ID', 'SPLASH_SPEND_POLICY_REGISTRY_ID',
] as const;

export function goLiveStates({ env, checks, staffReady }: Input): Record<string, GoLiveState> {
  const has = (...names: string[]) => names.every((name) => Boolean(env[name]?.trim()));
  const on = (name: string) => ['true', 'on', '1'].includes((env[name] ?? '').trim().toLowerCase());
  const is = (name: string, value: string) => (env[name] ?? '').trim().toLowerCase() === value;
  const ok = (key: keyof HealthReport['checks']) => checks[key].status === 'ok';
  const see = (seen: boolean): GoLiveState => (seen ? 'done' : 'todo');

  const mainnet = is('SUI_NETWORK', 'mainnet');
  const live = /^https:\/\/(?!localhost)/i.test((env.NEXT_PUBLIC_APP_URL ?? '').trim());
  const paidScreening = ok('screening');

  return {
    multisigs: see(mainnet && has('SPLASH_GOVERNANCE_ADDRESS')),
    publish: see(mainnet && ok('package') && has(...CONTRACT_IDS)),
    // An "ok" without a wallet means fees are still off (checkFeeAddress).
    fee: see(mainnet && ok('feeAddress') && !/no fee recipient/.test(checks.feeAddress.detail)),
    sanctions: see(on('OFAC_SANCTIONS_LIST_ENABLED') || paidScreening),
    seal: see(mainnet && ok('seal') && has('WALRUS_PUBLISHER_URL', 'WALRUS_AGGREGATOR_URL')),
    devices: see(on('WALLET_MAINNET_ENABLED') && has('WALLET_HARDWARE_CHECK_REF')),
    papers: see(has('KYB_DOCUMENT_KEY')),
    operator: see(has('OPERATOR_KMS_KEY_ID', 'AWS_REGION', 'OPERATOR_SUI_ADDRESS')),
    address: see(live && ok('passkeyDomain')),
    database: see(live && ok('db')),
    // The switch is a setting. Whether there is SUI in the wallet, a person looks.
    gas: is('WALLET_GAS_SPONSOR', 'operator') ? 'ask' : 'todo',
    timers: has('CRON_SECRET') && live ? 'ask' : 'todo',
    alerts: see(has('OPERATOR_ALERT_WEBHOOK_URL')),
    email: see(is('EMAIL_TRANSPORT', 'resend') && has('EMAIL_API_KEY', 'EMAIL_FROM')),
    google: see(live && ok('signIn')),
    staff: see(staffReady),
    zeke: see(has('ANTHROPIC_API_KEY')),
    open: see(on('CUSTOMER_SELF_SIGNUP_ENABLED')),
    whatsapp: see(ok('twilio')),
    chainalysis: see(paidScreening),
    near: see(on('FUNDING_NEAR_INTENTS_ENABLED') && has('NEAR_INTENTS_API_KEY')),
    microsoft: see(has('ZKLOGIN_MICROSOFT_CLIENT_ID')),
    enoki: see(ok('enoki')),
  };
}

export function goLiveList(input: Input, host: string | null): GoLiveList {
  const states = goLiveStates(input);
  const rows = (group: GoLiveGroup) => ({ ...group, items: group.items.map((item): GoLiveRow => ({ ...item, state: states[item.id] ?? 'ask' })) });
  const realNetwork = (input.env.SUI_NETWORK ?? '').trim().toLowerCase() === 'mainnet';
  return { must: GO_LIVE_MUST.map(rows), later: rows(GO_LIVE_LATER), server: `${host ?? 'this server'}, ${realNetwork ? 'real network' : 'test network'}`, realNetwork };
}

const BOX: Record<GoLiveState, string> = { done: '[x]', todo: '[ ]', ask: '[?]' };

/** The whole list as plain text, to paste in a chat. */
export function goLiveText(list: GoLiveList, checkedAt: string): string {
  const row = (r: GoLiveRow) => `${BOX[r.state]} ${r.title} (${r.who})\n    Without it: ${r.without}\n    To do: ${r.todo}`;
  return [
    `Splashz go-live list, ${checkedAt.slice(0, 10)}, ${list.server}`,
    '[x] done   [ ] not yet   [?] ask the person',
    ...[...list.must, list.later].map((group) => `\n${group.title}\n${group.items.map(row).join('\n')}`),
  ].join('\n');
}
