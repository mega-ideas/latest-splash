/**
 * While /queue reads the workspace's proposals: the page's own shape, still,
 * so nothing jumps when the list arrives. Inside the dashboard frame
 * (app/queue/layout.tsx), so the sidebar and top bar stay put.
 */
export default function QueueLoading() {
  return (
    <div className="jd-aq" role="status" aria-live="polite">
      <span className="sr-only">Loading the approval queue</span>
      <div aria-hidden="true" className="mx-auto flex max-w-7xl flex-col gap-6">
        <div className="flex flex-col gap-3">
          <div className="jd-aq-skel h-4 w-24" />
          <div className="jd-aq-skel h-10 w-72" />
          <div className="jd-aq-skel h-4 w-96 max-w-full" />
        </div>
        <div className="jd-aq-card is-quiet jd-aq-code bg-white/80">
          <div className="jd-aq-skel h-11 w-full" />
        </div>
        <div className="jd-aq-card bg-white/80">
          <div className="jd-aq-head">
            <div className="jd-aq-skel h-8 w-64" />
          </div>
          <div className="jd-aq-split">
            <div className="jd-aq-list">
              {[0, 1, 2].map((row) => (
                <div key={row} className="jd-aq-skel h-28 w-full" />
              ))}
            </div>
            <div className="jd-aq-detail">
              <div className="jd-aq-skel h-64 w-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
