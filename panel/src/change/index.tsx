// The change, to read file by file: a list of its files beside it, each file
// to fold away and to mark as looked at, and what was found or flagged shown
// at the line it is about.

import { ColumnsIcon, RowsIcon } from '@primer/octicons-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { isDelete, isInsert, parseDiff, type FileData } from 'react-diff-view';
import 'react-diff-view/style/index.css';
import { keep, queries, useChange, useOverview, viewFile, type ChangeView, type Finding, type Flag } from '../api.ts';
import { Found } from '../case/found.tsx';
import { useShown } from '../case/shown.ts';
import '../styles/diff.css';
import { Choice } from '../ui/choice.tsx';
import { show, useKeys } from '../ui/keys.ts';
import { Counter } from '../ui/label.tsx';
import { File, type Lit, type Showing } from './file.tsx';
import { Files } from './files.tsx';

/** A file with more changed lines than this is held back until it is asked for. */
const LONG = 400;
/** And so is every file after this many changed lines are on the page, however short it is. */
const MOST = 1500;

/** One file of the change, with everything the page says about it. */
export interface Entry {
  file: FileData;
  path: string;
  part: ChangeView['parts'][string];
  hash: string;
  plus: number;
  minus: number;
  viewed: boolean;
  /** What was found and flagged in it, each with the id of where the page shows it. */
  findings: Array<{ found: Finding; mark: string }>;
  flags: Array<{ flag: Flag; mark: string }>;
}

/** The parts a change is read in, in the order a person deciding on it reads them. */
export const PARTS: Array<[ChangeView['parts'][string], string, string]> = [
  ['tests', 'Tests', 'What says the change works.'],
  ['source', 'Code', 'What the change does.'],
  ['checks', 'Checks and dependencies', 'What says how the work is checked, and what it depends on.'],
];

const pathOf = (file: FileData) => (file.type === 'delete' ? file.oldPath : file.newPath);

/** The file and line a finding names, such as src/total.ts:14. */
export function placeOf(found: Finding): { path: string; line?: number } {
  const [, path = '', line] = /^(.+?)(?::(\d+))?(?:[-:]\d+)*$/.exec(found.where?.trim() ?? '') ?? [];
  return { path, ...(line && { line: Number(line) }) };
}
const names = (path: string, file: FileData) => path !== '' && (pathOf(file) === path || path.endsWith(`/${pathOf(file)}`) || pathOf(file).endsWith(`/${path}`));

export const Counts = ({ plus, minus }: { plus: number; minus: number }) => (
  <span className="shrink-0 font-mono text-label font-normal tabular-nums"><span className="text-good">+{plus}</span> <span className="text-bad">−{minus}</span></span>
);

