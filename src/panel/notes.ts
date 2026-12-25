// The panel's own notes, kept beside stoXastic's state and never in it: which
// finished work a person said they have decided on, which files of a change
// they have looked at, and how they like the page. The panel's address is new
// at every start, so a browser's own storage would lose all of this.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every setting, with the values it can have. The first is what it is until a person says otherwise. */
export const SETTINGS = {
  theme: ['system', 'light', 'dark', 'dimmed'],
  density: ['comfortable', 'compact'],
  diff: ['unified', 'split'],
} as const;

export type Settings = { [Name in keyof typeof SETTINGS]: (typeof SETTINGS)[Name][number] };

export interface Notes {
  /** Finished work with no pull request that a person said they have decided on. Only they can know. */
  decided: string[];
  /** For each ticket, the files a person has looked at, each named by a hash of its change. */
  viewed: Record<string, string[]>;
  settings: Settings;
}

const names = Object.keys(SETTINGS) as Array<keyof Settings>;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each) => typeof each === 'string') : []);

/** The value a setting has: what was kept when that is one of its values, and its first value otherwise. */
export const setting = <Name extends keyof Settings>(name: Name, kept: unknown): Settings[Name] =>
  ((SETTINGS[name] as readonly unknown[]).includes(kept) ? kept : SETTINGS[name][0]) as Settings[Name];

/** What the notes hold. A file that is missing, cut short or written by hand reads as far as it makes sense. */
export function readNotes(stateDir: string): Notes {
  let kept: Record<string, unknown> = {};
  try {
    const read: unknown = JSON.parse(readFileSync(join(stateDir, 'panel.json'), 'utf8'));
    if (read && typeof read === 'object') kept = read as Record<string, unknown>;
  } catch {
    // No notes yet.
  }
  const viewed = kept.viewed && typeof kept.viewed === 'object' ? (kept.viewed as Record<string, unknown>) : {};
  const settings = kept.settings && typeof kept.settings === 'object' ? (kept.settings as Record<string, unknown>) : {};
  return {
    decided: strings(kept.decided),
    viewed: Object.fromEntries(Object.keys(viewed).filter((id) => /^T\d+$/.test(id)).map((id) => [id, strings(viewed[id])])),
    settings: Object.fromEntries(names.map((name) => [name, setting(name, settings[name])])) as Settings,
  };
}

/** Keep the notes. Only what differs from nothing is written, so the file says what a person did. */
export function writeNotes(stateDir: string, notes: Notes): void {
  const viewed = Object.fromEntries(Object.entries(notes.viewed).filter(([, hashes]) => hashes.length));
  const settings = Object.fromEntries(names.filter((name) => notes.settings[name] !== SETTINGS[name][0]).map((name) => [name, notes.settings[name]]));
  const path = join(stateDir, 'panel.json');
  writeFileSync(`${path}.tmp`, JSON.stringify({ decided: notes.decided, ...(Object.keys(viewed).length && { viewed }), ...(Object.keys(settings).length && { settings }) }));
  renameSync(`${path}.tmp`, path);
}
