'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, FileUp, Loader2, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import LocalTime from '@/components/LocalTime';
import SumsubCheck from '@/components/SumsubCheck';
import {
  checkForm,
  COUNTRY_CODES,
  RUN_FROM_CODES,
  WAR_CODES,
  companyRefusal,
  countryRefusal,
  documentLabel,
  emptyForm,
  MAX_DOCUMENT_BYTES,
  MAX_PEOPLE,
  personField,
  VOLUME_BANDS,
  type CheckPerson,
  type CompanyForm,
  type DocumentKind,
  type FieldErrors,
} from '@/lib/compliance/company-check';
import '@/styles/jade-kyb.css';

type DocumentWire = { id: string; kind: DocumentKind; personId: string | null; fileName: string; sizeBytes: number };
type View = {
  id: string | null;
  status: 'none' | 'draft' | 'submitted' | 'more_needed' | 'approved' | 'rejected';
  lifecycle: string;
  editable: boolean;
  note: string | null;
  submittedAt: string | null;
  form: CompanyForm;
  documents: DocumentWire[];
  sumsub: boolean;
};
type Failure = { error?: string; fields?: FieldErrors };

const OPEN_STATES = ['KYB_ADMIN_APPROVED', 'ACTIVE'];

function standing(view: View): { pill: 'unverified' | 'pending' | 'verified' | 'failed'; word: string; headline: string; explain: string } {
  if (view.lifecycle === 'SUSPENDED') return { pill: 'failed', word: 'Paused', headline: 'This business is paused', explain: 'Splashz has paused this business, so money cannot move. Contact support.' };
  if (view.lifecycle === 'ACTIVE') return { pill: 'verified', word: 'Approved', headline: 'Approved. Payments are open', explain: 'Your company is checked. You can add money and send it.' };
  if (view.lifecycle === 'KYB_ADMIN_APPROVED') return { pill: 'verified', word: 'Approved', headline: 'Your company is approved', explain: 'Open your business account to finish. Money can move after that.' };
  if (view.status === 'rejected' || view.lifecycle === 'REJECTED') return { pill: 'failed', word: 'Not approved', headline: 'Not approved', explain: 'Read the reason below. You can correct your details and send them again.' };
  if (view.status === 'more_needed') return { pill: 'pending', word: 'More needed', headline: 'Splashz needs more from you', explain: 'Read the note below, add what is asked and send it again.' };
  if (view.status === 'submitted' || view.lifecycle === 'KYB_SUBMITTED' || view.lifecycle === 'KYB_PROVIDER_APPROVED') {
    return { pill: 'pending', word: 'In review', headline: 'In review', explain: 'Splashz staff are checking your company. Payments stay closed until they approve it. We email you when they decide.' };
  }
  return { pill: 'unverified', word: 'Not sent yet', headline: 'Tell us about your company', explain: 'Fill in the form and add the documents. No money can move until Splashz approves your company.' };
}

