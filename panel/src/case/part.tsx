import type { ReactNode } from 'react';
import { Counter } from '../ui/label.tsx';

/** One section of the case: a box with its name, how many it holds, and a word on it. */
export function Part({ id, title, count, side, children, flush }: { id: string; title: string; count?: number; side?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section id={id} data-part aria-labelledby={`${id}-title`} className="box scroll-mt-16">
      <div className="box-header">
        <h2 id={`${id}-title`} className="font-semibold">{title}</h2>
        {count !== undefined && <Counter>{count}</Counter>}
        {side && <p className="text-label text-soft sm:ml-auto">{side}</p>}
      </div>
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  );
}

export function Group({ id, title, note, children }: { id?: string; title: string; note?: string; children: ReactNode }) {
  return (
    <div id={id} className="scroll-mt-16 p-4">
      <h3 className="font-semibold">{title}</h3>
      {note && <p className="text-label text-soft">{note}</p>}
      <div className="mt-2">{children}</div>
    </div>
  );
}
