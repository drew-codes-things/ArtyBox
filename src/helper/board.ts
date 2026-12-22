import type { Job, JobState } from "./feed";

export const LINGER_MS = 8000;
export const REMEMBERED_JOBS = 500;

export type Mood = "thinking" | "happy" | "worried" | "surprised";

export interface HelperView {
  mood: Mood;
  bubbles: string[];
  waiting: number;
  jobs: string[];
}

export const PHRASES = {
  running: "Working on it",
  resumed: "Thanks, carrying on",
  done: "All done",
  failed: "That one hit a problem",
  question: "I have a question. Answer it where you started this job",
  approval: "I need your OK. Approve it where you started this job",
} as const;

const MOODS: Record<JobState, Mood> = { running: "thinking", done: "happy", failed: "worried", question: "surprised", approval: "surprised" };
const URGENCY: readonly JobState[] = ["approval", "question", "failed", "done", "running"];
const SETTLED: readonly JobState[] = ["done", "failed"];
const WAITING: readonly JobState[] = ["question", "approval"];
const ANNOUNCED: readonly JobState[] = ["approval", ...SETTLED];
const NEVER_SHOWN = Number.NEGATIVE_INFINITY;

interface Entry extends Job {
  since: number;
  resumed: boolean;
}

function isSettled(state: JobState | undefined): boolean {
  return state !== undefined && SETTLED.includes(state);
}

function isVisible(entry: Entry, now: number): boolean {
  return !isSettled(entry.state) || now - entry.since < LINGER_MS;
}

function phraseFor(entry: Entry): string {
  return entry.resumed ? PHRASES.resumed : PHRASES[entry.state];
}

function describe(entry: Entry): string {
  return `${entry.title}: ${phraseFor(entry)}`;
}

function summarise(entries: readonly Entry[]): string {
  const count = (states: readonly JobState[]) => entries.filter((entry) => states.includes(entry.state)).length;
  const groups: [number, string][] = [
    [count(WAITING), "waiting for you"],
    [count(["failed"]), "with a problem"],
    [count(["done"]), "done"],
    [count(["running"]), "running"],
  ];
  const parts = groups.filter(([total]) => total > 0).map(([total, label]) => `${total} ${label}`);
  return `${entries.length} jobs: ${parts.join(", ")}`;
}

export class JobBoard {
  private readonly entries = new Map<string, Entry>();
  private readonly told = new Map<string, JobState>();
  private primed = false;

  clear(): void {
    this.drop();
    this.told.clear();
    this.primed = false;
  }

  drop(): void {
    this.entries.clear();
  }

  update(jobs: readonly Job[], now: number): string {
    const listed = new Set(jobs.map((job) => job.id));
    for (const [id, entry] of this.entries) {
      const lingering = isSettled(entry.state) && isVisible(entry, now);
      if (!listed.has(id) && !lingering) this.entries.delete(id);
    }
    const news: string[] = [];
    for (const job of jobs) {
      const entry = this.advance(job, this.entries.get(job.id), now);
      this.entries.set(job.id, entry);
      if (this.tell(entry)) news.push(`${describe(entry)}.`);
    }
    this.primed = true;
    return news.join(" ");
  }

  view(now: number): HelperView | null {
    const shown = this.visible(now);
    if (shown.length === 0) return null;
    const focus = shown.sort((a, b) => URGENCY.indexOf(a.state) - URGENCY.indexOf(b.state) || b.since - a.since)[0];
    const phrase = phraseFor(focus);
    const single = shown.length === 1;
    const bubbles = single ? [focus.title, phrase] : [summarise(shown), describe(focus)];
    const waiting = shown.filter((entry) => WAITING.includes(entry.state)).length;
    return { mood: MOODS[focus.state], bubbles, waiting, jobs: shown.map(describe) };
  }

  nextExpiry(now: number): number | null {
    const expiries = this.visible(now)
      .filter((entry) => isSettled(entry.state))
      .map((entry) => entry.since + LINGER_MS);
    return expiries.length > 0 ? Math.min(...expiries) : null;
  }

  private visible(now: number): Entry[] {
    return [...this.entries.values()].filter((entry) => isVisible(entry, now));
  }

  private advance(job: Job, known: Entry | undefined, now: number): Entry {
    if (known?.state === job.state) return { ...known, title: job.title };
    const stale = !known && isSettled(job.state) && (!this.primed || isSettled(this.told.get(job.id)));
    const resumed = job.state === "running" && known !== undefined && WAITING.includes(known.state);
    return { ...job, since: stale ? NEVER_SHOWN : now, resumed };
  }

  private tell({ id, state, since }: Entry): boolean {
    const before = this.told.get(id);
    this.told.delete(id);
    if (!ANNOUNCED.includes(state)) return false;
    this.told.set(id, state);
    if (this.told.size > REMEMBERED_JOBS) this.told.delete(this.told.keys().next().value as string);
    return before !== state && since !== NEVER_SHOWN;
  }
}
