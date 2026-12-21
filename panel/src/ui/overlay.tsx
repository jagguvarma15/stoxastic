// What opens above the page. Everything here is fetched when the first dialog
// opens, so the page itself loads without it.

import { CSPProvider } from '@base-ui/react/csp-provider';
import { Dialog } from '@base-ui/react/dialog';
import { XIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';

/** Base UI is kept from writing style elements, which the page's policy would refuse. */
export const Overlays = ({ children }: { children: ReactNode }) => <CSPProvider disableStyleElements>{children}</CSPProvider>;

/** A dialog with a title, something in it, and a way out. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  return (
    <Overlays>
      <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
        <Dialog.Portal>
          <Dialog.Backdrop className="backdrop" />
          <Dialog.Popup className={`overlay fixed top-[12vh] left-1/2 flex max-h-[76vh] -translate-x-1/2 flex-col ${wide ? 'w-[min(40rem,calc(100vw-1.5rem))]' : 'w-[min(30rem,calc(100vw-1.5rem))]'}`}>
            <div className="flex items-center justify-between border-b border-line py-2 pr-2 pl-4">
              <Dialog.Title className="font-semibold">{title}</Dialog.Title>
              <Dialog.Close aria-label="Close" className="btn" data-variant="invisible" data-square><XIcon size={16} /></Dialog.Close>
            </div>
            <div role="group" aria-label={title} tabIndex={0} className="min-h-0 overflow-y-auto p-4">{children}</div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </Overlays>
  );
}
