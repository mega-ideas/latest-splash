import AdminPageHead from '@/components/admin/AdminPageHead';

/** The checks call DeepBook, Ethereum, Sui and Twilio; they take a few seconds. */
export default function GoLiveLoading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <AdminPageHead title="Is this server ready to move real money?">
        <span role="status">Running the checks: prices, the mainnet node, Twilio and screening take a few seconds.</span>
      </AdminPageHead>
      {[7, 5].map((rows, section) => (
        <div key={section} className="dash-surface p-5 md:p-6" aria-hidden="true">
          <div className="h-5 w-48 rounded bg-[var(--jd-line)]" />
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="mt-4 h-10 rounded-xl bg-[var(--jd-line)]" />
          ))}
        </div>
      ))}
    </div>
  );
}
