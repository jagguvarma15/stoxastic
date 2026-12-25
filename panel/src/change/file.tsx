import { memo, startTransition, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Decoration, Diff, getChangeKey, Hunk, isDelete, isInsert, markEdits, tokenize, type HunkTokens } from 'react-diff-view';
import { Flagged, Found } from '../case/found.tsx';
import { Button } from '../ui/button.tsx';
import { Arrow } from '../ui/fold.tsx';
import { Label } from '../ui/label.tsx';
import { Counts, placeOf, type Entry } from './index.tsx';

/** How a file is shown: open, shut, or held back because it is long. */
export type Showing = 'open' | 'shut' | 'held';
/** What colors code, once it has arrived. Null when it could not be fetched, and code stays uncolored. */
export type Lit = typeof import('./highlight.ts') | null;

/** A file with more changed lines than this is not colored: on that much code, coloring is what makes the page slow. */
const TOO_LONG_TO_COLOR = 2000;
const WHAT: Partial<Record<Entry['file']['type'], string>> = { add: 'New', delete: 'Deleted', rename: 'Renamed', copy: 'Copied' };

export const File = memo(function File({ entry, at, split, showing, lit, onShow, onViewed }: { entry: Entry; at: number; split: boolean; showing: Showing; lit: Lit | undefined; onShow(path: string, showing: Showing): void; onViewed(entry: Entry, viewed: boolean): void }) {
  const { file, path, findings, flags } = entry;
  const open = showing === 'open';
  const body = useMemo(() => {
    if (!open) return undefined;
    const changes = file.hunks.flatMap((hunk) => hunk.changes);
    // A finding sits under the line it names, where that line is part of the change. Otherwise it heads the file.
    const widgets: Record<string, ReactNode[]> = {};
    const loose: ReactNode[] = [];
    for (const { found, mark } of findings) {
      const { line } = placeOf(found);
      const change = changes.find((each) => (isInsert(each) ? each.lineNumber : isDelete(each) ? undefined : each.newLineNumber) === line && line !== undefined);
      (change ? (widgets[getChangeKey(change)] ??= []) : loose).push(<Found key={mark} id={mark} found={found} />);
    }
    // A flag names a line the change added, or for a removed test the line it took away.
    for (const { flag, mark } of flags) {
      const change = flag.line === undefined ? undefined : changes.find((each) => (flag.kind === 'test-removed' ? isDelete(each) && each.lineNumber === flag.line : isInsert(each) && each.lineNumber === flag.line));
      (change ? (widgets[getChangeKey(change)] ??= []) : loose).push(<Flagged key={mark} id={mark} flag={flag} />);
    }
    const shown = Object.fromEntries(Object.entries(widgets).map(([key, list]) => [key, <ul key={key} className="space-y-3 border-y border-line bg-ground px-4 py-3 font-sans text-body">{list}</ul>]));
    return { loose, widgets: shown };
  }, [open, file, findings, flags]);

  // The change goes on the page as plain lines first. Which words of a line changed, and the colors of the code, are
  // worked out after that and added, so a long change is there to read before the work on it is done.
  const [tokens, setTokens] = useState<HunkTokens>();
  const colorable = open && !file.isBinary && file.hunks.length > 0 && entry.plus + entry.minus <= TOO_LONG_TO_COLOR;
  useEffect(() => {
    if (!colorable || lit === undefined) return;
    const later = setTimeout(() => {
      const enhancers = [markEdits(file.hunks, { type: 'line' })];
      const language = lit?.languageOf(path);
      try {
        const worked = lit && language ? tokenize(file.hunks, { highlight: true, refractor: lit.refractor, language, enhancers }) : tokenize(file.hunks, { enhancers });
        startTransition(() => setTokens(worked));
      } catch {
        // Code that cannot be read as its language is shown as it is.
      }
    });
    return () => clearTimeout(later);
  }, [colorable, file, path, lit]);

  return (
    <section id={`file-${at}`} data-file={path} aria-label={path} className="box scroll-mt-12">
      <div className={`box-header top-11 z-5 py-1.5 pr-3 pl-2 md:sticky ${open ? '' : 'rounded-b-md border-b-0'}`}>
        <h4 className="min-w-0 flex-1">
          <button type="button" aria-expanded={open} onClick={() => onShow(path, open ? 'shut' : 'open')} className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md p-1 text-left hover:bg-hover">
            <Arrow open={open} />
            <span className="min-w-0 font-mono text-label font-semibold wrap-anywhere">{file.type === 'rename' && `${file.oldPath} → `}{path}</span>
            {WHAT[file.type] && <Label>{WHAT[file.type]}</Label>}
            {findings.length > 0 && <Label tone="ask">{findings.length} {findings.length === 1 ? 'finding' : 'findings'}</Label>}
            {flags.length > 0 && <Label tone="ask">{flags.length} {flags.length === 1 ? 'flag' : 'flags'}</Label>}
            <span className="ml-auto shrink-0"><Counts plus={entry.plus} minus={entry.minus} /></span>
          </button>
        </h4>
        <label className="flex shrink-0 items-center gap-1.5 text-label">
          <input type="checkbox" checked={entry.viewed} onChange={(event) => onViewed(entry, event.target.checked)} className="size-3.5 accent-(--bgColor-accent-emphasis)" />
          Viewed
        </label>
      </div>
      {showing === 'held' && (
        <p className="flex flex-wrap items-center gap-3 p-4 text-soft">
          This file has {entry.plus + entry.minus} changed lines. It is shown when you ask, so that a long change does not slow the page.
          <Button size="small" onClick={() => onShow(path, 'open')}>Load diff</Button>
        </p>
      )}
      {body && (
        <div role="group" aria-label={`The change to ${path}`} tabIndex={0} className="overflow-x-auto rounded-b-md">
          {body.loose.length > 0 && <ul className="space-y-3 border-b border-line px-4 py-3">{body.loose}</ul>}
          {file.isBinary || !file.hunks.length
            ? <p className="px-4 py-3 text-soft">{file.isBinary ? 'A binary file.' : 'No line changed.'}</p>
            : <Diff viewType={split ? 'split' : 'unified'} diffType={file.type} hunks={file.hunks} widgets={body.widgets} tokens={colorable ? tokens : undefined}>
                {(hunks) => hunks.flatMap((hunk) => [
                  <Decoration key={`at ${hunk.content}`}><p className="diff-hunk-head">{hunk.content}</p></Decoration>,
                  <Hunk key={hunk.content} hunk={hunk} />,
                ])}
              </Diff>}
        </div>
      )}
    </section>
  );
});
