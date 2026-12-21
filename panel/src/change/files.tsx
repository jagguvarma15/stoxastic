import { CheckIcon, DiffAddedIcon, DiffModifiedIcon, DiffRemovedIcon, DiffRenamedIcon, SearchIcon, type Icon } from '@primer/octicons-react';
import type { FileData } from 'react-diff-view';
import type { Tone } from '../ui/standing.tsx';
import { Counts, PARTS, type Entry } from './index.tsx';

const KIND: Record<FileData['type'], [Icon, Tone, string]> = {
  add: [DiffAddedIcon, 'good', 'new'],
  delete: [DiffRemovedIcon, 'bad', 'deleted'],
  rename: [DiffRenamedIcon, 'none', 'renamed'],
  copy: [DiffAddedIcon, 'good', 'copied'],
  modify: [DiffModifiedIcon, 'ask', 'changed'],
};

/** The files of a change, in the parts they are read in, to jump to and to filter. */
export function Files({ entries, shown, filter, onFilter, onGo }: { entries: Entry[]; shown: Entry[]; filter: string; onFilter(words: string): void; onGo(entry: Entry): void }) {
  return (
    <nav aria-label="Files changed" className="space-y-3">
      <label className="input">
        <SearchIcon size={16} />
        <span className="sr-only">Filter files by path</span>
        <input type="search" placeholder="Filter files" value={filter} onChange={(event) => onFilter(event.target.value)} onKeyDown={(event) => event.key === 'Escape' && event.currentTarget.blur()} className="[&::-webkit-search-cancel-button]:hidden" />
      </label>
      {filter && <p className="px-2 text-label text-soft">{shown.length} of {entries.length} files</p>}
      {PARTS.map(([part, title]) => {
        const of = shown.filter((entry) => entry.part === part);
        return of.length > 0 && (
          <div key={part}>
            <h3 className="px-2 pb-1 text-label font-semibold text-soft">{title}</h3>
            <ul>
              {of.map((entry) => {
                const [Kind, tone, kind] = KIND[entry.file.type];
                const cut = entry.path.lastIndexOf('/') + 1;
                const marks = entry.findings.length + entry.flags.length;
                return (
                  <li key={entry.path}>
                    <button type="button" title={entry.path} onClick={() => onGo(entry)} className="item w-full text-left">
                      <span data-tone={tone} className="tone inline-flex shrink-0"><Kind size={16} /></span>
                      <span className="flex min-w-0 flex-1 font-mono text-label">
                        {cut > 0 && <span className="truncate text-soft">{entry.path.slice(0, cut)}</span>}
                        <span className="shrink-0">{entry.path.slice(cut)}</span>
                      </span>
                      <span className="sr-only">, {kind}</span>
                      {marks > 0 && <span data-tone="ask" className="tone shrink-0 text-label font-semibold" title={`${marks} to look at`}>{marks}<span className="sr-only"> flagged or found</span></span>}
                      <Counts plus={entry.plus} minus={entry.minus} />
                      {entry.viewed && <span data-tone="good" className="tone inline-flex shrink-0"><CheckIcon size={12} /><span className="sr-only">viewed</span></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
