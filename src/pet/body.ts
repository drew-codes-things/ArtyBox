import type * as THREE from "three";
import type { VRM } from "@pixiv/three-vrm";
import { poseLegs, STANDING } from "../legs";
import { legPose, MAX_HEADING, STRIDE_RADIANS_PER_METRE, WALK_SPEED } from "../walk";
import type { PetLook } from "./bridge";

const TURN_SMOOTHING = 4;
const HEADING_SETTLED = 0.002;

export interface PetFigure {
  root: Pick<THREE.Object3D, "rotation">;
  vrm: VRM | null;
  isNapping: boolean;
  releasePose(): void;
}

export class PetBody {
  look: PetLook = { activity: "stand", direction: 0, opacity: 1 };
  private phase = 0;
  private heading = 0;
  private isPosed = false;

  tick(figure: PetFigure, deltaSeconds: number): void {
    figure.isNapping = this.look.activity === "nap";
    const isWalking = this.look.activity === "walk";
    this.turn(isWalking ? this.look.direction * MAX_HEADING : 0, deltaSeconds);
    figure.root.rotation.y = this.heading;
    if (!figure.vrm || (!isWalking && !this.isPosed)) return;
    this.phase += isWalking ? WALK_SPEED * STRIDE_RADIANS_PER_METRE * deltaSeconds : 0;
    figure.releasePose();
    poseLegs(figure.vrm, isWalking ? legPose(this.phase) : STANDING);
    this.isPosed = isWalking;
  }

  private turn(goal: number, deltaSeconds: number): void {
    this.heading += (goal - this.heading) * (1 - Math.exp(-TURN_SMOOTHING * deltaSeconds));
    if (goal === 0 && Math.abs(this.heading) < HEADING_SETTLED) this.heading = 0;
  }
}
