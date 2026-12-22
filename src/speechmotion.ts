export const MOTION_BONES = [
  "spine", "chest", "neck", "head",
  "leftShoulder", "rightShoulder", "leftUpperArm", "rightUpperArm", "leftLowerArm", "rightLowerArm",
] as const;

export type MotionBone = (typeof MOTION_BONES)[number];
export type BodyMotionLevel = "off" | "gentle" | "normal" | "lively";

export const BODY_MOTION_STRENGTH: Record<BodyMotionLevel, number> = { off: 0, gentle: 0.5, normal: 1, lively: 1.5 };

export function parseBodyMotion(value: string | null): BodyMotionLevel {
  return value !== null && Object.hasOwn(BODY_MOTION_STRENGTH, value) ? (value as BodyMotionLevel) : "normal";
}

const AXES = ["x", "y", "z"] as const;
export const MOTION_SLOTS = MOTION_BONES.length * AXES.length;

export function motionSlot(bone: MotionBone, axis: (typeof AXES)[number]): number {
  return MOTION_BONES.indexOf(bone) * AXES.length + AXES.indexOf(axis);
}

type Range = readonly [number, number];
type Ranges = readonly [Range, Range, Range];

const STILL: Range = [0, 0];

function either(limit: number): Range {
  return [-limit, limit];
}

const BONE_LIMITS: Record<MotionBone, Ranges> = {
  spine: [either(0.035), either(0.025), either(0.02)],
  chest: [either(0.045), either(0.05), either(0.025)],
  neck: [either(0.05), either(0.04), either(0.04)],
  head: [either(0.14), either(0.12), either(0.11)],
  leftShoulder: [STILL, STILL, [0, 0.09]],
  rightShoulder: [STILL, STILL, [-0.09, 0]],
  leftUpperArm: [[-0.22, 0], STILL, [0, 0.16]],
  rightUpperArm: [[-0.22, 0], STILL, [-0.16, 0]],
  leftLowerArm: [STILL, [-0.5, 0], STILL],
  rightLowerArm: [STILL, [0, 0.5], STILL],
};

export const MOTION_LIMITS: readonly Range[] = MOTION_BONES.flatMap((bone) => [...BONE_LIMITS[bone]]);

type Wave = "once" | "twice" | "shake";

interface Move {
  readonly name: string;
  readonly wave: Wave;
  readonly values: Float32Array;
}

type Part = readonly [MotionBone, number, number, number];

function mirroredBone(bone: MotionBone): MotionBone {
  if (bone.startsWith("left")) return bone.replace("left", "right") as MotionBone;
  if (bone.startsWith("right")) return bone.replace("right", "left") as MotionBone;
  return bone;
}

function build(name: string, mirrored: boolean, parts: readonly Part[], wave: Wave): Move {
  const values = new Float32Array(MOTION_SLOTS);
  for (const [bone, x, y, z] of parts) {
    const at = MOTION_BONES.indexOf(mirrored ? mirroredBone(bone) : bone) * AXES.length;
    values[at] = x;
    values[at + 1] = mirrored ? -y : y;
    values[at + 2] = mirrored ? -z : z;
  }
  return { name, wave, values };
}

function bothSides(name: string, parts: readonly Part[], wave: Wave = "once"): [Move, Move] {
  return [build(name, false, parts, wave), build(name, true, parts, wave)];
}

const BEATS: readonly (readonly [Move, Move])[] = [
  bothSides("lift", [["rightUpperArm", -0.14, 0, -0.08], ["rightLowerArm", 0, 0.36, 0], ["chest", 0, 0.018, 0], ["head", 0.03, 0, 0]]),
  bothSides("open", [
    ["rightUpperArm", -0.07, 0, -0.11], ["rightLowerArm", 0, 0.24, 0],
    ["leftUpperArm", -0.07, 0, 0.11], ["leftLowerArm", 0, -0.24, 0],
    ["chest", -0.022, 0, 0],
  ]),
  bothSides("lean", [["spine", 0.022, 0, 0], ["chest", 0.022, 0, 0], ["head", 0.035, 0, 0.012], ["rightLowerArm", 0, 0.14, 0], ["rightUpperArm", -0.04, 0, -0.04]]),
  bothSides("turn", [["spine", 0, 0.016, 0], ["chest", 0, 0.034, 0], ["head", 0, 0.02, 0.035], ["rightLowerArm", 0, 0.16, 0], ["rightUpperArm", -0.03, 0, -0.04]]),
  bothSides("shrug", [
    ["rightShoulder", 0, 0, -0.065], ["leftShoulder", 0, 0, 0.065],
    ["rightUpperArm", 0, 0, -0.05], ["leftUpperArm", 0, 0, 0.05],
    ["head", 0, 0, 0.045],
  ]),
  bothSides("dip", [["head", 0.065, 0.015, 0], ["neck", 0.028, 0, 0], ["rightShoulder", 0, 0, -0.025]]),
];

