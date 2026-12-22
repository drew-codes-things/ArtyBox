import type * as THREE from "three";
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import type { AvatarState } from "./avatar";
import { measureFigure } from "./figure";
import { CLOSE_ZOOM, FULL_ZOOM, type OrbitState } from "./orbit";
import type { Figure } from "./shotframing";
import { ShotDirector, type ShotName } from "./shots";
import { Walker, parseMoveCommand, type LegPose, type MoveCommand, type Spot } from "./walk";
import { inFrame, isMirroredFrame } from "./wave";

export const DIRECTOR_KEY = "artybox.camera-director";
export const STILL_NOTICE = "Reduce motion is on, so the character stays in place.";
export const FILM_NOTICE = "The character stays beside the film. Close Together to move around.";

const SHOT_ZOOM: Record<ShotName, number> = { face: CLOSE_ZOOM, waist: (CLOSE_ZOOM + FULL_ZOOM) / 2, full: FULL_ZOOM };
const STANDING: LegPose = { leftHip: 0, rightHip: 0, leftKnee: 0, rightKnee: 0 };
const LEG_BONES: Record<keyof LegPose, VRMHumanBoneName> = {
  leftHip: "leftUpperLeg",
  rightHip: "rightUpperLeg",
  leftKnee: "leftLowerLeg",
  rightKnee: "rightLowerLeg",
};

export interface DirectedStage {
  room: {
    orbitState(): OrbitState;
    setOrbit(orbit: OrbitState): void;
    setShot(shot: ShotName | null): void;
    directedShot(): ShotName | null;
    setSubject(figure: Figure): void;
    setSpot(spot: Spot): void;
    setTopInset(inset: number): void;
  };
  avatar: {
    root: THREE.Object3D;
    vrm: VRM | null;
    currentState(): AvatarState;
    needsWholeBody(): boolean;
    bodyHeld: boolean;
    releasePose?(): void;
  };
}

export interface DirectionDeps {
  stage(): DirectedStage | null;
  inView(): boolean;
  reducedMotion(): boolean;
  hearing(): boolean;
  topInset(): number;
  storage: Pick<Storage, "getItem" | "setItem">;
  notify(message: string): void;
  onChange(): void;
  measure?(vrm: VRM): Figure;
  random?(): number;
}

export class Direction {
  private on: boolean;
  private readonly director = new ShotDirector();
  private readonly walker: Walker;
  private readonly grabs = new Set<number>();
  private walked = false;
  private beside = false;
  private shownPaused = false;

  constructor(private readonly deps: DirectionDeps) {
    this.on = deps.storage.getItem(DIRECTOR_KEY) === "1";
    this.walker = new Walker(deps.random);
  }

  get enabled(): boolean {
    return this.on;
  }

  get paused(): boolean {
    return this.director.paused;
  }

  get active(): boolean {
    return this.on || this.walker.busy || this.walked;
  }

  setEnabled(on: boolean): void {
    this.on = on;
    this.deps.storage.setItem(DIRECTOR_KEY, on ? "1" : "0");
    this.director.release();
    if (!on) this.settle();
    this.announce();
  }

  get besideFilm(): boolean {
    return this.beside;
  }

  stayBesideFilm(on: boolean): void {
    if (on === this.beside) return;
    this.beside = on;
    if (on) this.settle();
    this.announce();
  }

  halt(): void {
    this.walker.halt();
  }

  goHome(): void {
    const stage = this.deps.stage();
    if (stage) this.sendHome(stage);
  }

  viewChanged(): void {
    this.deps.onChange();
  }

  toggleHold(): void {
    if (this.director.paused) {
      this.director.release();
    } else {
      this.yieldCamera();
      this.director.hold();
    }
    this.announce();
  }

  cameraTouched(): void {
    if (!this.on) return;
    this.yieldCamera();
    this.director.touch();
    this.publishPause();
  }

  grab(pointer: number): void {
    this.grabs.add(pointer);
    this.cameraTouched();
  }

  letGo(pointer: number): void {
    this.grabs.delete(pointer);
  }

  command(text: string): boolean {
    if (!this.on) return false;
    const command = parseMoveCommand(text);
    return command !== null && this.move(command);
  }

