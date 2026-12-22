import type { RoomConfig } from "../config";
import { JobBoard, type HelperView } from "./board";
import type { Feed } from "./feed";

export const ACTIVE_POLL_MS = 2000;
export const IDLE_POLL_MS = 5000;
export const STARTING_POLL_MS = 1000;
export const MAX_RETRY_MS = 300000;
export const FAILURES_BEFORE_CLEARING = 3;

export interface WatcherDeps {
  config(): RoomConfig | null;
  settled(): Promise<void>;
  watching(): boolean;
  fetchJobs(config: RoomConfig, stop: AbortSignal): Promise<Feed>;
  show(view: HelperView | null): void;
  announce(news: string): void;
  now(): number;
}

function connectionOf(config: RoomConfig | null): string {
  return config ? JSON.stringify([config.baseUrl, config.apiKey, config.accessHeaders ?? {}, config.plain ?? false]) : "";
}

export class JobWatcher {
  private readonly board = new JobBoard();
  private enabled = false;
  private run = 0;
  private connection = "";
  private unsupported = false;
  private away = false;
  private failures = 0;
  private request: AbortController | undefined;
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

  pause(): void {
    this.halt();
    this.away = true;
    this.deps.show(null);
  }

  reconnect(): void {
    this.halt();
    this.forget();
    this.wake();
  }

  private halt(): void {
    this.run += 1;
    this.request?.abort();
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
    if (run !== this.run) return;
    if (!this.deps.watching()) return this.schedule(run, IDLE_POLL_MS);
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
    this.request = new AbortController();
    const feed = await this.deps.fetchJobs(config, this.request.signal);
    if (run !== this.run) return;
    if (connectionOf(this.deps.config()) !== connection) return this.schedule(run, 0);
    const news = this.take(feed);
    const shown = this.render();
    if (news) this.deps.announce(news);
    this.schedule(run, shown ? ACTIVE_POLL_MS : this.quietDelay());
  }

  private take(feed: Feed): string {
    if (feed.kind === "jobs") {
      this.failures = 0;
      this.away = false;
      return this.board.update(feed.jobs, this.deps.now());
    }
    if (feed.kind === "absent") {
      this.unsupported = true;
      this.board.drop();
      return "";
    }
    this.failures += 1;
    if (this.failures >= FAILURES_BEFORE_CLEARING) this.board.drop();
    return "";
  }

  private quietDelay(): number {
    return Math.min(IDLE_POLL_MS * 2 ** Math.max(0, this.failures - 1), MAX_RETRY_MS);
  }

  private render(): boolean {
    clearTimeout(this.expiryTimer);
    const now = this.deps.now();
    const view = this.away ? null : this.board.view(now);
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