const CUES = {
  nod: bothSides("nod", [["head", 0.09, 0, 0], ["neck", 0.032, 0, 0]]),
  lean: bothSides("nod-tilt", [["head", 0.075, 0, 0.045], ["neck", 0.025, 0, 0.012]]),
  exclaim: bothSides("exclaim", [["head", 0.12, 0, 0], ["neck", 0.038, 0, 0], ["chest", 0.028, 0, 0]]),
  question: bothSides("question", [["head", -0.045, 0.02, 0.085], ["neck", -0.015, 0, 0.028]]),
  clause: bothSides("clause", [["head", 0.012, 0.025, 0.04]]),
  yes: bothSides("yes", [["head", 0.085, 0, 0], ["neck", 0.025, 0, 0]], "twice"),
  no: bothSides("no", [["head", 0.01, 0.095, 0], ["neck", 0, 0.028, 0]], "shake"),
};

type CueName = keyof typeof CUES;

const WORD_CUES: Record<string, CueName> = { yes: "yes", yeah: "yes", sure: "yes", absolutely: "yes", no: "no", not: "no", never: "no" };
const MARK_CUES: Record<string, CueName> = { ".": "nod", "?": "question", "!": "exclaim", ",": "clause", ";": "clause", ":": "clause" };
const WIDE_CUES: Record<string, CueName> = { "。": "nod", "？": "question", "！": "exclaim", "，": "clause" };
const LONGEST_CUE_WORD = 10;
const LETTER = /\p{L}/u;
const SPACE = /\s/u;
const DIGIT = /\d/u;

const MAX_STEP_S = 0.1;
const HEARD_LEVEL = 0.05;
const QUIET_AFTER_S = 0.35;
const ACCENT_LEVEL = 0.15;
const ACCENT_RISE = 0.06;
const ACCENT_REARM = 0.02;
const FAST_TAU_S = 0.04;
const SLOW_TAU_S = 0.5;
const GATE_TAU_S = 0.14;
const FOLLOW_TAU_S = 0.06;
const RETURN_TAU_S = 0.08;
const SETTLED = 0.0005;

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothing(deltaSeconds: number, tau: number): number {
  return 1 - Math.exp(-deltaSeconds / tau);
}

function envelope(wave: Wave, progress: number): number {
  const bell = Math.sin(Math.PI * progress);
  if (wave === "once") return bell * bell;
  const swing = Math.sin(Math.PI * 2 * progress);
  return wave === "twice" ? swing * swing : swing * bell;
}

class Slot {
  move: Move | null = null;
  age = 0;
  duration = 1;
  size = 1;

  start(move: Move, duration: number, size: number): void {
    this.move = move;
    this.age = 0;
    this.duration = duration;
    this.size = size;
  }

  advance(deltaSeconds: number): number {
    if (!this.move) return 0;
    this.age += deltaSeconds;
    if (this.age >= this.duration) {
      this.move = null;
      return 0;
    }
    return envelope(this.move.wave, this.age / this.duration) * this.size;
  }
}

export class SpeechMotion {
  readonly offsets = new Float32Array(MOTION_SLOTS);
  moving = false;

  private readonly random: () => number;
  private readonly beat = new Slot();
  private readonly cue = new Slot();
  private lastBeat = -1;
  private lastCue = "";
  private cooldown = 0;
  private fast = 0;
  private slow = 0;
  private rising = false;
  private quiet = Infinity;
  private gate = 0;
  private wasSpeaking = false;
  private text = "";
  private word = "";
  private ender: CueName | null = null;

  constructor(seed: number) {
    this.random = seededRandom(seed);
  }

  get beatName(): string | null {
    return this.beat.move?.name ?? null;
  }

  get cueName(): string | null {
    return this.cue.move?.name ?? null;
  }

  interrupt(): void {
    this.beat.move = null;
    this.cue.move = null;
    this.wasSpeaking = false;
    this.quiet = Infinity;
    this.fast = 0;
    this.slow = 0;
    this.gate = 0;
    this.rising = false;
    this.cooldown = 0;
    this.word = "";
    this.ender = null;
  }

  step(deltaSeconds: number, level: number, text: string, speaking: boolean, strength: number): void {
    const delta = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(MAX_STEP_S, deltaSeconds) : 0;
    const free = strength > 0;
    const listening = free && (speaking || this.wasSpeaking);
    if (text !== this.text) this.read(text, listening);
    if (!free) this.interrupt();
    else this.wasSpeaking = speaking;
    if (!speaking && !this.moving && !this.beat.move && !this.cue.move) return;
    if (free) this.listen(delta, Number.isFinite(level) ? level : 0, speaking);
    this.follow(delta, strength, free);
  }