  move(command: MoveCommand): boolean {
    const stage = this.deps.stage();
    if (!stage?.avatar.vrm || stage.avatar.bodyHeld || !this.deps.inView()) return false;
    if (this.beside) {
      this.deps.notify(FILM_NOTICE);
      return true;
    }
    if (this.deps.reducedMotion()) {
      this.sendHome(stage);
      this.deps.notify(STILL_NOTICE);
      return true;
    }
    this.walker.command(command, stage.room.orbitState().yaw);
    return true;
  }

  figureLoaded(): void {
    const stage = this.deps.stage();
    if (!stage?.avatar.vrm) return;
    this.sendHome(stage);
    this.layoutChanged();
    stage.avatar.root.updateMatrixWorld(true);
    stage.room.setSubject((this.deps.measure ?? measureFigure)(stage.avatar.vrm));
  }

  layoutChanged(): void {
    this.deps.stage()?.room.setTopInset(this.deps.topInset());
  }

  motionChanged(): void {
    const stage = this.deps.stage();
    if (stage && this.deps.reducedMotion()) this.sendHome(stage);
  }

  tick(deltaSeconds: number): void {
    if (!this.active || this.beside) return;
    const stage = this.deps.stage();
    if (!stage) return;
    if (this.walker.busy || this.walked) this.stepWalker(stage, deltaSeconds);
    if (this.on) this.direct(stage, deltaSeconds);
  }

  private settle(): void {
    const stage = this.deps.stage();
    if (!stage) return;
    stage.room.setShot(null);
    this.sendHome(stage);
  }

  private direct(stage: DirectedStage, deltaSeconds: number): void {
    const shot = this.director.tick(deltaSeconds, {
      state: stage.avatar.currentState(),
      hearing: this.deps.hearing(),
      wholeBody: this.walker.wandering || stage.avatar.needsWholeBody(),
      grabbed: this.grabs.size > 0,
      reducedMotion: this.deps.reducedMotion(),
    });
    stage.room.setShot(shot);
    this.publishPause();
  }

  private stepWalker(stage: DirectedStage, deltaSeconds: number): void {
    if (stage.avatar.bodyHeld) {
      this.walker.halt();
      return;
    }
    if (this.deps.reducedMotion()) {
      this.sendHome(stage);
      return;
    }
    this.walker.tick(deltaSeconds);
    this.place(stage, this.walker.legs());
  }

  private sendHome(stage: DirectedStage): void {
    const { x, z } = this.walker.position;
    const away = this.walked || x !== 0 || z !== 0;
    this.walker.reset();
    if (away) this.place(stage, null);
  }

  private place(stage: DirectedStage, legs: LegPose | null): void {
    if (stage.avatar.bodyHeld) return;
    const { x, z } = this.walker.position;
    stage.avatar.root.position.x = x;
    stage.avatar.root.position.z = z;
    stage.avatar.root.rotation.y = this.walker.heading;
    stage.room.setSpot({ x, z });
    stage.avatar.releasePose?.();
    if (stage.avatar.vrm) this.poseLegs(stage.avatar.vrm, legs ?? STANDING);
    this.walked = this.walker.busy;
  }

  private poseLegs(vrm: VRM, legs: LegPose): void {
    const mirrored = isMirroredFrame(vrm.humanoid.getNormalizedBoneNode("rightLowerArm")?.position.x ?? 0);
    for (const [joint, bone] of Object.entries(LEG_BONES) as [keyof LegPose, VRMHumanBoneName][]) {
      const node = vrm.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      const bend = joint === "leftHip" || joint === "rightHip" ? -legs[joint] : legs[joint];
      node.rotation.x = inFrame({ x: bend, y: 0, z: 0 }, mirrored).x;
    }
  }

  private yieldCamera(): void {
    const room = this.deps.stage()?.room;
    const shot = room?.directedShot();
    if (!room || !shot) return;
    room.setOrbit({ ...room.orbitState(), zoom: SHOT_ZOOM[shot], pitch: 0 });
    room.setShot(null);
  }

  private publishPause(): void {
    if (this.director.paused !== this.shownPaused) this.announce();
  }

  private announce(): void {
    this.shownPaused = this.director.paused;
    this.deps.onChange();
  }
}
