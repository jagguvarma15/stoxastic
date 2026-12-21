import { TriangleDownIcon, type Icon } from '@primer/octicons-react';
import { useEffect, useRef, type ReactNode } from 'react';

/** A button that opens a short list to choose from. It shuts on a choice, on Escape, and on a press anywhere else. */
export function Menu({ label, icon: Leading, size, children }: { label: string; icon?: Icon; size?: 'small'; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const shut = (event: Event) => {
      const open = menu.current;
      if (!open?.open) return;
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !open.contains(event.target as Node)) open.open = false;
    };
    addEventListener('pointerdown', shut);
    addEventListener('keydown', shut);
    return () => {
      removeEventListener('pointerdown', shut);
      removeEventListener('keydown', shut);
    };
  }, []);
  return (
    <details ref={menu} className="relative">
      <summary className="btn list-none [&::-webkit-details-marker]:hidden" data-size={size}>
        {Leading && <Leading size={16} />}
        {label}
        <TriangleDownIcon size={16} />
      </summary>
      <div role="group" aria-label={label} onClick={() => (menu.current!.open = false)} className="menu absolute right-0 z-20 mt-1 w-64 p-2">{children}</div>
    </details>
  );
}
