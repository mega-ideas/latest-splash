import type { ReactNode } from 'react';

import { LastChange } from '@/components/admin/StaffHere';
import { GuideButton } from '@/components/guide/Guide';

/** The title of a staff page, straight on the canvas like the customer dashboard's, with its figures or buttons beside it. */
export default function AdminPageHead({ title, children, aside }: { title: string; children?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="dash-title">{title}</h1>
          <GuideButton where="page" />
        </div>
        {children ? <p className="dash-page-desc mt-2 max-w-3xl leading-6">{children}</p> : null}
        <LastChange />
      </div>
      {aside}
    </header>
  );
}

/** Counts beside a title: what is waiting, in one strip. */
export function AdminFigures({ items }: { items: { label: string; value: number | string }[] }) {
  return (
    <dl className="ja-figures">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd className="dash-num">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
