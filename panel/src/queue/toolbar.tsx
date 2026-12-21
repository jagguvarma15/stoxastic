import { SearchIcon, XIcon } from '@primer/octicons-react';
import type { Search } from './index.tsx';
import { Choice } from '../ui/choice.tsx';

const SORTS = [['', 'In queue order'], ['newest', 'Newest first'], ['most', 'Most to check first']] as const;

/** How the queue is shown: which words, grouped by what, in what order. */
export function Toolbar({ search, set }: { search: Search; set(next: Partial<Search>): void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="input min-w-48 flex-1 sm:max-w-80">
        <SearchIcon size={16} />
        <span className="sr-only">Filter the queue</span>
        <input id="filter" type="search" placeholder="Filter by title, ticket or repository" value={search.q ?? ''} onChange={(event) => set({ q: event.target.value || undefined })} onKeyDown={(event) => event.key === 'Escape' && event.currentTarget.blur()} className="[&::-webkit-search-cancel-button]:hidden" />
        {search.q && <button type="button" aria-label="Clear the filter" onClick={() => set({ q: undefined })} className="text-soft hover:text-ink"><XIcon size={16} /></button>}
      </label>
      <Choice label="Group by" value={search.group ?? 'standing'} onChange={(group) => set({ group: group === 'repository' ? group : undefined })} options={[['standing', 'By standing'], ['repository', 'By repository']]} />
      <label className="btn relative">
        <span className="sr-only">Sort</span>
        <select value={search.sort ?? ''} onChange={(event) => set({ sort: (event.target.value || undefined) as Search['sort'] })} className="cursor-default appearance-none bg-transparent pr-4 outline-none">
          {SORTS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
        <span aria-hidden className="pointer-events-none absolute right-2.5 text-soft">▾</span>
      </label>
    </div>
  );
}
