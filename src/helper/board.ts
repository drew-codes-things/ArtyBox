import type { Job, JobState } from "./feed";

export const LINGER_MS = 8000;

export type Mood = "thinking" | "happy" | "worried" | "surprised";

export interface HelperView {
  mood: Mood;
  bubbles: string[];
  announcement: string;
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
const NEVER_SHOWN = Number.NEGATIVE_INFINITY;

interface Entry extends Job {
  since: number;
  resumed: boolean;
}

function isSettled(state: JobState): boolean {
  return SETTLED.includes(state);
}

function isVisible(entry: Entry, now: number): boolean {
  return !isSettled(entry.state) || now - entry.since < LINGER_MS;
}

function phraseFor(entry: Entry): string {
  return entry.resumed ? PHRASES.resumed : PHRASES[entry.state];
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
  private primed = false;

  clear(): void {
    this.entries.clear();
    this.primed = false;
  }

  update(jobs: readonly Job[], now: number): void {
    const listed = new Set(jobs.map((job) => job.id));
    for (const [id, entry] of this.entries) {
      const lingering = isSettled(entry.state) && isVisible(entry, now);
      if (!listed.has(id) && !lingering) this.entries.delete(id);
    }
    for (const job of jobs) this.entries.set(job.id, this.advance(job, this.entries.get(job.id), now));
    this.primed = true;
  }

  view(now: number): HelperView | null {
    const shown = this.visible(now);
    if (shown.length === 0) return null;
    const focus = shown.sort((a, b) => URGENCY.indexOf(a.state) - URGENCY.indexOf(b.state) || b.since - a.since)[0];
    const phrase = phraseFor(focus);
    const single = shown.length === 1;
    const bubbles = single ? [focus.title, phrase] : [summarise(shown), `${focus.title}: ${phrase}`];
    const announcement = single ? `${focus.title}: ${phrase}.` : `${bubbles[0]}. ${bubbles[1]}.`;
    return { mood: MOODS[focus.state], bubbles, announcement };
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
    const stale = !known && !this.primed && isSettled(job.state);
    const resumed = job.state === "running" && known !== undefined && WAITING.includes(known.state);
    return { ...job, since: stale ? NEVER_SHOWN : now, resumed };
  }
}