  private listen(delta: number, level: number, speaking: boolean): void {
    const heard = speaking ? level : 0;
    this.fast += (heard - this.fast) * smoothing(delta, FAST_TAU_S);
    this.slow += (heard - this.slow) * smoothing(delta, SLOW_TAU_S);
    this.quiet = heard > HEARD_LEVEL ? 0 : this.quiet + delta;
    this.gate += ((this.quiet < QUIET_AFTER_S ? 1 : 0) - this.gate) * smoothing(delta, GATE_TAU_S);
    this.cooldown = Math.max(0, this.cooldown - delta);
    const rise = this.fast - this.slow;
    if (rise < ACCENT_REARM) this.rising = false;
    if (this.rising || rise < ACCENT_RISE || this.fast < ACCENT_LEVEL) return;
    this.rising = true;
    if (speaking && this.cooldown === 0) this.startBeat(rise);
  }

  private startBeat(rise: number): void {
    let index = Math.floor(this.random() * (BEATS.length - (this.lastBeat < 0 ? 0 : 1)));
    if (this.lastBeat >= 0 && index >= this.lastBeat) index += 1;
    this.lastBeat = index;
    const duration = 0.55 + this.random() * 0.35;
    const size = Math.min(1, 0.6 + rise * 1.5) * (0.8 + this.random() * 0.2);
    this.beat.start(BEATS[index][this.random() < 0.5 ? 0 : 1], duration, size);
    this.cooldown = duration + 0.1 + this.random() * 0.5;
  }

  private startCue(name: CueName): void {
    const chosen: CueName = name === "nod" && (this.lastCue === "nod" || this.random() < 0.3) ? "lean" : name;
    this.lastCue = chosen;
    const duration = chosen === "yes" || chosen === "no" ? 0.8 : 0.5 + this.random() * 0.25;
    this.cue.start(CUES[chosen][this.random() < 0.5 ? 0 : 1], duration, 0.8 + this.random() * 0.2);
  }

  private read(text: string, listening: boolean): void {
    if (text.length < this.text.length || !text.startsWith(this.text)) {
      this.text = "";
      this.word = "";
      this.ender = null;
    }
    const from = this.text.length;
    this.text = text;
    if (!listening) return;
    let found: CueName | null = null;
    for (let index = from; index < text.length; index += 1) found = this.cueAt(text, index) ?? found;
    if (found) this.startCue(found);
  }

  private cueAt(text: string, index: number): CueName | null {
    const character = text[index];
    if (LETTER.test(character)) {
      if (this.word.length <= LONGEST_CUE_WORD) this.word += character.toLowerCase();
      this.ender = null;
      return null;
    }
    const word = this.word;
    this.word = "";
    const spoken = Object.hasOwn(WORD_CUES, word) ? WORD_CUES[word] : null;
    if (DIGIT.test(character)) {
      this.ender = null;
      return spoken;
    }
    if (Object.hasOwn(WIDE_CUES, character)) return WIDE_CUES[character];
    if (SPACE.test(character)) {
      const ended = this.ender;
      this.ender = null;
      return ended ?? spoken;
    }
    if (!Object.hasOwn(MARK_CUES, character)) return spoken;
    this.ender = spoken ?? MARK_CUES[character];
    if (index < text.length - 1 || DIGIT.test(text[index - 1] ?? "")) return null;
    const ended = this.ender;
    this.ender = null;
    return ended;
  }

  private follow(delta: number, strength: number, free: boolean): void {
    const beatWeight = this.beat.advance(delta) * this.gate;
    const cueWeight = this.cue.advance(delta);
    const beat = this.beat.move?.values;
    const cue = this.cue.move?.values;
    const blend = smoothing(delta, free && (beat || cue) ? FOLLOW_TAU_S : RETURN_TAU_S);
    let moving = false;
    for (let slot = 0; slot < MOTION_SLOTS; slot += 1) {
      const wanted = ((beat ? beat[slot] * beatWeight : 0) + (cue ? cue[slot] * cueWeight : 0)) * strength;
      const limit = MOTION_LIMITS[slot];
      const target = Math.min(limit[1], Math.max(limit[0], wanted));
      let next = this.offsets[slot] + (target - this.offsets[slot]) * blend;
      if (target === 0 && Math.abs(next) < SETTLED) next = 0;
      else moving = true;
      this.offsets[slot] = next;
    }
    this.moving = moving;
  }
}
