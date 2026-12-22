import type { StreamEvent } from "./stream";

export type Activity = "thinking" | "reading" | "searching" | "writing" | "computer" | "working";

export const MIN_SHOW_MS = 700;

const TOOL_PATTERNS: readonly (readonly [Activity, RegExp])[] = [
  ["computer", /(^|_)(computer|chrome|browser|desktop|screenshot)(_|$)|run_command|open_app|type_text|read_terminal|wake_pc|screen_recording/],
  ["searching", /search|grep|glob|recall|find|lookup|check_price/],
  ["writing", /(^|_)(write|edit|save|add|create|append|send|draft|make|delete|clear|done|change|remove|convert|schedule)(_|$)/],
  ["reading", /(^|_)(read|fetch|show|list|status|look|get|info|inbox|events|recap|weather)(_|$)/],
];

export function categoryForTool(name: string): Activity {
  const action = name.toLowerCase().replace(/^(?:[a-z0-9-]+__)+/, "");
  const found = TOOL_PATTERNS.find(([, pattern]) => pattern.test(action));
  return found ? found[0] : "working";
}

export class ActivityTracker {
  private turn = 0;
  private shown: Activity | null = null;
  private wanted: Activity | null = null;
  private shownAt = 0;
  private muted = false;

  begin(now: number): number {
    this.turn += 1;
    this.muted = false;
    this.request("thinking", now);
    return this.turn;
  }

  observe(turn: number, event: StreamEvent, now: number): void {
    if (turn !== this.turn) return;
    if (event.type === "tool") this.request(categoryForTool(event.name), now);
    else if (event.type === "text" || event.type === "done") this.request(null, now);
    else if (event.type === "error") this.clear();
  }

  finish(turn: number, now: number): void {
    if (turn === this.turn) this.request(null, now);
  }

  fail(turn: number): void {
    if (turn === this.turn) this.clear();
  }

  clear(): void {
    this.turn += 1;
    this.shown = null;
    this.wanted = null;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  current(now: number): Activity | null {
    const held = this.shown !== null && now - this.shownAt < MIN_SHOW_MS;
    if (this.wanted !== this.shown && !held) {
      this.shown = this.wanted;
      this.shownAt = now;
    }
    return this.muted ? null : this.shown;
  }

  private request(next: Activity | null, now: number): void {
    this.current(now);
    this.wanted = next;
    this.current(now);
  }
}

const HOSTS_REACHED_WITHOUT_INTERNET =
  /^(localhost|.+\.localhost|.+\.local|.+\.lan|[^.:]+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])(\.\d+){2}|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|169\.254(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[::1\]|\[f[cd][0-9a-f]{2}:.*\]|\[fe80:.*\])$/;

function mayAnswerOffline(address: string | undefined): boolean {
  if (!address || !URL.canParse(address)) return false;
  return HOSTS_REACHED_WITHOUT_INTERNET.test(new URL(address).hostname);
}

export function watchOffline(target: EventTarget, tracker: ActivityTracker, serverAddress: () => string | undefined): void {
  target.addEventListener("offline", () => {
    if (!mayAnswerOffline(serverAddress())) tracker.setMuted(true);
  });
  target.addEventListener("online", () => tracker.setMuted(false));
}

export async function* watchActivity<Event extends StreamEvent>(
  source: AsyncIterable<Event>,
  tracker: ActivityTracker,
  signal: AbortSignal,
  now: () => number = () => performance.now(),
): AsyncGenerator<Event> {
  if (signal.aborted) {
    yield* source;
    return;
  }
  const turn = tracker.begin(now());
  const cancel = (): void => tracker.fail(turn);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for await (const event of source) {
      tracker.observe(turn, event, now());
      yield event;
    }
  } catch (error) {
    tracker.fail(turn);
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    tracker.finish(turn, now());
  }
}
