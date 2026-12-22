import type { ItemAttach } from "../addons/manifest";
import type { VisibilityRules } from "../addons/outfit";
import { HIDDEN_SCENE, MAX_ITEMS, SCENE_VERSION, STREAM_ROUTE, type Pose, type Scene, type StreamLights } from "./message.ts";
import type { OutputSettings } from "./settings";

export const PUBLISHER_HEADER = "x-artybox-publisher";
export const SEND_EVERY_MS = 30;
export const IDLE_EVERY_MS = 500;
const MAX_FAILURES = 20;
const CONFLICT = 409;

export interface Look {
  model: string | Blob;
  rules: VisibilityRules | null;
  items: { blob: Blob; attach: ItemAttach }[];
}

export interface Snapshot {
  look: Look;
  pose(): Pose;
  caption: string;
  settings: OutputSettings;
  lights?: StreamLights;
}

export type LostReason = "replaced" | "unreachable";

export interface PublisherDeps {
  fetch(url: string, init?: RequestInit): Promise<Response>;
  base: string;
  id: string;
  now(): number;
  onLost(reason: LostReason): void;
  onViewers(count: number): void;
  onAssetProblem(message: string): void;
}

export class Publisher {
  private sequence = 0;
  private busy = false;
  private sentAt = -Infinity;
  private failures = 0;
  private viewers = 0;
  private closed = false;
  private assetCount = 0;
  private readonly blobIds = new WeakMap<Blob, string>();
  private readonly urlIds = new Map<string, string>();
  private readonly sources = new Map<string, string | Blob>();
  private readonly uploading = new Set<string>();

  constructor(private readonly deps: PublisherDeps) {}

  async claim(): Promise<boolean> {
    try {
      const response = await this.request("claim", { method: "POST" });
      return response.ok && (response.headers.get("content-type") ?? "").includes("json");
    } catch {
      return false;
    }
  }

  publish(snapshot: Snapshot | null): void {
    if (this.closed || this.busy) return;
    const wanted = snapshot !== null && this.viewers > 0;
    const gap = wanted ? SEND_EVERY_MS : IDLE_EVERY_MS;
    if (this.deps.now() - this.sentAt < gap) return;
    this.busy = true;
    void this.send(wanted ? this.sceneFrom(snapshot) : HIDDEN_SCENE).finally(() => {
      this.busy = false;
    });
  }

  hideNow(): Promise<void> {
    return this.closed ? Promise.resolve() : this.send(HIDDEN_SCENE);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    const hidden = this.send(HIDDEN_SCENE);
    this.closed = true;
    await hidden;
    try {
      await this.request("release", { method: "POST", keepalive: true });
    } catch {
      return;
    }
  }

  private sceneFrom({ look, pose, caption, settings, lights }: Snapshot): Scene {
    this.sources.clear();
    return {
      v: SCENE_VERSION,
      visible: true,
      model: this.idFor(look.model),
      rules: look.rules,
      items: look.items.slice(0, MAX_ITEMS).map((item) => ({ asset: this.idFor(item.blob), attach: item.attach })),
      ...pose(),
      caption,
      settings,
      lights,
    };
  }

  private idFor(source: string | Blob): string {
    const id = (typeof source === "string" ? this.urlIds.get(source) : this.blobIds.get(source)) ?? `${this.deps.id}-${++this.assetCount}`;
    if (typeof source === "string") this.urlIds.set(source, id);
    else this.blobIds.set(source, id);
    this.sources.set(id, source);
    return id;
  }

  private request(path: string, init: RequestInit): Promise<Response> {
    const headers = { ...init.headers, [PUBLISHER_HEADER]: this.deps.id };
    return this.deps.fetch(`${this.deps.base}${STREAM_ROUTE}${path}`, { ...init, headers, cache: "no-store" });
  }

  private async send(scene: Scene): Promise<void> {
    this.sentAt = this.deps.now();
    this.sequence += 1;
    const body = JSON.stringify({ seq: this.sequence, scene });
    try {
      const response = await this.request("frame", { method: "POST", body, keepalive: !scene.visible });
      if (response.status === CONFLICT) return this.lose("replaced");
      if (!response.ok) return this.countFailure();
      const answer = (await response.json()) as { viewers: number; missing: string[] };
      this.failures = 0;
      this.viewers = answer.viewers;
      this.deps.onViewers(answer.viewers);
      for (const id of answer.missing) void this.upload(id);
    } catch {
      this.countFailure();
    }
  }

  private countFailure(): void {
    this.failures += 1;
    if (this.failures >= MAX_FAILURES) this.lose("unreachable");
  }

  private lose(reason: LostReason): void {
    if (this.closed) return;
    this.closed = true;
    this.deps.onLost(reason);
  }

  private async upload(id: string): Promise<void> {
    const source = this.sources.get(id);
    if (source === undefined || this.uploading.has(id) || this.closed) return;
    this.uploading.add(id);
    try {
      let blob: Blob;
      if (typeof source === "string") {
        const found = await this.deps.fetch(source);
        if (!found.ok) throw new Error(`HTTP ${found.status}`);
        blob = await found.blob();
      } else blob = source;
      const response = await this.request(`asset/${id}`, { method: "PUT", body: blob });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.uploading.delete(id);
    } catch (error) {
      this.deps.onAssetProblem(`The character could not be copied to the output view: ${(error as Error).message}`);
    }
  }
}
