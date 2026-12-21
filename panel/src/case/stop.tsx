// The question before a ticket is stopped. Fetched when it is first asked.

import { AlertDialog } from '@base-ui/react/alert-dialog';
import type { UseMutationResult } from '@tanstack/react-query';
import { Button } from '../ui/button.tsx';
import { Overlays } from '../ui/overlay.tsx';

export default function Stop({ id, stop, onClose }: { id: string; stop: UseMutationResult<unknown, Error, void>; onClose(): void }) {
  return (
    <Overlays>
      <AlertDialog.Root open onOpenChange={(open) => !open && onClose()}>
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="backdrop" />
          <AlertDialog.Popup className="overlay fixed top-1/3 left-1/2 w-[min(28rem,calc(100vw-2rem))] -translate-1/2 p-4">
            <AlertDialog.Title className="text-head font-semibold">Stop {id}?</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-soft">The ticket ends, and whoever asked is told. A new message to stoXastic on its thread starts it again.</AlertDialog.Description>
            {stop.error && <p role="alert" className="mt-3 text-bad">{id} could not be stopped: {stop.error.message}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <AlertDialog.Close className="btn">Keep working</AlertDialog.Close>
              <Button variant="danger" disabled={stop.isPending} onClick={() => stop.mutate(undefined, { onSuccess: onClose })}>Stop {id}</Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </Overlays>
  );
}
