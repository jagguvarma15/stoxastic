import { parse } from './diff.ts';

/** A secret found in a change. It names the place and the kind, never the value. */
export interface Leak {
  file: string;
  line: number;
  what: string;
}

/** Shapes that are a credential wherever they appear. */
const SHAPES: Array<[RegExp, string]> = [
  [/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/, 'a private key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{50,}\b/, 'a GitHub token'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/, 'an Anthropic key'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/, 'an API key'],
  [/\bsk_live_[0-9A-Za-z]{24,}\b/, 'a Stripe live key'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google API key'],
];

/**
 * Look for secrets in the lines a change adds. `diff` is a unified diff;
 * `known` holds the values of stoXastic's own keys, which must never appear in a
 * change whatever they look like.
 */
export function scan(diff: string, known: string[] = []): Leak[] {
  const values = known.filter((value) => value.length >= 8);
  const leaks: Leak[] = [];
  for (const { file, added } of parse(diff)) {
    for (const { line, text } of added) {
      const what = values.some((value) => text.includes(value)) ? "one of stoXastic's own keys" : SHAPES.find(([shape]) => shape.test(text))?.[1];
      if (what) leaks.push({ file, line, what });
    }
  }
  return leaks;
}
