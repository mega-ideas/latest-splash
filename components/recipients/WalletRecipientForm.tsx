'use client';

import { useId, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Building2, ChevronDown, CircleAlert, Hash, Loader2, Mail, MapPin, ShieldCheck, Wallet, type LucideIcon } from 'lucide-react';

import { call, errorText, type SavedRecipient } from '@/components/transfer/api';
import { checkPayeeField, CROSS_CHAIN_PICKS, crossChainLabel } from '@/lib/transfer/addresses';
import { EXCHANGE_OPTIONS } from '@/lib/transfer/payee';

export type WalletKind = 'EXCHANGE' | 'SELF_CUSTODY' | 'CROSS_CHAIN';

type Form = {
  legalName: string;
  registrationNumber: string;
  country: string;
  addressLine1: string;
  addressCity: string;
  email: string;
  exchange: string;
  walletLabel: string;
  chain: string;
  address: string;
  tokenAccount: boolean;
};
const BLANK: Form = { legalName: '', registrationNumber: '', country: '', addressLine1: '', addressCity: '', email: '', exchange: EXCHANGE_OPTIONS[0].id, walletLabel: 'SLUSH', chain: 'ETHEREUM', address: '', tokenAccount: false };

/** One labelled field, its hint, and its error right under it. */
function Field({ id, label, hint, error, wide, children }: { id: string; label: string; hint?: string; error?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`jd-rc-field ${wide ? 'is-wide' : ''}`}>
      <div className="jd-rc-label">
        <label htmlFor={id}>{label}</label>
        {hint ? <span id={`${id}-hint`}>{hint}</span> : null}
      </div>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="jd-rc-error">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

const describedBy = (id: string, hint?: string, error?: string) => [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

function Text({ id, icon: Icon, mono, hint, error, ...rest }: { id: string; icon?: LucideIcon; mono?: boolean; hint?: string; error?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={`jd-rc-control ${Icon ? 'has-icon' : ''}`}>
      {Icon ? <Icon aria-hidden="true" /> : null}
      <input id={id} {...rest} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} className={`jd-rc-input ${mono ? 'is-mono' : ''}`} />
    </span>
  );
}

function Pick({ id, children, ...rest }: { id: string; children: ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="jd-rc-control">
      <select id={id} {...rest} className="jd-rc-input">
        {children}
      </select>
      <ChevronDown className="is-chevron" aria-hidden="true" />
    </span>
  );
}

/**
 * Who receives it, and where: the form that saves an exchange account, a wallet
 * the supplier holds, or an address on another chain. It is used by Transfer
 * (step 2) and by Recipients, so the two cannot disagree about what is asked
 * or checked. The address is checked and normalised here and again, with the
 * screening, on the server; nothing is saved until both pass.
 *
 * `framed` keeps Transfer's own card and heading; Recipients draws its own.
 */
export default function WalletRecipientForm({ kind, onSaved, onCancel, framed = true, cancelLabel = 'Cancel' }: { kind: WalletKind; onSaved: (record: SavedRecipient) => void; onCancel: () => void; framed?: boolean; cancelLabel?: string }) {
  const [form, setForm] = useState<Form>(BLANK);
  const [errors, setErrors] = useState<Partial<Record<keyof Form | 'form', string>>>({});
  const [busy, setBusy] = useState(false);
  const base = useId().replace(/:/g, '');
  const ids = (name: string) => `w-${name}-${base}`;
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    const next: typeof errors = {};
    if (form.legalName.trim().length < 2) next.legalName = "Enter the supplier's registered business name.";
    if (!form.registrationNumber.trim()) next.registrationNumber = "Enter the supplier's company registration number.";
    if (!/^[A-Za-z]{2}$/.test(form.country.trim())) next.country = 'Enter the country as two letters, for example PH.';
    if (!form.addressLine1.trim()) next.addressLine1 = "Enter the supplier's registered address.";
    if (!form.addressCity.trim()) next.addressCity = 'Enter the town or city.';
    const field = checkPayeeField(kind === 'CROSS_CHAIN' ? 'cross_chain' : kind === 'EXCHANGE' ? 'exchange' : 'sui_wallet', form.address, { chain: form.chain });
    if (!field.ok) next.address = field.message;
    if (kind === 'CROSS_CHAIN' && form.chain === 'SOLANA' && !form.tokenAccount) next.address = "For Solana, give the supplier's USDC token account (not their wallet address) and confirm that is what it is.";
    setErrors(next);
    if (Object.keys(next).length > 0 || !field.ok) return;
    setBusy(true);
    const answer = await call<SavedRecipient & { error?: string }>('/api/recipients', {
      body: {
        deliveryKind: kind,
        legalName: form.legalName.trim(),
        name: form.legalName.trim(),
        registrationNumber: form.registrationNumber.trim(),
        country: form.country.trim().toUpperCase(),
        addressLine1: form.addressLine1.trim(),
        addressCity: form.addressCity.trim(),
        email: form.email.trim() || undefined,
        asset: 'USDC',
        ...(kind === 'EXCHANGE' ? { exchange: form.exchange, network: 'SUI', depositAddress: field.address } : {}),
        ...(kind === 'SELF_CUSTODY' ? { walletLabel: form.walletLabel, address: field.address } : {}),
        ...(kind === 'CROSS_CHAIN' ? { chain: form.chain, address: field.address, addressIsUsdcTokenAccount: form.chain === 'SOLANA' ? true : undefined } : {}),
      },
    });
    setBusy(false);
    if (!answer.ok || !answer.body) {
      setErrors({ form: errorText(answer, 'The recipient could not be saved. Nothing was sent.') });
      return;
    }
    setErrors({});
    setForm(BLANK);
    onSaved({ ...answer.body, delivery: answer.body.delivery ?? { deliveryKind: kind, ownershipStatus: kind === 'SELF_CUSTODY' ? 'unproven' : null } });
  }

  const addressLabel = kind === 'CROSS_CHAIN' ? (form.chain === 'SOLANA' ? 'USDC token account' : 'Address on that chain') : kind === 'EXCHANGE' ? 'Deposit address on Sui' : 'Wallet address on Sui';

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className={`flex flex-col gap-4 ${framed ? 'jd-rc-form-frame' : ''}`}
    >
      {framed ? <h3 className="text-base font-extrabold text-[var(--jd-ink)]">Who receives it</h3> : null}
      <div className="jd-rc-fields">
        <Field id={ids('name')} label="Registered business name" error={errors.legalName}>
          <Text id={ids('name')} icon={Building2} error={errors.legalName} value={form.legalName} onChange={(e) => set('legalName', e.target.value)} autoComplete="off" />
        </Field>
        <Field id={ids('country')} label="Country" hint="Two letters, for example PH" error={errors.country}>
          <Text id={ids('country')} icon={MapPin} hint="Two letters, for example PH" error={errors.country} maxLength={2} value={form.country} onChange={(e) => set('country', e.target.value.toUpperCase())} autoComplete="off" />
        </Field>
        <Field id={ids('reg')} label="Company registration number" error={errors.registrationNumber}>
          <Text id={ids('reg')} icon={Hash} error={errors.registrationNumber} value={form.registrationNumber} onChange={(e) => set('registrationNumber', e.target.value)} autoComplete="off" />
        </Field>
        {kind === 'EXCHANGE' ? (
          <Field id={ids('ex')} label="Exchange">
            <Pick id={ids('ex')} value={form.exchange} onChange={(e) => set('exchange', e.target.value)}>
              {EXCHANGE_OPTIONS.map((x) => (
                <option key={x.id} value={x.id}>{x.label}</option>
              ))}
            </Pick>
          </Field>
        ) : null}
        {kind === 'SELF_CUSTODY' ? (
          <Field id={ids('app')} label="Their wallet app" hint="A label only">
            <Pick id={ids('app')} aria-describedby={`${ids('app')}-hint`} value={form.walletLabel} onChange={(e) => set('walletLabel', e.target.value)}>
              <option value="SLUSH">Slush</option>
              <option value="METAMASK_SUI_SNAP">MetaMask (Sui Snap)</option>
              <option value="BACKPACK">Backpack</option>
              <option value="OTHER">Another wallet</option>
            </Pick>
          </Field>
        ) : null}
        {kind === 'CROSS_CHAIN' ? (
          <Field id={ids('chain')} label="Network">
            <Pick id={ids('chain')} value={form.chain} onChange={(e) => set('chain', e.target.value)}>
              {CROSS_CHAIN_PICKS.map((c) => (
                <option key={c} value={c}>USDC on {crossChainLabel(c)}</option>
              ))}
            </Pick>
          </Field>
        ) : null}
        <Field id={ids('address')} label={addressLabel} error={errors.address} wide>
          <Text id={ids('address')} icon={Wallet} mono error={errors.address} value={form.address} onChange={(e) => set('address', e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        {kind === 'CROSS_CHAIN' && form.chain === 'SOLANA' ? (
          <label className="jd-rc-check is-wide">
            <input type="checkbox" checked={form.tokenAccount} onChange={(e) => set('tokenAccount', e.target.checked)} />
            <span>This is the supplier&rsquo;s USDC token account, not their wallet address.</span>
          </label>
        ) : null}
        <Field id={ids('addr')} label="Registered address" error={errors.addressLine1}>
          <Text id={ids('addr')} icon={MapPin} error={errors.addressLine1} value={form.addressLine1} onChange={(e) => set('addressLine1', e.target.value)} autoComplete="off" />
        </Field>
        <Field id={ids('city')} label="Town or city" error={errors.addressCity}>
          <Text id={ids('city')} icon={MapPin} error={errors.addressCity} value={form.addressCity} onChange={(e) => set('addressCity', e.target.value)} autoComplete="off" />
        </Field>
        {kind === 'SELF_CUSTODY' ? (
          <Field id={ids('mail')} label="Their email" hint="For the proof link">
            <Text id={ids('mail')} icon={Mail} hint="For the proof link" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" />
          </Field>
        ) : null}
      </div>

      <div className="jd-rc-aside">
        <span className="jd-rc-aside-icon"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></span>
        <span>
          <b>Checked before it is saved</b>
          The address is screened before it is saved. A payment on Sui is final once it is sent, so check it against what the supplier gave you.
        </span>
      </div>

      {errors.form ? (
        <p role="alert" className="jd-rc-error-box">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {errors.form}
        </p>
      ) : null}

      <div className="jd-rc-foot">
        <button type="button" onClick={onCancel} disabled={busy} className="dash-btn dash-btn-ghost jd-rc-btn">
          {cancelLabel === 'Back' ? <ArrowLeft className="h-4 w-4" aria-hidden="true" /> : null}
          {cancelLabel}
        </button>
        <button type="submit" disabled={busy} className="dash-btn dash-btn-gold jd-rc-btn">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
          {busy ? 'Checking the address…' : 'Check and save'}
        </button>
      </div>
    </form>
  );
}
