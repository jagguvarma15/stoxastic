// How a ticket stands, as a word, an icon and a tone. Every screen says it the same way.

import { AlertIcon, BlockedIcon, CheckCircleIcon, ChecklistIcon, CircleSlashIcon, ClockIcon, DotFillIcon, GitMergeIcon, GitPullRequestIcon, HourglassIcon, QuestionIcon, ShieldCheckIcon, ShieldIcon, SkipIcon, XCircleIcon, type Icon } from '@primer/octicons-react';
import type { OverviewView, Standing as Decision } from '../api.ts';

export type Tone = 'live' | 'ask' | 'bad' | 'good' | 'done' | 'none';
type Row = Pick<OverviewView['earlier'][number], 'stage' | 'end'> & Partial<Pick<OverviewView['decide'][number], 'standing' | 'toCheck'>>;

export interface Standing {
  label: string;
  tone: Tone;
  Icon: Icon;
  /** True while something is going on, which a turning mark shows. */
  turning?: boolean;
}

const STAGE: Record<Exclude<Row['stage'], 'ended'>, Standing> = {
  paused: { label: 'Paused', tone: 'ask', Icon: ClockIcon },
  'needs-answer': { label: 'Question', tone: 'ask', Icon: QuestionIcon },
  blocked: { label: 'Blocked', tone: 'bad', Icon: BlockedIcon },
  failed: { label: 'Failed', tone: 'bad', Icon: XCircleIcon },
  review: { label: 'Ready for review', tone: 'ask', Icon: GitPullRequestIcon },
  queued: { label: 'About to start', tone: 'none', Icon: DotFillIcon },
  working: { label: 'Working', tone: 'live', Icon: DotFillIcon, turning: true },
  idle: { label: 'Waiting on an event', tone: 'none', Icon: HourglassIcon },
};
const ENDED: Record<NonNullable<Row['end']>, Standing> = {
  merged: { label: 'Merged', tone: 'done', Icon: GitMergeIcon },
  completed: { label: 'Done', tone: 'good', Icon: CheckCircleIcon },
  stopped: { label: 'Stopped', tone: 'none', Icon: CircleSlashIcon },
  closed: { label: 'Closed', tone: 'none', Icon: SkipIcon },
  dropped: { label: 'Dropped', tone: 'none', Icon: SkipIcon },
};

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** How work that says ready stands for the person deciding on it. */
function decision(of: Decision, toCheck: number): Standing | undefined {
  if (of === 'proven') return { label: 'Proven', tone: 'good', Icon: ShieldCheckIcon };
  if (of === 'check') return { label: `Check ${some(toCheck, 'thing')}`, tone: 'ask', Icon: ChecklistIcon };
  if (of === 'unproven') return { label: 'Not proven', tone: 'ask', Icon: ShieldIcon };
  return undefined;
}

/** How a row stands: by the case for it when it waits for a decision, and by its stage otherwise. */
export function standingOf(row: Row, running: boolean): Standing {
  const decided = row.standing && decision(row.standing, row.toCheck ?? 0);
  if (decided) return decided;
  if (row.stage === 'ended') return ENDED[row.end ?? 'completed'];
  // Nothing works on it while no stoXastic runs, whatever the state says.
  if (row.stage === 'working' && !running) return { label: 'Interrupted', tone: 'ask', Icon: AlertIcon };
  return STAGE[row.stage];
}
