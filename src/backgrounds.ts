import * as THREE from "three";
import { buildBeach } from "./scenes/beach";
import { buildChapel } from "./scenes/chapel";
import { buildCosy } from "./scenes/cosy";
import { buildForest } from "./scenes/forest";
import { Ledger, type BackgroundFrame, type BackgroundScene, type SceneBuilder } from "./scenes/kit";
import { buildNeon } from "./scenes/neon";
import { buildStarry } from "./scenes/starry";

export type { BackgroundFrame } from "./scenes/kit";

export const BACKGROUNDS = [
  { id: "starry", label: "Starry night", build: buildStarry },
  { id: "cosy", label: "Cosy room", build: buildCosy },
  { id: "neon", label: "Neon rooftop", build: buildNeon },
  { id: "forest", label: "Forest at dusk", build: buildForest },
  { id: "beach", label: "Beach sunset", build: buildBeach },
  { id: "chapel", label: "Goth chapel", build: buildChapel },
] as const satisfies readonly { id: string; label: string; build: SceneBuilder }[];

export type BackgroundId = (typeof BACKGROUNDS)[number]["id"];

export const DEFAULT_BACKGROUND: BackgroundId = "starry";

export function isBackgroundId(value: string | null): value is BackgroundId {
  return BACKGROUNDS.some((entry) => entry.id === value);
}

export function parseBackground(stored: string | null): BackgroundId {
  return isBackgroundId(stored) ? stored : DEFAULT_BACKGROUND;
}

export interface BackgroundEntry {
  readonly id: BackgroundId;
  readonly label: string;
  readonly build: SceneBuilder;
}

export interface AppliedBackground {
  id: BackgroundId;
  clearColor: number;
  failure: Error | null;
  defaultAlsoFailed: boolean;
}

const FOG_MIN_SPAN = 8;

function labelFor(id: BackgroundId): string {
  return BACKGROUNDS.find((entry) => entry.id === id)?.label ?? id;
}

export function failureNotice(requested: BackgroundId, applied: BackgroundId, defaultAlsoFailed = false): string {
  const base = `The ${labelFor(requested)} background could not be drawn. Showing ${labelFor(applied)} instead.`;
  return defaultAlsoFailed ? `${base} The default scene also failed.` : base;
}

export class BackgroundHost {
  private current: BackgroundScene | null = null;
  private currentClearColor = 0;
  private fogFloor = 0;
  private pendingLedgers: Ledger[] = [];
  private currentDrawn = false;
  private currentId: BackgroundId | null = null;
  private currentLedger = new Ledger();
  private stillApplied = false;
  private hidden = false;
  private fog: THREE.Fog | null = null;
  private hiddenScenery: THREE.Object3D[] | null = null;

  constructor(private readonly scene: THREE.Scene, private readonly entries: readonly BackgroundEntry[] = BACKGROUNDS) {}

  get id(): BackgroundId | null {
    return this.currentId;
  }

  get ledger(): Ledger {
    return this.currentLedger;
  }

  get clearColor(): number {
    return this.currentClearColor;
  }

  setFogFloor(distance: number): void {
    this.fogFloor = distance;
    this.fitFog();
  }

  get queuedCount(): number {
    return this.pendingLedgers.length;
  }

  afterRender(): void {
    this.releaseQueued();
    this.currentDrawn = this.current !== null;
  }

  select(id: BackgroundId): number {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (!entry) throw new Error(`Unknown background ${id}`);
    const ledger = new Ledger();
    let next: BackgroundScene;
    try {
      next = entry.build(ledger);
    } catch (error) {
      ledger.disposeAll();
      throw error;
    }
    this.clear();
    this.current = next;
    this.currentId = id;
    this.currentLedger = ledger;
    this.currentDrawn = false;
    this.currentClearColor = next.clearColor;
    this.stillApplied = false;
    this.scene.add(next.group);
    this.fog = next.fog ? new THREE.Fog(next.fog.color, next.fog.near, next.fog.far) : null;
    this.applyVisibility();
    this.fitFog();
    return next.clearColor;
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.applyVisibility();
  }

  setSceneryHidden(hidden: boolean): void {
    if (hidden && !this.hiddenScenery && this.current) {
      this.hiddenScenery = this.current.group.children.filter((child) => child.visible && !(child as THREE.Light).isLight);
      for (const object of this.hiddenScenery) object.visible = false;
    } else if (!hidden && this.hiddenScenery) {
      for (const object of this.hiddenScenery) object.visible = true;
      this.hiddenScenery = null;
    }
    this.applyVisibility();
  }

  update(frame: BackgroundFrame): void {
    if (frame.reduced) {
      if (this.stillApplied) return;
      this.stillApplied = true;
    } else {
      this.stillApplied = false;
    }
    this.current?.update(frame);
  }

  dispose(): void {
    this.clear();
    this.releaseQueued();
  }

  private releaseQueued(): void {
    for (const ledger of this.pendingLedgers) ledger.disposeAll();
    this.pendingLedgers = [];
  }

  private applyVisibility(): void {
    if (this.current) this.current.group.visible = !this.hidden;
    this.scene.fog = this.hidden || this.hiddenScenery ? null : this.fog;
  }

  private fitFog(): void {
    const fog = this.fog;
    const spec = this.current?.fog;
    if (!fog || !spec) return;
    fog.near = Math.max(spec.near, this.fogFloor);
    fog.far = Math.max(spec.far, fog.near + FOG_MIN_SPAN);
  }

  private clear(): void {
    this.setSceneryHidden(false);
    if (this.current) this.scene.remove(this.current.group);
    this.scene.fog = null;
    this.fog = null;
    this.releaseQueued();
    if (this.current && this.currentDrawn) this.pendingLedgers.push(this.currentLedger);
    else if (this.current) this.currentLedger.disposeAll();
    this.current = null;
    this.currentId = null;
  }
}

function keepCurrentOrThrow(host: BackgroundHost, failure: Error, defaultAlsoFailed: boolean): AppliedBackground {
  if (host.id === null) throw failure;
  return { id: host.id, clearColor: host.clearColor, failure, defaultAlsoFailed };
}

export function applyBackground(host: BackgroundHost, id: BackgroundId): AppliedBackground {
  try {
    return { id, clearColor: host.select(id), failure: null, defaultAlsoFailed: false };
  } catch (error) {
    const failure = error as Error;
    console.error(`The ${labelFor(id)} background failed to build: ${failure.stack ?? failure.message}`);
    if (id === DEFAULT_BACKGROUND) return keepCurrentOrThrow(host, failure, false);
    try {
      return { id: DEFAULT_BACKGROUND, clearColor: host.select(DEFAULT_BACKGROUND), failure, defaultAlsoFailed: false };
    } catch (fallbackError) {
      console.error(`The default background ${labelFor(DEFAULT_BACKGROUND)} also failed to build: ${(fallbackError as Error).message}`);
      return keepCurrentOrThrow(host, failure, true);
    }
  }
}
