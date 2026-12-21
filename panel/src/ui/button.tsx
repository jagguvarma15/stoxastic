import { LinkExternalIcon, type Icon } from '@primer/octicons-react';
import type { ComponentProps } from 'react';

interface Look {
  /** primary: the one thing to do next. danger: it ends or removes something. invisible: it sits in a row of its own kind. */
  variant?: 'primary' | 'danger' | 'invisible';
  size?: 'small';
  icon?: Icon;
}

export function Button({ variant, size, icon: Leading, children, className = '', ...rest }: Look & ComponentProps<'button'>) {
  return (
    <button type="button" {...rest} data-variant={variant} data-size={size} className={`btn ${className}`}>
      {Leading && <Leading size={16} />}
      {children}
    </button>
  );
}

/** A button with an icon and no words. Its name is read out, and shown on hover. */
export function IconButton({ label, icon: Only, variant = 'invisible', size, className = '', ...rest }: Omit<Look, 'icon'> & { label: string; icon: Icon } & ComponentProps<'button'>) {
  return (
    <button type="button" {...rest} aria-label={label} title={label} data-variant={variant} data-size={size} data-square className={`btn ${className}`}>
      <Only size={16} />
    </button>
  );
}

/** A link that leaves the panel, drawn as a button. It opens beside the panel, never in its place. */
export function LinkButton({ variant, size, icon: Leading, children, className = '', ...rest }: Look & ComponentProps<'a'>) {
  return (
    <a target="_blank" rel="noreferrer" {...rest} data-variant={variant} data-size={size} className={`btn ${className}`}>
      {Leading && <Leading size={16} />}
      {children}
      <LinkExternalIcon size={14} />
    </a>
  );
}
