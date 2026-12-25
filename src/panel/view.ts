// What the panel is told. Pure: the server reads the files and sends what these make of them.
//
// The panel has one job: to let a person decide whether to take a piece of
// work. So everything here is told as a case. What was asked, what was
// established about the result, and what is left for the person to check.

import { createHash } from 'node:crypto';
import { caseOf, type Case } from '../case.ts';
import { compact, usedBy, type Limits } from '../core/limits.ts';
import { asks, openPullRequests, stage, tokens, type State, type Ticket } from '../core/model.ts';
import { diagnose } from '../diagnose.ts';
import { parse } from '../proof/diff.ts';
import { partOf } from '../proof/flags.ts';
import { active } from '../proof/points.ts';
import { describeFinding } from '../proof/review.ts';
import { span } from '../span.ts';
import { need, overview } from '../status.ts';
import { now, tell } from '../story.ts';
import { turns, type Traced } from '../trace.ts';

/** How many settled tickets the overview lists. The rest are only counted. */
const MOST_EARLIER = 50;

/** Where a person answers a ticket: its GitHub thread, or a command. */
export type Reply = { url: string; command?: undefined } | { command: string; url?: undefined };

export function replyTo(ticket: Ticket): Reply {
  const thread = ticket.threads[0] ?? '';
  const github = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(thread);
  if (ticket.source === 'github' && github) return { url: `https://github.com/${github[1]}/issues/${github[2]}` };
  const name = /^[\w./-]+$/.test(thread) ? thread : `'${thread.replaceAll("'", `'\\''`)}'`;
  return { command: `stoxastic ask --thread ${name} "your reply"` };
}

type ProofEvent = Extract<Traced, { kind: 'proof' }>;
const lastProof = (events: Traced[]) => events.findLast((event): event is ProofEvent => event.kind === 'proof');
/** The case a proof makes. A record from before the checks were kept holds none. */
const caseFor = (proof: ProofEvent) => caseOf({ ...proof, checks: proof.checks ?? [] });
const claimed = (ticket: Ticket) => ticket.reports.findLast((report) => report.kind !== 'progress')?.kind === 'ready';

/**
 * How a ticket stands for the person who decides on it.
 * proven: ready, and nothing rests on less than full evidence.
 * check: ready, with things left for the person to check.
 * unproven: ready, and nothing was proven: nothing changed, or nothing could be checked.
 * not-ready: it stands still until a person does something.
 * working: it is being worked on, or waits for an event.
 * settled: it ended without a result to decide on.
 */
export type Standing = 'proven' | 'check' | 'unproven' | 'not-ready' | 'working' | 'settled';

export function standingOf(ticket: Ticket, proof?: ProofEvent): Standing {
  const at = stage(ticket);
  if (at === 'paused' || at === 'needs-answer' || at === 'blocked' || at === 'failed') return 'not-ready';
  if (at === 'working' || at === 'queued' || at === 'idle') return 'working';
  if (!claimed(ticket) || ticket.end?.reason === 'stopped' || ticket.end?.reason === 'dropped') return 'settled';
  // What the person was told when it was accepted. Tickets from before that was kept are read from their trace.
  return ticket.result?.standing ?? (proof?.pass ? caseFor(proof).standing : 'unproven');
}

/**
 * Finished work with a change and no pull request. Nothing tells stoXastic
 * when a person has decided on it, so it waits for a decision until the person
 * says in the panel that it is taken.
 */
export function local(ticket: Ticket, changed: boolean): boolean {
  return ticket.end?.reason === 'completed' && ticket.prs.length === 0 && claimed(ticket) && changed;
}

const row = (ticket: Ticket) => ({
  id: ticket.id,
  title: ticket.title,
  stage: stage(ticket),
  end: ticket.end?.reason,
  endedAt: ticket.end?.at,
  tokens: tokens(ticket.usage),
  thread: ticket.threads[0] ?? '',
  /** The repository its thread is in, for work that came from one. */
  repo: /^([\w.-]+\/[\w.-]+)#\d+$/.exec(ticket.threads[0] ?? '')?.[1],
  createdAt: ticket.createdAt,
  /** The last thing it reported, for a person who only reads the list. */
  said: (claimed(ticket) && ticket.result?.summary) || ticket.reports.at(-1)?.summary,
});

/** The queue: what waits for a decision, what waits for an answer, and what is coming. */
export function overviewView(state: State, limits: Limits, at: Date, running: boolean, eventsOf: (id: string) => Traced[], changedOf: (id: string) => boolean, decided: ReadonlySet<string> = new Set()) {
  const { needs, working, idle, ended, unsent, today } = overview(state, limits, at);
  const newest = ended.toSorted((a, b) => (b.end?.at ?? '').localeCompare(a.end?.at ?? ''));
  const waiting = [...needs.filter(({ ticket }) => stage(ticket) === 'review').map(({ ticket }) => ticket), ...newest.filter((ticket) => !decided.has(ticket.id) && local(ticket, changedOf(ticket.id)))];
  const decide = waiting.map((ticket) => {
    const standing = standingOf(ticket, ticket.result?.standing ? undefined : lastProof(eventsOf(ticket.id)));
    return {
      ...row(ticket),
      standing,
      /** How many things are left for the person to check. */
      toCheck: ticket.result?.standing ? (ticket.result.toCheck ?? 0) : standing === 'check' ? caseFor(lastProof(eventsOf(ticket.id))!).toCheck.length : 0,
      prs: openPullRequests(ticket).map(({ url, number }) => ({ url, number })),
      /** True when nothing but the person can say the decision was taken. */
      local: ticket.state === 'ended',
    };
  });
  const live = working.map((ticket) => ({ ...row(ticket), now: ticket.running ? now(tell(ticket, eventsOf(ticket.id), running)) : undefined }));
  // The state counts a turn's tokens when it ends. Until then they come from the turn itself.
  const using = live.reduce((sum, ticket) => sum + (ticket.now?.spent ?? 0), 0);
  const earlier = newest.filter((ticket) => !waiting.includes(ticket));
  return {
    running,
    decide,
    answer: needs.filter(({ ticket }) => stage(ticket) !== 'review').map(({ ticket, label, text }) => ({ ...row(ticket), label, text })),
    coming: [...live.map((ticket) => ({ ...ticket, tokens: ticket.tokens + (ticket.now?.spent ?? 0) })), ...idle.map((ticket) => ({ ...row(ticket), now: undefined }))],
    earlier: earlier.slice(0, MOST_EARLIER).map(row),
    earlierCount: earlier.length,
    unsent,
    today: { ...today, used: today.used + using },
  };
}

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A point as the page shows it. Without `evidence`, nobody has judged it yet. */
type Shown = Omit<Case['points'][number], 'evidence'> & Partial<Pick<Case['points'][number], 'evidence'>>;

/** The verdict on a ticket, in one sentence. */
export function verdict(standing: Standing, ticket: Ticket, found?: Pick<Case, 'toCheck'>): string {
  const merged = ticket.end?.reason === 'merged' ? ' It was merged.' : ticket.end?.reason === 'closed' ? ' Its pull request was closed without merging.' : '';
  switch (standing) {
    case 'proven':
      return `Proven. Nothing is left for you to check.${merged}`;
    case 'check':
      return `Ready, with ${some(found?.toCheck.length ?? ticket.result?.toCheck ?? 0, 'thing')} to check yourself.${merged}`;
    case 'unproven':
      return `Ready, but stoXastic proved nothing about it.${merged}`;
    case 'not-ready':
      return `Not ready: ${need(ticket)?.label.toLowerCase() ?? 'it stands still'}.`;
    case 'working':
      return stage(ticket) === 'idle' ? 'Not ready yet: it waits for an event, such as a CI result.' : stage(ticket) === 'queued' ? 'Not ready yet: work is about to start.' : 'Not ready yet: it is being worked on.';
    case 'settled':
      return { stopped: 'Stopped before there was a result.', dropped: 'Dropped: the worker found nothing to do.', closed: 'Closed without a result.', merged: 'Merged.', completed: 'Ended without a result to decide on.' }[ticket.end?.reason ?? 'completed'];
  }
}

/** One ticket as a case: what was asked, how the result stands, the evidence, and the record of the work. */
export function ticketView(ticket: Ticket, limits: Limits, running: boolean, events: Traced[], changed: boolean, decided = false) {
  const shown = caseView(ticket, limits, running, events, changed);
  return { ...shown, decided, writeUp: writeUp(shown) };
}

function caseView(ticket: Ticket, limits: Limits, running: boolean, events: Traced[], changed: boolean) {
  const raw = turns(events);
  const story = tell(ticket, events, running).map((turn, index) => ({ ...turn, trouble: diagnose(raw[index] ?? []) }));
  const doing = now(story);
  const proof = lastProof(events);
  const standing = standingOf(ticket, proof);
  // While the work goes on, the last proof is of an earlier state of it, and judges nothing.
  const judged = proof && standing !== 'working' ? proof : undefined;
  const found = judged && caseFor(judged);
  const ready = standing === 'proven' || standing === 'check' || standing === 'unproven';
  const asked = ticket.inputs.filter(asks).map(({ kind, from, text, at }) => ({ kind, from, text, at }));
  const record = {
    turns: story.length,
    sentBack: events.filter((event) => event.kind === 'proof' && !event.pass).length,
    ms: story.reduce((sum, turn) => sum + (turn.ms ?? 0), 0),
    models: [...new Set(story.map((turn) => turn.model).filter((model) => model !== undefined))],
  };
  return {
    running,
    ...row(ticket),
    standing,
    verdict: verdict(standing, ticket, ready && judged?.pass ? found : undefined),
    /** What the worker said of its result, in its own words. */
    summary: ready ? (ticket.result?.summary ?? ticket.reports.findLast((report) => report.kind === 'ready')?.summary) : undefined,
    need: need(ticket),
    reply: replyTo(ticket),
    from: ticket.mandate.actor,
    createdAt: ticket.createdAt,
    prs: ticket.prs,
    /** True when nothing but the person can say the decision was taken. */
    local: local(ticket, changed),
    now: doing,
    // Against the limit, tokens count from when a person last restarted the work.
    budget: { used: usedBy(ticket) + (doing?.spent ?? 0), limit: limits.ticketTokens },
    asked,
    /** What was asked, point by point, each with how far the evidence for it goes once it was judged. */
    points: found?.points.length ? found.points.map((point): Shown => point) : active(ticket.points).map((point): Shown => point),
    /** The case, for work that passed its proof. */
    established: ready && judged?.pass ? found!.established : [],
    toCheck: ready && judged?.pass ? found!.toCheck : [],
    /** What each thing to check is about, in the same order. */
    about: ready && judged?.pass ? found!.about : [],
    /** Everything the last proof established, whether it passed or not. */
    proof: judged,
    record,
    story,
    changed,
  };
}

const quote = (text: string) => text.trim().split('\n').map((line) => `> ${line}`.trimEnd()).join('\n');
const HOW: Record<Case['points'][number]['evidence'], string> = {
  shown: 'shown by a test that fails without the change',
  read: 'confirmed by the reviewer reading the code',
  word: "the worker's word only",
  unconfirmed: 'the reviewer could not confirm it',
  unmet: 'not met',
};

/** The case as Markdown, to hand to somebody who was not there. */
function writeUp(shown: ReturnType<typeof caseView>): string {
  const out = [`# ${shown.id}: ${shown.title}`, '', `**${shown.verdict}**`];
  if (shown.summary) out.push('', shown.summary.trim());
  if (shown.need && shown.standing === 'not-ready') out.push('', shown.need.text.trim());
  for (const pr of shown.prs) out.push('', `Pull request: ${pr.url} (${pr.state})`);

  out.push('', '## What was asked', '', `${shown.from}:`, '', quote(shown.asked[0]?.text ?? shown.title));
  for (const later of shown.asked.slice(1)) out.push('', `${later.from}, later:`, '', quote(later.text));
  if (shown.points.length) out.push('', ...shown.points.map((point) => `- ${point.id}: ${point.text}${point.evidence ? ` _(${HOW[point.evidence]}${point.test ? `: ${point.test}` : ''})_` : ''}`));

  if (shown.toCheck.length) out.push('', '## Check yourself', '', ...shown.toCheck.map((item) => `- ${item}`));
  if (shown.established.length) out.push('', '## Established', '', ...shown.established.map((item) => `- ${item}`));

  const { proof } = shown;
  if (proof && !proof.pass) {
    out.push('', `## What the last check found (round ${proof.round})`, '');
    const before = out.length;
    for (const check of proof.checks ?? []) if (!check.ok && !check.before) out.push(`- \`${check.command}\` failed`);
    for (const found of proof.verdict?.findings ?? []) if (found.severity === 'must-fix') out.push(`- ${describeFinding(found)}`);
    for (const point of proof.points ?? []) if (point.met === 'no') out.push(`- ${point.id} is not met: ${point.why ?? point.text}`);
    for (const flag of proof.flags ?? []) if (flag.asked === false) out.push(`- ${flag.what} The request does not ask for it.`);
    if (proof.uncommitted?.length) out.push(`- Not committed: ${proof.uncommitted.join(', ')}`);
    // A leaked secret is in none of these, and older records hold only this list.
    if (out.length === before) out.push(...proof.failed.map((what) => `- ${what}`));
  }

  if (shown.record.turns) {
    const { turns: count, sentBack, ms, models } = shown.record;
    out.push('', '## Record', '', [some(count, 'turn'), sentBack ? `sent back ${sentBack === 1 ? 'once' : `${sentBack} times`}` : '', span(ms), `${compact(shown.tokens)} tokens`, ...models].filter(Boolean).join(', '));
  }
  return `${out.join('\n')}\n`;
}

