// What a screen shows when it has nothing to show yet, or nothing at all.

import type { Icon } from '@primer/octicons-react';
import type { ReactNode } from 'react';

/** Bars where lines of text will be. The widths are in rem. */
export function Skeleton({ lines = [14, 22, 18] }: { lines?: number[] }) {
  const WIDTH: Record<number, string> = { 8: 'w-32', 10: 'w-40', 14: 'w-56', 18: 'w-72', 22: 'w-88', 28: 'w-112', 36: 'w-144' };
  return <div aria-hidden className="space-y-2">{lines.map((width, index) => <div key={index} className={`skeleton h-4 max-w-full ${WIDTH[width] ?? 'w-56'}`} />)}</div>;
}

/** A screen with nothing on it says why, and what to do. */
export function Blankslate({ icon: Shown, title, children }: { icon?: Icon; title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-[52ch] flex-col items-center px-4 py-16 text-center">
      {Shown && <span className="mb-3 text-soft"><Shown size={24} /></span>}
      <p className="text-title font-semibold">{title}</p>
      {children && <div className="mt-2 space-y-3 text-soft">{children}</div>}
    </div>
  );
}
