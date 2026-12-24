export interface Spot {
  x: number;
  z: number;
}

export type MoveCommand = "closer" | "back" | "wander" | "return";

export const WALK_AREA = { minX: -0.45, maxX: 0.45, minZ: -0.6, maxZ: 0.4 };
export const WALK_SPEED = 0.25;
export const STEP_LENGTH = 0.25;
export const MAX_HEADING = Math.PI / 3;
const WANDER_STOPS = 4;
const TURN_SMOOTHING = 4;
const HEADING_SETTLED = 0.002;
export const STRIDE_RADIANS_PER_METRE = 14;
const HIP_SWING = 0.28;
const KNEE_BEND = 0.45;

const PHRASES: Record<string, MoveCommand> = {
  "step closer": "closer",
  "step back": "back",
  "walk around": "wander",
  "come back": "return",
};

export function parseMoveCommand(text: string): MoveCommand | null {
  const phrase = text
    .toLowerCase()
    .replace(/[.!\s]+/g, " ")
    .trim()
    .replace(/^please,? /, "")
    .replace(/,? please$/, "");
  return Object.hasOwn(PHRASES, phrase) ? PHRASES[phrase] : null;
}

function within(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function insideArea(spot: Spot): Spot {
  return { x: within(spot.x, WALK_AREA.minX, WALK_AREA.maxX), z: within(spot.z, WALK_AREA.minZ, WALK_AREA.maxZ) };
}

export interface LegPose {
  leftHip: number;
  rightHip: number;
  leftKnee: number;
  rightKnee: number;
}

export function legPose(phase: number): LegPose {
  const swing = Math.sin(phase);
  return {
    leftHip: swing * HIP_SWING,
    rightHip: -swing * HIP_SWING,
    leftKnee: Math.max(0, Math.cos(phase)) * KNEE_BEND,
    rightKnee: Math.max(0, -Math.cos(phase)) * KNEE_BEND,
  };
}

export class Walker {
  position: Spot = { x: 0, z: 0 };
  heading = 0;
  private phase = 0;
  private route: Spot[] = [];
  private turning = false;

  constructor(private readonly random: () => number = Math.random) {}

  get walking(): boolean {
    return this.route.length > 0;
  }

  get wandering(): boolean {
    return this.walking && this.turning;
  }

  get busy(): boolean {
    return this.walking || this.heading !== 0;
  }

  legs(): LegPose | null {
    return this.walking ? legPose(this.phase) : null;
  }

  command(command: MoveCommand, viewYaw: number): void {
    this.turning = command === "wander";
    if (command === "wander") {
      this.route = Array.from({ length: WANDER_STOPS }, () => this.randomSpot());
    } else if (command === "return") {
      this.route = [{ x: 0, z: 0 }];
    } else {
      const length = command === "closer" ? STEP_LENGTH : -STEP_LENGTH;
      const from = this.position;
      this.route = [insideArea({ x: from.x + Math.sin(viewYaw) * length, z: from.z + Math.cos(viewYaw) * length })];
    }
  }

  halt(): void {
    this.route = [];
  }

  reset(): void {
    this.position = { x: 0, z: 0 };
    this.heading = 0;
    this.route = [];
  }

  tick(deltaSeconds: number): void {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) return;
    const direction = this.advance(deltaSeconds * WALK_SPEED);
    const facing = direction && this.turning ? within(Math.atan2(direction.x, direction.z), -MAX_HEADING, MAX_HEADING) : 0;
    this.heading += (facing - this.heading) * (1 - Math.exp(-TURN_SMOOTHING * deltaSeconds));
    if (facing === 0 && Math.abs(this.heading) < HEADING_SETTLED) this.heading = 0;
  }

  private randomSpot(): Spot {
    return {
      x: WALK_AREA.minX + this.random() * (WALK_AREA.maxX - WALK_AREA.minX),
      z: WALK_AREA.minZ + this.random() * (WALK_AREA.maxZ - WALK_AREA.minZ),
    };
  }

  private advance(reach: number): Spot | null {
    const target = this.route[0];
    if (!target) return null;
    const x = target.x - this.position.x;
    const z = target.z - this.position.z;
    const gap = Math.hypot(x, z);
    if (gap <= reach) {
      this.position = { ...target };
      this.route.shift();
    } else {
      this.position = { x: this.position.x + (x / gap) * reach, z: this.position.z + (z / gap) * reach };
    }
    this.phase += Math.min(gap, reach) * STRIDE_RADIANS_PER_METRE;
    return gap > 0 ? { x, z } : null;
  }
}
