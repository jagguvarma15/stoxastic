import { ChevronRightIcon } from '@primer/octicons-react';
import { AnimatePresence, m } from 'motion/react';
import type { ReactNode } from 'react';

export const Arrow = ({ open }: { open: boolean }) => <ChevronRightIcon size={16} className={`shrink-0 text-soft transition-transform ${open ? 'rotate-90' : ''}`} />;

/** Content that folds open and shut. Shut, it is not on the page at all. */
export function Folding({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open && <m.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">{children}</m.div>}
    </AnimatePresence>
  );
}
