// The parts of a case, to jump between: a list beside the page where there is
// room for one, and a menu where there is not.

import { ListUnorderedIcon } from '@primer/octicons-react';
import { useEffect, useState } from 'react';
import { Counter } from '../ui/label.tsx';
import { Menu } from '../ui/menu.tsx';

export interface Section {
  id: string;
  title: string;
  count?: number;
}

/** The part of the page a person is reading: the last one whose top has passed the upper third of the window. */
export function useInView(ids: string[]): string | undefined {
  const [at, setAt] = useState<string>();
  const all = ids.join(' ');
  useEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    const read = () => {
      const line = main.getBoundingClientRect().top + main.clientHeight / 3;
      const past = all.split(' ').filter((id) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= line);
      setAt(past.at(-1));
    };
    read();
    main.addEventListener('scroll', read, { passive: true });
    return () => main.removeEventListener('scroll', read);
  }, [all]);
  return at;
}

const go = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });

function Entries({ sections, at }: { sections: Section[]; at?: string }) {
  return sections.map(({ id, title, count }) => (
    <li key={id}>
      <a href={`#${id}`} aria-current={at === id || undefined} onClick={(event) => { event.preventDefault(); go(id); }} className="item">
        <span className="flex-1">{title}</span>
        {count !== undefined && <Counter>{count}</Counter>}
      </a>
    </li>
  ));
}

/** The list beside the page. */
export function Outline({ sections, at }: { sections: Section[]; at?: string }) {
  return (
    <nav aria-label="On this page">
      <h2 className="px-2 pb-1 text-label font-semibold text-soft">On this page</h2>
      <ul>{<Entries sections={sections} at={at} />}</ul>
    </nav>
  );
}

/** The same, as a menu. */
export function JumpTo({ sections, at, size }: { sections: Section[]; at?: string; size?: 'small' }) {
  return <Menu label="Jump to" icon={ListUnorderedIcon} size={size}><ul><Entries sections={sections} at={at} /></ul></Menu>;
}