function countryOptions(): { code: string; name: string }[] {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

export default function KybSettings() {
  const [view, setView] = useState<View | null>(null);
  const [form, setForm] = useState<CompanyForm>(emptyForm);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'send' | 'file' | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const countries = useMemo(() => countryOptions(), []);

  const load = useCallback(async (keepTyped: boolean) => {
    const response = await fetch('/api/company-check', { cache: 'no-store' });
    const body = (await response.json().catch(() => ({}))) as View & Failure;
    if (!response.ok) {
      setLoadError(body.error ?? 'Your company check could not be loaded. Reload the page.');
      return;
    }
    setLoadError(null);
    setView(body);
    if (!keepTyped) setForm(body.form);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(false), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const set = <K extends keyof CompanyForm>(key: K, value: CompanyForm[K]) => {
    setForm((current) => ({ ...current, [key]: value, ...(key === 'country' ? { runFrom: '' } : {}) }));
    setErrors((current) => {
      const next = { ...current };
      delete next[key];
      if (key === 'country' || key === 'runFrom') {
        delete next.runFrom;
        const refused = companyRefusal(key === 'country' ? String(value) : form.country, key === 'runFrom' ? String(value) : '');
        if (refused) next[refused.field] = refused.message;
      }
      return next;
    });
  };

  const setPerson = (id: string, field: keyof CheckPerson, value: string) => {
    setForm((current) => ({ ...current, people: current.people.map((p) => (p.id === id ? { ...p, [field]: value } : p)) }));
    setErrors((current) => {
      const next = { ...current };
      delete next[personField(id, field)];
      const refused = field === 'nationality' ? countryRefusal(value) : null;
      if (refused) next[personField(id, field)] = refused;
      return next;
    });
  };

  const addPerson = () =>
    set('people', [
      ...form.people,
      { id: `p_${crypto.randomUUID().slice(0, 12)}`, role: 'director', fullName: '', dateOfBirth: '', nationality: '', idNumber: '', sharePercent: '' },
    ]);

  const showErrors = (next: FieldErrors) => {
    setErrors(next);
    // After the messages are drawn, go to the first field that has one.
    requestAnimationFrame(() => {
      const target = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]');
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
    });
  };

  async function write(method: 'PUT' | 'POST'): Promise<boolean> {
    const response = await fetch('/api/company-check', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ form }) });
    if (response.ok) return true;
    const body = (await response.json().catch(() => ({}))) as Failure;
    if (body.fields) showErrors(body.fields);
    toast.error(body.error ?? 'That did not work. Try again.');
    return false;
  }

  async function run(kind: 'save' | 'send' | 'file', work: () => Promise<void>) {
    setBusy(kind);
    try {
      await work();
    } catch {
      toast.error('Splashz could not be reached. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  }

  const saveDraft = () =>
    run('save', async () => {
      if (!(await write('PUT'))) return;
      await load(true);
      toast.success('Draft saved');
    });

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    const found = checkForm(form, view?.documents ?? []);
    if (Object.keys(found).length) {
      showErrors(found);
      toast.error('Some details are missing. Check the marked fields.');
      return;
    }
    void run('send', async () => {
      if (!(await write('POST'))) return;
      setErrors({});
      await load(false);
      toast.success('Sent. Splashz will email you when it has been checked.');
    });
  };

  const upload = (file: File, kind: DocumentKind, personId: string | null) =>
    run('file', async () => {
      if (file.size > MAX_DOCUMENT_BYTES) {
        toast.error('Each file can be 5 MB at most.');
        return;
      }
      // The draft goes first: a person's ID is filed against a person the server has.
      if (!(await write('PUT'))) return;
      const data = new FormData();
      data.append('file', file);
      data.append('kind', kind);
      if (personId) data.append('personId', personId);
      const response = await fetch('/api/company-check/documents', { method: 'POST', body: data });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as Failure;
        toast.error(body.error ?? 'The file could not be added. Try again.');
        return;
      }
      setErrors((current) => {
        const next = { ...current };
        delete next[personId ? personField(personId, 'document') : `documents.${kind}`];
        return next;
      });
      await load(true);
      toast.success('File added');
    });

  const removeDocument = (id: string) =>
    run('file', async () => {
      const response = await fetch(`/api/company-check/documents/${id}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as Failure;
        toast.error(body.error ?? 'The file could not be removed.');
        return;
      }
      await load(true);
    });

  const header = (
    <header className="kyb-head">
      <Link href="/dashboard/setup" className="kyb-back focus-ring">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Account setup
      </Link>
      <h1 className="dash-title">Company check</h1>
      <p className="kyb-desc">Splashz checks every company before money can move. Not available to US persons.</p>
    </header>
  );

  if (!view) {
    return (
      <div className="kyb">
        {header}
        <p className="kyb-card kyb-text" role="status">{loadError ?? 'Loading your company check…'}</p>
      </div>
    );
  }

  const now = standing(view);
  const approved = OPEN_STATES.includes(view.lifecycle);
  const editable = view.editable;
  const sent = view.status === 'submitted' || view.status === 'approved';
  const steps = [
    { label: 'Details and documents sent', done: sent || approved, current: !sent && !approved },
    { label: 'Checked by Splashz', done: approved, current: sent && !approved },
    { label: 'Ready to pay', done: view.lifecycle === 'ACTIVE', current: view.lifecycle === 'KYB_ADMIN_APPROVED' },
  ];

  const documents = (kind: DocumentKind, personId: string | null, errorKey: string, label: string) => (
    <DocumentField
      label={label}
      files={view.documents.filter((d) => d.kind === kind && (personId === null || d.personId === personId))}
      error={errors[errorKey]}
      locked={!editable}
      disabled={!editable || busy !== null}
      onAdd={(file) => void upload(file, kind, personId)}
      onRemove={(id) => void removeDocument(id)}
    />
  );

  const countrySelect = (props: { value: string; onChange: (value: string) => void }) =>
    function countryControl(aria: AriaProps) {
      return (
        <select {...aria} className="kyb-input" value={props.value} disabled={!editable} onChange={(event) => props.onChange(event.target.value)}>
          <option value="">Choose a country</option>
          {countries.map((country) => (
            <option key={country.code} value={country.code}>{country.name}</option>
          ))}
        </select>
      );
    };

  const textInput = (key: 'legalName' | 'registrationNumber' | 'addressLine' | 'city' | 'postcode' | 'businessActivity' | 'website' | 'sourceOfFunds', autoComplete = 'off') =>
    function textControl(aria: AriaProps) {
      return (
        <input {...aria} className="kyb-input" value={form[key]} disabled={!editable} autoComplete={autoComplete} onChange={(event) => set(key, event.target.value)} />
      );
    };

  return (
    <div className="kyb">
      {header}

      <div className="kyb-grid">
        <section aria-labelledby="kyb-status-title" className="kyb-card">
          <div className="kyb-card-head">
            <h2 id="kyb-status-title">Where your check stands</h2>
            <span className={`kyb-pill is-${now.pill}`}>{now.word}</span>
          </div>
          <p className="kyb-lead" role="status">{now.headline}</p>
          <p className="kyb-text">{now.explain}</p>
          {view.note && <p className="kyb-note-text">{view.note}</p>}
          <ol className="kyb-steps" aria-label="Steps of the company check">
            {steps.map((step) => (
              <li key={step.label} className={step.done ? 'is-done' : step.current ? 'is-current' : undefined}>
                <span className="kyb-step-mark" aria-hidden="true">{step.done ? <Check className="h-3.5 w-3.5" /> : null}</span>
                <span>{step.label}</span>
                <span className="sr-only">{step.done ? ', done' : step.current ? ', in progress' : ', not yet'}</span>
              </li>
            ))}
          </ol>
          {view.submittedAt && <p className="kyb-text">Sent on <LocalTime value={view.submittedAt} /></p>}
          {view.lifecycle === 'KYB_ADMIN_APPROVED' && (
            <Link href="/dashboard/wallet" className="kyb-btn focus-ring">Open your business account</Link>
          )}
          {view.sumsub && view.id && view.status === 'submitted' && <SumsubCheck caseId={view.id} />}
          <div className="kyb-safe">
            <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Your documents, ID numbers and dates of birth are stored encrypted. We never ask for documents by email or WhatsApp.</span>
          </div>
        </section>

        {(editable || view.status !== 'none') && (
          <form ref={formRef} onSubmit={send} noValidate aria-label="Company check" className="kyb-card kyb-form">
            <div>
              <h2>Company</h2>
              <p className="kyb-text">{editable ? 'As written on your company registration.' : 'What you sent. It cannot be changed now.'}</p>
            </div>
            <Field label="Company legal name" error={errors.legalName}>{textInput('legalName', 'organization')}</Field>
            <Field label="Registration number" error={errors.registrationNumber}>{textInput('registrationNumber')}</Field>
            <Field label="Country of registration" error={errors.country}>{countrySelect({ value: form.country, onChange: (value) => set('country', value) })}</Field>
            {WAR_CODES.includes(form.country) ? (
              <Field label="Where the company is run from" error={errors.runFrom}>
                {(aria) => (
                  <select {...aria} className="kyb-input" value={form.runFrom} disabled={!editable} onChange={(event) => set('runFrom', event.target.value)}>
                    <option value="">Inside this country</option>
                    {countries.filter((country) => RUN_FROM_CODES.includes(country.code)).map((country) => (
                      <option key={country.code} value={country.code}>Fully from the {country.name}</option>
                    ))}
                  </select>
                )}
              </Field>
            ) : null}
            <Field label="Registered address" error={errors.addressLine}>{textInput('addressLine', 'street-address')}</Field>
            <div className="kyb-row">
              <Field label="Town or city" error={errors.city}>{textInput('city', 'address-level2')}</Field>
              <Field label="Postcode" error={errors.postcode}>{textInput('postcode', 'postal-code')}</Field>
            </div>
            <Field label="What the business does" error={errors.businessActivity}>{textInput('businessActivity')}</Field>
            <Field label="Website (optional)" error={errors.website}>{textInput('website', 'url')}</Field>
            <Field label="Expected monthly volume" error={errors.volumeBand}>
              {(aria) => (
                <select {...aria} className="kyb-input" value={form.volumeBand} disabled={!editable} onChange={(event) => set('volumeBand', event.target.value)}>
                  <option value="">Choose a range</option>
                  {VOLUME_BANDS.map((band) => (
                    <option key={band.value} value={band.value}>{band.label}</option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Where the money comes from" hint="For example: sales to customers, or money put in by the owners." error={errors.sourceOfFunds}>{textInput('sourceOfFunds')}</Field>

            <div className="kyb-section">
              <h2>Directors and owners</h2>
              <p className="kyb-text">Add each director, and each person who owns 25 percent or more.</p>
              {errors.people && <p className="kyb-error" role="alert" data-invalid="true" tabIndex={-1}>{errors.people}</p>}
            </div>
            {form.people.map((person, index) => (
              <fieldset key={person.id} className="kyb-box kyb-person">
                <legend>{person.fullName || `Person ${index + 1}`}</legend>
                <Field label="Role" error={undefined}>
                  {(aria) => (
                    <select {...aria} className="kyb-input" value={person.role} disabled={!editable} onChange={(event) => setPerson(person.id, 'role', event.target.value)}>
                      <option value="director">Director</option>
                      <option value="owner">Owner of 25 percent or more</option>
                      <option value="both">Director and owner</option>
                    </select>
                  )}
                </Field>
                <Field label="Full name" error={errors[personField(person.id, 'fullName')]}>
                  {(aria) => <input {...aria} className="kyb-input" value={person.fullName} disabled={!editable} autoComplete="off" onChange={(event) => setPerson(person.id, 'fullName', event.target.value)} />}
                </Field>
                <div className="kyb-row">
                  <Field label="Date of birth" error={errors[personField(person.id, 'dateOfBirth')]}>
                    {(aria) => <input {...aria} type="date" className="kyb-input" value={person.dateOfBirth} disabled={!editable} onChange={(event) => setPerson(person.id, 'dateOfBirth', event.target.value)} />}
                  </Field>
                  <Field label="Share owned, percent" error={errors[personField(person.id, 'sharePercent')]}>
                    {(aria) => <input {...aria} className="kyb-input" inputMode="decimal" value={person.sharePercent} disabled={!editable} autoComplete="off" onChange={(event) => setPerson(person.id, 'sharePercent', event.target.value)} />}
                  </Field>
                </div>
                <Field label="Nationality" error={errors[personField(person.id, 'nationality')]}>{countrySelect({ value: person.nationality, onChange: (value) => setPerson(person.id, 'nationality', value) })}</Field>
                <Field label="ID card or passport number" error={errors[personField(person.id, 'idNumber')]}>
                  {(aria) => <input {...aria} className="kyb-input" value={person.idNumber} disabled={!editable} autoComplete="off" onChange={(event) => setPerson(person.id, 'idNumber', event.target.value)} />}
                </Field>
                {documents('id', person.id, personField(person.id, 'document'), documentLabel('id', form.country))}
                {editable && (
                  <button type="button" className="kyb-btn focus-ring" onClick={() => set('people', form.people.filter((p) => p.id !== person.id))}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Remove this person
                  </button>
                )}
              </fieldset>
            ))}
            {editable && form.people.length < MAX_PEOPLE && (
              <button type="button" className="kyb-btn focus-ring" onClick={addPerson}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add a director or owner
              </button>
            )}

            <div className="kyb-section">
              <h2>Company documents</h2>
              <p className="kyb-text">PDF, JPG or PNG, 5 MB at most for each file.</p>
            </div>
            {documents('registration', null, 'documents.registration', documentLabel('registration', form.country))}
            {documents('address', null, 'documents.address', documentLabel('address', form.country))}
            {documents('ownership', null, 'documents.ownership', documentLabel('ownership', form.country))}

            <fieldset className="kyb-section kyb-declare">
              <legend>Your declarations</legend>
              {(
                [
                  ['truthful', 'The information here is true and complete.'],
                  ['notUsPerson', 'Neither the company nor anyone named here is a US person or is acting for one.'],
                  ['consent', 'I agree that Splashz checks this company and the people named here.'],
                ] as const
              ).map(([key, words]) => (
                <div key={key}>
                  <label className="kyb-check">
                    <input
                      type="checkbox"
                      checked={form.declarations[key]}
                      disabled={!editable}
                      aria-invalid={errors[`declarations.${key}`] ? true : undefined}
                      onChange={(event) => {
                        setForm((current) => ({ ...current, declarations: { ...current.declarations, [key]: event.target.checked } }));
                        setErrors((current) => {
                          const next = { ...current };
                          delete next[`declarations.${key}`];
                          return next;
                        });
                      }}
                    />
                    <span>{words}</span>
                  </label>
                  {errors[`declarations.${key}`] && <p className="kyb-error" role="alert">{errors[`declarations.${key}`]}</p>}
                </div>
              ))}
            </fieldset>

            {editable && (
              <div className="kyb-actions">
                <button type="submit" disabled={busy !== null} className="dash-btn dash-btn-gold kyb-submit focus-ring">
                  {busy === 'send' ? <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Sending…</span> : 'Send for checking'}
                </button>
                <button type="button" disabled={busy !== null} className="kyb-btn focus-ring" onClick={() => void saveDraft()}>
                  {busy === 'save' ? 'Saving…' : 'Save draft'}
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

type AriaProps = { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string };

/** A label, the control it names and, under it, what is wrong with it. */
function Field({ label, hint, error, children }: { label: string; hint?: string; error: string | undefined; children: (aria: AriaProps) => React.ReactNode }) {
  const id = useId();
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="kyb-field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': described })}
      {hint && <p id={`${id}-hint`} className="kyb-text">{hint}</p>}
      {error && <p id={`${id}-error`} className="kyb-error" role="alert">{error}</p>}
    </div>
  );
}

function DocumentField({ label, files, error, locked, disabled, onAdd, onRemove }: {
  label: string;
  /** Sent already: the files are listed, and nothing can be added or removed. */
  locked: boolean;
  files: DocumentWire[];
  error: string | undefined;
  disabled: boolean;
  onAdd: (file: File) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="kyb-field">
      <p className="kyb-doc-label">{label}</p>
      {files.length > 0 && (
        <ul className="kyb-files">
          {files.map((file) => (
            <li key={file.id}>
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{file.fileName}</span>
              {!locked && (
                <button type="button" disabled={disabled} className="kyb-btn focus-ring" aria-label={`Remove ${file.fileName}`} onClick={() => onRemove(file.id)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {locked && files.length === 0 && <p className="kyb-text">No file sent.</p>}
      {!locked && <label className="kyb-upload" data-invalid={error ? 'true' : undefined}>
        <span className="kyb-upload-cta">
          <FileUp className="h-4 w-4" aria-hidden="true" />
          {files.length ? 'Add another file' : 'Choose a file'}
        </span>
        {/* Visually hidden, not display:none, so it can be reached with Tab. */}
        <input
          type="file"
          className="sr-only"
          accept=".pdf,.png,.jpg,.jpeg"
          disabled={disabled}
          aria-label={`${files.length ? 'Add another file' : 'Choose a file'}: ${label}`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onAdd(file);
          }}
        />
      </label>}
      {error && <p className="kyb-error" role="alert">{error}</p>}
    </div>
  );
}