/** What a ticket changed, in the parts a person reads it in, with what was found and flagged in it. */
export function changeView(diff: string | undefined, events: Traced[], tests: string[] = [], viewed: readonly string[] = []) {
  const proof = lastProof(events);
  const files = diff ? parse(diff) : [];
  const parts = Object.fromEntries(files.map((file) => [file.file, partOf(file.file, tests)]));
  const hashes = Object.fromEntries(files.map((file) => [file.file, hashOf(file)]));
  return { diff: diff ?? '', parts, hashes, viewed: files.filter((file) => viewed.includes(hashes[file.file]!)).map((file) => file.file), findings: proof?.verdict?.findings ?? [], flags: proof?.flags ?? [] };
}

/**
 * A name for one file's change, which changes when the change does. A person's
 * mark that they have looked at a file is kept under it, so a file that is
 * changed again has to be looked at again.
 */
function hashOf(file: ReturnType<typeof parse>[number]): string {
  const lines = [file.file, ...file.removed.map((line) => `-${line.line} ${line.text}`), ...file.added.map((line) => `+${line.line} ${line.text}`)];
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

export type OverviewView = ReturnType<typeof overviewView>;
export type TicketView = ReturnType<typeof ticketView>;
export type ChangeView = ReturnType<typeof changeView>;
