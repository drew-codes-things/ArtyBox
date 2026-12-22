import { VRMHumanBoneName } from "@pixiv/three-vrm";
import type { ItemAttach, Vector3Tuple } from "../addons/manifest";
import type { VisibilityRules } from "../addons/outfit";
import type { LightRole } from "../scenes/kit";
import { cleanSettings, type OutputSettings } from "./settings.ts";

export const SCENE_VERSION = 1;
export const STREAM_ROUTE = "__stream/";
export const STALE_AFTER_MS = 1500;
export const MAX_CAPTION_CHARS = 600;
export const MAX_ITEMS = 16;
export const MAX_EXPRESSIONS = 512;
export const MAX_RULE_NAMES = 2000;
export const MAX_NAME_CHARS = 256;
export const ASSET_ID = /^[a-z0-9-]{1,64}$/;
export const BONE_NAMES: readonly string[] = Object.values(VRMHumanBoneName);
const MAX_OFFSET = 100;
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);
export const LIGHT_ROLES: readonly LightRole[] = ["fill", "key", "rim"];

export type Quaternion4 = [number, number, number, number];

export interface Pose {
  bones: Record<string, Quaternion4>;
  hips: Vector3Tuple;
  expressions: Record<string, number>;
  waving: boolean;
}

export interface StreamLight {
  color: Vector3Tuple;
  intensity: number;
  position: Vector3Tuple;
}

export type StreamLights = Partial<Record<LightRole, StreamLight>>;

export interface SceneItem {
  asset: string;
  attach: ItemAttach;
}

export interface LiveScene extends Pose {
  v: typeof SCENE_VERSION;
  visible: true;
  model: string;
  rules: VisibilityRules | null;
  items: SceneItem[];
  caption: string;
  settings: OutputSettings;
  lights?: StreamLights;
}

export type Scene = LiveScene | { v: typeof SCENE_VERSION; visible: false };

export const HIDDEN_SCENE: Scene = Object.freeze({ v: SCENE_VERSION, visible: false });

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_NAME_CHARS && !RESERVED_NAMES.has(value);
}

function isAsset(value: unknown): value is string {
  return typeof value === "string" && ASSET_ID.test(value);
}

function numbers<Tuple extends number[]>(value: unknown, length: Tuple["length"]): Tuple | null {
  if (!Array.isArray(value) || value.length !== length) return null;
  return value.every((part) => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= MAX_OFFSET) ? (value as Tuple) : null;
}

function parseBones(raw: unknown): Record<string, Quaternion4> | null {
  if (!isRecord(raw)) return null;
  const bones: Record<string, Quaternion4> = {};
  for (const [name, value] of Object.entries(raw)) {
    const rotation = numbers<Quaternion4>(value, 4);
    if (!BONE_NAMES.includes(name) || !rotation) return null;
    bones[name] = rotation;
  }
  return bones;
}

function parseExpressions(raw: unknown): Record<string, number> | null {
  if (!isRecord(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length > MAX_EXPRESSIONS) return null;
  const expressions: Record<string, number> = {};
  for (const [name, value] of entries) {
    if (!isName(name) || typeof value !== "number" || !Number.isFinite(value)) return null;
    expressions[name] = Math.min(1, Math.max(0, value));
  }
  return expressions;
}

function parseNames(raw: unknown): string[] | null {
  return Array.isArray(raw) && raw.length <= MAX_RULE_NAMES && raw.every(isName) ? [...raw] : null;
}

function parseRules(raw: unknown): VisibilityRules | null | undefined {
  if (raw === null) return null;
  if (!isRecord(raw) || typeof raw.matchNodeNames !== "boolean") return undefined;
  const showMeshes = parseNames(raw.showMeshes);
  const hideMeshes = parseNames(raw.hideMeshes);
  const showMaterials = parseNames(raw.showMaterials);
  const hideMaterials = parseNames(raw.hideMaterials);
  if (!showMeshes || !hideMeshes || !showMaterials || !hideMaterials) return undefined;
  return { showMeshes, hideMeshes, showMaterials, hideMaterials, matchNodeNames: raw.matchNodeNames };
}

function parseItem(raw: unknown): SceneItem | null {
  if (!isRecord(raw) || !isAsset(raw.asset) || !isRecord(raw.attach)) return null;
  const { bone, scale } = raw.attach;
  const position = numbers<Vector3Tuple>(raw.attach.position, 3);
  const rotation = numbers<Vector3Tuple>(raw.attach.rotation, 3);
  if (typeof bone !== "string" || !BONE_NAMES.includes(bone) || !position || !rotation) return null;
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0 || scale > MAX_OFFSET) return null;
  return { asset: raw.asset, attach: { bone, position, rotation, scale } };
}

function parseItems(raw: unknown): SceneItem[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) return null;
  const items = raw.map(parseItem);
  return items.every((item) => item !== null) ? items : null;
}

function parseLight(raw: unknown): StreamLight | null {
  if (!isRecord(raw)) return null;
  const color = numbers<Vector3Tuple>(raw.color, 3);
  const position = numbers<Vector3Tuple>(raw.position, 3);
  const { intensity } = raw;
  if (!color || !position || typeof intensity !== "number" || !Number.isFinite(intensity) || intensity < 0 || intensity > MAX_OFFSET) return null;
  return { color, intensity, position };
}

function parseLights(raw: unknown): StreamLights | null | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) return null;
  const lights: StreamLights = {};
  for (const role of LIGHT_ROLES) {
    if (raw[role] === undefined) continue;
    const light = parseLight(raw[role]);
    if (!light) return null;
    lights[role] = light;
  }
  return lights;
}

export function parseScene(raw: unknown): Scene | null {
  if (!isRecord(raw) || raw.v !== SCENE_VERSION) return null;
  if (raw.visible === false) return HIDDEN_SCENE;
  if (raw.visible !== true || !isAsset(raw.model)) return null;
  if (typeof raw.caption !== "string" || raw.caption.length > MAX_CAPTION_CHARS || typeof raw.waving !== "boolean") return null;
  const bones = parseBones(raw.bones);
  const hips = numbers<Vector3Tuple>(raw.hips, 3);
  const expressions = parseExpressions(raw.expressions);
  const rules = parseRules(raw.rules);
  const items = parseItems(raw.items);
  const lights = parseLights(raw.lights);
  if (!bones || !hips || !expressions || rules === undefined || !items || lights === null) return null;
  return {
    v: SCENE_VERSION,
    visible: true,
    model: raw.model,
    rules,
    items,
    bones,
    hips,
    expressions,
    waving: raw.waving,
    caption: raw.caption,
    settings: cleanSettings(raw.settings),
    ...(lights && { lights }),
  };
}

export function assetsOf(scene: Scene): string[] {
  return scene.visible ? [scene.model, ...scene.items.map((item) => item.asset)] : [];
}
