import type { RoomConfig } from "../config";
import { JobBoard, type HelperView } from "./board";
import type { Feed } from "./feed";

export const ACTIVE_POLL_MS = 2000;
export const IDLE_POLL_MS = 5000;
export const STARTING_POLL_MS = 1000;
export const FAILURES_BEFORE_CLEARING = 3;

export interface WatcherDeps {
  config(): RoomConfig | null;
  settled(): Promise<void>;
  watching(): boolean;
  fetchJobs(config: RoomConfig): Promise<Feed>;
  show(view: HelperView | null): void;
  now(): number;
}

function connectionOf(config: RoomConfig): string {
  return JSON.stringify([config.baseUrl, config.apiKey, config.plain ?? false]);
}

export class JobWatcher {
  private readonly board = new JobBoard();
  private enabled = false;
  private run = 0;
  private connection = "";
  private unsupported = false;
  private failures = 0;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: WatcherDeps) {}

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) return this.wake();
    this.halt();
    this.forget();
  }

  wake(): void {
    this.halt();
    if (this.enabled) void this.poll(this.run);
  }

  private halt(): void {
    this.run += 1;
    clearTimeout(this.pollTimer);
    clearTimeout(this.expiryTimer);
  }

  private forget(): void {
    this.board.clear();
    this.failures = 0;
    this.unsupported = false;
    this.deps.show(null);
  }

  private async poll(run: number): Promise<void> {
    await this.deps.settled();
    if (run !== this.run || !this.deps.watching()) return this.schedule(run, IDLE_POLL_MS);
    const config = this.deps.config();
    if (!config) {
      this.forget();
      return this.schedule(run, STARTING_POLL_MS);
    }
    const connection = connectionOf(config);
    if (connection !== this.connection) {
      this.connection = connection;
      this.forget();
    }
    if (config.plain || this.unsupported) return this.schedule(run, IDLE_POLL_MS);
    const feed = await this.deps.fetchJobs(config);
    if (run !== this.run) return;
    this.take(feed);
    this.schedule(run, this.render() ? ACTIVE_POLL_MS : IDLE_POLL_MS);
  }

  private take(feed: Feed): void {
    if (feed.kind === "jobs") {
      this.failures = 0;
      this.board.update(feed.jobs, this.deps.now());
      return;
    }
    if (feed.kind === "absent") {
      this.unsupported = true;
      this.board.clear();
      return;
    }
    this.failures += 1;
    if (this.failures >= FAILURES_BEFORE_CLEARING) this.board.clear();
  }

  private render(): boolean {
    clearTimeout(this.expiryTimer);
    const now = this.deps.now();
    const view = this.board.view(now);
    this.deps.show(view);
    const expiry = this.board.nextExpiry(now);
    if (expiry !== null) this.expiryTimer = setTimeout(() => this.render(), expiry - now);
    return view !== null;
  }

  private schedule(run: number, delay: number): void {
    if (run !== this.run) return;
    this.pollTimer = setTimeout(() => void this.poll(run), delay);
  }
}