/** True where the window is wide enough for the two sides of a change to sit side by side. */
function useWide(): boolean {
  const [wide, setWide] = useState(() => matchMedia('(min-width: 64rem)').matches);
  useEffect(() => {
    const query = matchMedia('(min-width: 64rem)');
    const changed = () => setWide(query.matches);
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  return wide;
}

export default function Change() {
  const { id, stage } = useShown();
  const { data } = useChange(id);
  const wanted = useOverview().data?.settings.diff ?? 'unified';
  const wide = useWide();
  const [filter, setFilter] = useState('');
  /** What a person opened or shut by hand. Everything else is shown as its size and its mark say. */
  const [chosen, setChosen] = useState<Record<string, Showing>>({});
  const [lit, setLit] = useState<Lit>();
  const [rail, setRail] = useState<HTMLElement | null>(null);
  useEffect(() => setRail(document.getElementById('rail-files')), []);
  // What colors the code is fetched once the change is on the page.
  useEffect(() => void import('./highlight.ts').then(setLit, () => setLit(null)), []);

  const files = useMemo(() => {
    try {
      return data?.diff ? parseDiff(data.diff, { nearbySequences: 'zip' }) : [];
    } catch {
      return undefined;
    }
  }, [data?.diff]);

  const entries = useMemo((): Entry[] => (files ?? []).map((file) => {
    const path = pathOf(file);
    const changes = file.hunks.flatMap((hunk) => hunk.changes);
    return {
      file,
      path,
      part: data!.parts[path] ?? 'source',
      hash: data!.hashes[path] ?? '',
      plus: changes.filter(isInsert).length,
      minus: changes.filter(isDelete).length,
      viewed: data!.viewed.includes(path),
      findings: data!.findings.flatMap((found, index) => (names(placeOf(found).path, file) ? [{ found, mark: `found-${index}` }] : [])),
      flags: data!.flags.flatMap((flag) => (flag.file === path ? [{ flag, mark: `flagged-${flag.id}` }] : [])),
    };
  }), [files, data]);

  // In the order the page shows them, which is the order the keys walk.
  const ordered = useMemo(() => PARTS.flatMap(([part]) => entries.filter((entry) => entry.part === part)), [entries]);
  const shown = useMemo(() => (filter ? ordered.filter((entry) => entry.path.toLowerCase().includes(filter.toLowerCase())) : ordered), [ordered, filter]);
  // A long change is not put on the page all at once: files are shown in order until the page holds enough.
  const held = useMemo(() => {
    const out = new Set<string>();
    let lines = 0;
    for (const entry of ordered) {
      const own = entry.plus + entry.minus;
      if (entry.viewed) continue;
      if (own > LONG || lines + own > MOST) out.add(entry.path);
      else lines += own;
    }
    return out;
  }, [ordered]);
  const showingOf = (entry: Entry): Showing => chosen[entry.path] ?? (entry.viewed ? 'shut' : held.has(entry.path) ? 'held' : 'open');

  const onShow = useCallback((path: string, showing: Showing) => setChosen((was) => ({ ...was, [path]: showing })), []);
  const onViewed = useCallback((entry: Entry, viewed: boolean) => {
    // The mark shows at once, and a file that is looked at folds away.
    queries.setQueryData<ChangeView>(['change', id], (was) => was && { ...was, viewed: viewed ? [...was.viewed, entry.path] : was.viewed.filter((path) => path !== entry.path) });
    setChosen(({ [entry.path]: _, ...rest }) => rest);
    void viewFile(id, entry.hash, viewed).catch(() => undefined).finally(() => queries.invalidateQueries({ queryKey: ['change', id] }));
  }, [id]);

  const top = () => document.getElementById('main')!.getBoundingClientRect().top + 56;
  const boxOf = (index: number) => document.getElementById(`file-${index}`)?.getBoundingClientRect();
  const go = (index: number) => {
    const box = document.getElementById(`file-${index}`);
    box?.scrollIntoView({ block: 'start' });
    box?.querySelector('button')?.focus({ preventScroll: true });
  };
  const marks = useMemo(() => shown.flatMap((entry) => [...entry.findings, ...entry.flags].map(({ mark }) => ({ mark, path: entry.path }))), [shown]);
  const [marked, setMarked] = useState(-1);
  useKeys({
    ']': () => go(Math.max(0, shown.findIndex((_, index) => (boxOf(index)?.top ?? 0) > top() + 4))),
    '[': () => go(Math.max(0, shown.findLastIndex((_, index) => (boxOf(index)?.top ?? 0) < top() - 4))),
    v: () => {
      const under = shown.find((_, index) => (boxOf(index)?.bottom ?? 0) > top());
      if (under && (boxOf(shown.indexOf(under))?.top ?? Infinity) < innerHeight) onViewed(under, !under.viewed);
    },
    f: () => {
      const next = marks[(marked + 1) % marks.length];
      if (!next) return;
      // The file is opened first, so the line the mark sits under is on the page to go to.
      flushSync(() => {
        setMarked((marked + 1) % marks.length);
        onShow(next.path, 'open');
      });
      show(next.mark);
    },
  }, shown.length > 0);

  if (!data || !files) return data ? <pre className="pre">{data.diff}</pre> : null;
  const head = <h2 id="change-title" className="font-semibold">The change</h2>;
  if (!files.length) return <div className="box"><div className="box-header">{head}</div><p className="p-4 text-soft">The change holds no file.</p></div>;

  const general = data.findings.filter((found) => !files.some((file) => names(placeOf(found).path, file)));
  const total = entries.reduce((sum, each) => ({ plus: sum.plus + each.plus, minus: sum.minus + each.minus }), { plus: 0, minus: 0 });
  const viewed = entries.filter((entry) => entry.viewed).length;
  const split = wide && wanted === 'split';
  const list = <Files entries={ordered} shown={shown} filter={filter} onFilter={setFilter} onGo={(entry) => go(shown.indexOf(entry))} />;
  return (
    <div className="space-y-4">
      <div className="box">
        <div className="box-header">
          {head}
          <Counter>{files.length}</Counter>
          <span className="sr-only">{files.length === 1 ? 'file' : 'files'} changed</span>
          <Counts {...total} />
          {stage === 'working' && <p className="text-label text-soft">As the last turn left it</p>}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <p className="flex items-center gap-2 text-label text-soft">
              <span>{viewed} of {files.length} {files.length === 1 ? 'file' : 'files'} viewed</span>
              <span role="progressbar" aria-label="Files viewed" aria-valuenow={viewed} aria-valuemin={0} aria-valuemax={files.length} data-tone={viewed === files.length ? 'good' : 'live'} className="progress hidden w-16 sm:block">
                <span className="block h-full bg-(--tone-strong)" style={{ width: `${(viewed / files.length) * 100}%` }} />
              </span>
            </p>
            {wide && <Choice label="Layout" value={wanted} onChange={(diff) => void keep('diff', diff)} options={[['unified', 'Unified', RowsIcon], ['split', 'Side by side', ColumnsIcon]]} />}
          </div>
        </div>
        {general.length > 0 && <ul aria-label="What the reviewer found" className="space-y-3 border-b border-line-muted p-4 last:border-b-0">{general.map((found, index) => <Found key={index} found={found} />)}</ul>}
        {/* Where there is room, the list of files is beside the page. Where there is not, it is here. */}
        <div className="p-4 @5xl:hidden">{list}</div>
      </div>
      {rail && createPortal(list, rail)}
      {PARTS.map(([part, title, note]) => {
        const of = shown.filter((entry) => entry.part === part);
        return of.length > 0 && (
          <section key={part} aria-label={title} className="space-y-2">
            <h3 className="flex flex-wrap items-baseline gap-x-2"><span className="font-semibold">{title}</span> <span className="text-label text-soft">{of.length} {of.length === 1 ? 'file' : 'files'}. {note}</span></h3>
            {of.map((entry) => <File key={entry.path} entry={entry} at={shown.indexOf(entry)} split={split} showing={showingOf(entry)} lit={lit} onShow={onShow} onViewed={onViewed} />)}
          </section>
        );
      })}
      {filter && shown.length === 0 && <p className="text-soft">No file has that in its path.</p>}
    </div>
  );
}
