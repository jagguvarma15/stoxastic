// The two dialogs of the side bar: how the page looks, and what the keys do.

import { ColumnsIcon, DeviceDesktopIcon, MoonIcon, RowsIcon, SunIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import { keep, type Settings as Kept } from './api.ts';
import { canNotify, setNotices, useNotices } from './notify.ts';
import { Choice } from './ui/choice.tsx';
import { Kbd } from './ui/label.tsx';
import { Modal } from './ui/overlay.tsx';

function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {note && <p className="text-label text-soft">{note}</p>}
      </div>
      {children}
    </div>
  );
}

export function Settings({ settings, onClose }: { settings: Kept; onClose(): void }) {
  const notices = useNotices();
  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="divide-y divide-line-muted">
        <Row title="Theme" note="System follows your computer, light or dark.">
          <Choice label="Theme" value={settings.theme} onChange={(theme) => void keep('theme', theme)} options={[['system', 'System', DeviceDesktopIcon], ['light', 'Light', SunIcon], ['dark', 'Dark', MoonIcon], ['dimmed', 'Dimmed', MoonIcon]]} />
        </Row>
        <Row title="Density" note="Compact fits more rows on the screen.">
          <Choice label="Density" value={settings.density} onChange={(density) => void keep('density', density)} options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]} />
        </Row>
        <Row title="Changes" note="How a change is first shown. Side by side needs a wide window.">
          <Choice label="Changes" value={settings.diff} onChange={(diff) => void keep('diff', diff)} options={[['unified', 'Unified', RowsIcon], ['split', 'Side by side', ColumnsIcon]]} />
        </Row>
        {canNotify && (
          <Row title="Notifications" note="Your browser tells you when a decision or a question starts to wait, while this page is in the background.">
            <label className="flex items-center gap-2">
              <span className="sr-only">Notify me when a decision waits</span>
              <input type="checkbox" role="switch" className="switch" checked={notices} onChange={(event) => void setNotices(event.target.checked)} />
            </label>
          </Row>
        )}
      </div>
      <p className="mt-3 text-label text-soft">Kept in <code className="code">.stoxastic/panel.json</code>, so they are the same the next time the panel starts.</p>
    </Modal>
  );
}

const KEYS: Array<[string, Array<[string[], string]>]> = [
  ['Anywhere', [[['⌘', 'K'], 'Find a ticket'], [['?'], 'Show these keys']]],
  ['In the queue', [[['j'], 'Next ticket'], [['k'], 'Previous ticket'], [['Enter'], 'Open the case'], [['o'], 'Open its pull request'], [['e'], 'I have decided, for work with no pull request'], [['/'], 'Filter']]],
  ['On a case', [[['n'], 'Next thing to check'], [['p'], 'Previous thing to check'], [['o'], 'Open the pull request'], [['c'], 'Copy the case'], [['j'], 'Next ticket'], [['k'], 'Previous ticket'], [['u'], 'Back to the queue']]],
  ['In a change', [[[']'], 'Next file'], [['['], 'Previous file'], [['f'], 'Next flag or finding'], [['v'], 'Mark the file as viewed']]],
];

export function Keys({ onClose }: { onClose(): void }) {
  return (
    <Modal title="Keys" onClose={onClose} wide>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {KEYS.map(([where, keys]) => (
          <section key={where} aria-label={where}>
            <h3 className="mb-1 text-label font-semibold text-soft">{where}</h3>
            <dl className="divide-y divide-line-muted">
              {keys.map(([combo, does]) => (
                <div key={does} className="flex items-center justify-between gap-4 py-1.5">
                  <dd>{does}</dd>
                  <dt className="flex shrink-0 gap-1">{combo.map((key) => <Kbd key={key}>{key}</Kbd>)}</dt>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
