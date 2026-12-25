import { Autocomplete } from '@base-ui/react/autocomplete';
import { Dialog } from '@base-ui/react/dialog';
import { InboxIcon, SearchIcon } from '@primer/octicons-react';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, type ReactNode } from 'react';
import type { OverviewView } from './api.ts';
import { inOrder } from './shell.tsx';
import { Mark } from './ui/label.tsx';
import { Overlays } from './ui/overlay.tsx';
import { standingOf } from './ui/standing.tsx';

interface Item {
  value: string;
  label: string;
  mark: ReactNode;
  side: string;
  go(): void;
}

/** Go anywhere by typing a few letters of it. */
export default function Palette({ all, onClose }: { all: OverviewView; onClose(): void }) {
  const navigate = useNavigate();
  const groups = useMemo(() => [
    {
      value: 'Tickets',
      items: inOrder(all).map((row): Item => {
        const at = standingOf(row, all.running);
        return { value: row.id, label: `${row.id} ${row.title}`, mark: <Mark of={at} />, side: at.label, go: () => void navigate({ to: '/t/$id', params: { id: row.id } }) };
      }),
    },
    {
      value: 'Go to',
      items: [
        { value: 'queue', label: 'Queue', mark: <span className="text-soft"><InboxIcon size={16} /></span>, side: '', go: () => void navigate({ to: '/' }) },
      ] satisfies Item[] as Item[],
    },
  ].filter((group) => group.items.length), [all, navigate]);

  return (
    <Overlays>
      <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
        <Dialog.Portal>
          <Dialog.Backdrop className="backdrop" />
          <Dialog.Popup aria-label="Go to" className="overlay fixed top-[12vh] left-1/2 flex max-h-[min(30rem,76vh)] w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-col overflow-hidden">
            <Autocomplete.Root open inline items={groups} autoHighlight="always" keepHighlight>
              <div className="flex items-center gap-3 border-b border-line px-4">
                <span className="text-soft"><SearchIcon size={16} /></span>
                <Autocomplete.Input aria-label="Search tickets" placeholder="Find a ticket" className="h-12 w-full bg-transparent text-head outline-none placeholder:text-soft" />
              </div>
              <Autocomplete.Empty><p className="px-4 py-6 text-soft empty:hidden">No ticket has those words.</p></Autocomplete.Empty>
              <Autocomplete.List className="min-h-0 overflow-y-auto overscroll-contain p-2 empty:hidden">
                {(group: { value: string; items: Item[] }) => (
                  <Autocomplete.Group key={group.value} items={group.items} className="not-last:mb-2">
                    <Autocomplete.GroupLabel className="px-2 py-1 text-label font-semibold text-soft">{group.value}</Autocomplete.GroupLabel>
                    <Autocomplete.Collection>
                      {(item: Item) => (
                        <Autocomplete.Item key={item.value} value={item} onClick={() => { item.go(); onClose(); }} className="item outline-none">
                          {item.mark}<span className="min-w-0 flex-1 truncate">{item.label}</span><span className="shrink-0 text-label text-soft">{item.side}</span>
                        </Autocomplete.Item>
                      )}
                    </Autocomplete.Collection>
                  </Autocomplete.Group>
                )}
              </Autocomplete.List>
            </Autocomplete.Root>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </Overlays>
  );
}
