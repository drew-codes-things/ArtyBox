export const MOVE_VERSION = 1;

export const MOVE_LIMITS = {
  maxSteps: 12,
  maxSeconds: 10,
  minStepSeconds: 0.1,
  maxCharacters: 4000,
  maxNameCharacters: 40,
} as const;

export const HAND_TARGETS = ["rest", "chin", "chest", "belly", "hip", "open", "forward", "point", "side", "up"] as const;
export type HandTarget = (typeof HAND_TARGETS)[number];

export const ANGLE_LIMITS = {
  head: { turn: [-60, 60], nod: [-30, 35], tilt: [-25, 25] },
  torso: { lean: [-15, 50], turn: [-30, 30], side: [-20, 20] },
  arm: { raise: [0, 170], forward: [-20, 100], elbow: [0, 140] },
} as const;

export const AMOUNT_LIMITS = { shoulders: [0, 1], knees: [0, 1], sway: [-1, 1] } as const;

export interface HeadAngles {
  turn: number;
  nod: number;
  tilt: number;
}

export interface TorsoAngles {
  lean: number;
  turn: number;
  side: number;
}

export interface ArmPose {
  raise: number;
  forward: number;
  elbow: number;
}

export interface MoveStep {
  seconds: number;
  head?: HeadAngles;
  torso?: TorsoAngles;
  leftHand?: HandTarget;
  rightHand?: HandTarget;
  leftArm?: ArmPose;
  rightArm?: ArmPose;
  shoulders?: number;
  knees?: number;
  sway?: number;
}

export interface Move {
  name?: string;
  steps: MoveStep[];
}

const MOVE_NAME_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N} '’-]*[\p{L}\p{M}\p{N}])?$/u;

type Fields = Record<string, unknown>;
type Range = readonly [number, number];
type PartName = Exclude<keyof MoveStep, "seconds">;

const MOVE_KEYS: readonly string[] = ["name", "steps"];
const SECONDS_SLACK = 1e-6;

function fieldsOf(value: unknown, known: readonly string[]): Fields | null {
  if (value === null || typeof value !== "object") return null;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  return Object.keys(value).every((key) => known.includes(key)) ? (value as Fields) : null;
}

function clamped(value: unknown, [min, max]: Range): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, value));
}

function anglesOf<Name extends string>(value: unknown, ranges: Readonly<Record<Name, Range>>): Record<Name, number> | null {
  const fields = fieldsOf(value, Object.keys(ranges));
  if (!fields || Object.keys(fields).length === 0) return null;
  const angles = {} as Record<Name, number>;
  for (const [key, range] of Object.entries(ranges) as [Name, Range][]) {
    const angle = clamped(Object.hasOwn(fields, key) ? fields[key] : 0, range);
    if (angle === null) return null;
    angles[key] = angle;
  }
  return angles;
}

function handOf(value: unknown): HandTarget | null {
  return (HAND_TARGETS as readonly unknown[]).includes(value) ? (value as HandTarget) : null;
}

const PART_READERS: { [Part in PartName]: (value: unknown) => MoveStep[Part] | null } = {
  head: (value) => anglesOf(value, ANGLE_LIMITS.head),
  torso: (value) => anglesOf(value, ANGLE_LIMITS.torso),
  leftArm: (value) => anglesOf(value, ANGLE_LIMITS.arm),
  rightArm: (value) => anglesOf(value, ANGLE_LIMITS.arm),
  leftHand: handOf,
  rightHand: handOf,
  shoulders: (value) => clamped(value, AMOUNT_LIMITS.shoulders),
  knees: (value) => clamped(value, AMOUNT_LIMITS.knees),
  sway: (value) => clamped(value, AMOUNT_LIMITS.sway),
};

const STEP_KEYS: readonly string[] = ["seconds", ...Object.keys(PART_READERS)];

function namesBothWays(fields: Fields): boolean {
  return ["left", "right"].some((side) => Object.hasOwn(fields, `${side}Hand`) && Object.hasOwn(fields, `${side}Arm`));
}

function stepOf(value: unknown): MoveStep | null {
  const fields = fieldsOf(value, STEP_KEYS);
  if (!fields || namesBothWays(fields)) return null;
  const seconds = clamped(fields.seconds, [MOVE_LIMITS.minStepSeconds, Number.MAX_VALUE]);
  if (seconds === null) return null;
  const step: Fields = { seconds };
  for (const [key, read] of Object.entries(PART_READERS)) {
    if (!Object.hasOwn(fields, key)) continue;
    const part = read(fields[key]);
    if (part === null) return null;
    step[key] = part;
  }
  return step as unknown as MoveStep;
}

function stepsOf(value: unknown): MoveStep[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MOVE_LIMITS.maxSteps) return null;
  const steps = value.map(stepOf);
  if (!steps.every((step) => step !== null)) return null;
  const total = steps.reduce((sum, step) => sum + step.seconds, 0);
  if (total > MOVE_LIMITS.maxSeconds + SECONDS_SLACK) return null;
  return steps.some((step) => Object.keys(step).length > 1) ? steps : null;
}

export function isMoveName(value: unknown): value is string {
  return typeof value === "string" && value.length <= MOVE_LIMITS.maxNameCharacters && MOVE_NAME_PATTERN.test(value);
}

export function parseMove(raw: unknown): Move | null {
  const fields = fieldsOf(raw, MOVE_KEYS);
  if (!fields) return null;
  const { name } = fields;
  if (name !== undefined && !isMoveName(name)) return null;
  const steps = stepsOf(fields.steps);
  if (!steps || JSON.stringify(fields).length > MOVE_LIMITS.maxCharacters) return null;
  return name === undefined ? { steps } : { name, steps };
}
