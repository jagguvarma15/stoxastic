// Words on the page: what somebody wrote, what a command printed, and time passing.

import { CheckIcon, CopyIcon } from '@primer/octicons-react';
import { useState } from 'react';
import { clock, useNow } from '../format.ts';
import { Button } from './button.tsx';

/** Time passing since a moment. */
export function Elapsed({ since }: { since: string }) {
  return <span className="font-mono tabular-nums">{clock(useNow(1000) - Date.parse(since))}</span>;
}

export function CopyButton({ text, label, size, ...rest }: { text: string; label: string; size?: 'small' } & Record<`data-${string}`, string>) {
  const [copied, setCopied] = useState<boolean>();
  const copy = async () => {
    setCopied(await navigator.clipboard.writeText(text).then(() => true, () => false));
    setTimeout(() => setCopied(undefined), 1600);
  };
  return (
    <Button {...rest} size={size} icon={copied ? CheckIcon : CopyIcon} onClick={copy}>
      <span aria-live="polite">{copied === undefined ? label : copied ? 'Copied' : 'Could not copy'}</span>
    </Button>
  );
}

const SPANS = /(`[^`\n]+`|https?:\/\/[^\s<>"'`)\]]+[^\s<>"'`)\].,;:!?])/;

/** One line of what somebody wrote, with its code and links told apart. */
export function Inline({ text }: { text: string }) {
  return text.split(SPANS).map((part, index) => {
    if (index % 2 === 0) return part;
    if (part.startsWith('`')) return <code key={index} className="code">{part.slice(1, -1)}</code>;
    return <a key={index} href={part} target="_blank" rel="noreferrer" className="link">{part}</a>;
  });
}

/** What somebody wrote, shown as they wrote it. It is only ever text: nothing in it becomes part of the page. */
export function Prose({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={`space-y-2 wrap-anywhere ${className}`}>
      {text.trim().split(/^```.*\n([\s\S]*?)^```\s*$/m).map((part, index) => {
        if (index % 2) return <pre key={index} className="pre">{part.trimEnd()}</pre>;
        return part.trim() && <p key={index} className="max-w-[75ch] whitespace-pre-wrap"><Inline text={part.trim()} /></p>;
      })}
    </div>
  );
}

/** Printed output, which keeps its lines. */
export const Output = ({ text }: { text: string }) => <pre tabIndex={0} className="pre max-h-72 whitespace-pre-wrap wrap-anywhere text-soft">{text}</pre>;

export const Command = ({ children }: { children: string }) => <code className="code">{children}</code>;
