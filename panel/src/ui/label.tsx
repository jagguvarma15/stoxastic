import type { Icon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import type { Standing, Tone } from './standing.tsx';

/** Something is going on. Primer draws this as a ring with a quarter turning. */
export function Spinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden className={`shrink-0 animate-[spin_1s_linear_infinite] ${className}`}>
      <circle cx="8" cy="8" r="7" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M15 8a7 7 0 0 0-7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** The icon of how something stands, in its tone. */
export function Mark({ of: { Icon: Shown, tone, turning }, size = 16 }: { of: Standing; size?: number }) {
  return <span data-tone={tone} className="tone inline-flex shrink-0">{turning ? <Spinner size={size} /> : <Shown size={size} />}</span>;
}

/** A small outlined word, in a tone. */
export function Label({ tone = 'none', icon: Leading, children }: { tone?: Tone; icon?: Icon; children: ReactNode }) {
  return <span data-tone={tone} className="label">{Leading && <Leading size={12} />}{children}</span>;
}

/** How something stands, as the filled pill that heads a page. */
export function StateLabel({ of, size }: { of: Standing; size?: 'small' }) {
  return (
    <span data-tone={of.tone} data-size={size} className="state">
      {of.turning ? <Spinner size={size ? 12 : 16} /> : <of.Icon size={size ? 12 : 16} />}
      {of.label}
    </span>
  );
}

export const Counter = ({ children }: { children: ReactNode }) => <span className="counter">{children}</span>;

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>;
