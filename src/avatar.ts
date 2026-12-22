import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRM, VRMLoaderPlugin, VRMUtils, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, createVRMAnimationClip, type VRMAnimation } from "@pixiv/three-vrm-animation";
import { BLOCKED_URL, STANDARD_MODEL_LIMITS, isAllowedModelUrl, modelFileProblem, type ModelLimits } from "./addons/modelguard";
import { applyVisibility, restoreVisibility, type VisibilityRules } from "./addons/outfit";
import type { ItemAttach } from "./addons/manifest";
import { LatestOnly } from "./latest";
import { ARM_DOWN_ANGLE, T_POSE_REST, armSpreadFor, inFrame, isMirroredFrame, measureArmRest, mirrorArm, relativeToRest, relaxedArm, waveArm, type ArmAngles, type ArmRest, type ArmSide } from "./wave";
import { CROWN_ABOVE_HEAD_BONE, REFERENCE_BODY_HEIGHT } from "./framing";
import { halfWidthInBand } from "./bodywidth";
import { CLOSED_MOUTH, type MouthWeights } from "./visemes";
import { FACE_EXPRESSIONS, NEUTRAL_FACE, easeFace, faceFor, type FaceWeights } from "./expression";
import type { Emotion } from "./speech";
import { ReactionTrack } from "./reactions";
import { capturePose, photoFace, restorePose, type PhotoLook, type PhotoPose, type PoseSnapshot } from "./photo";
import type { TouchArea, TouchSide } from "./bodyarea";

const MAX_REST_UPPER_FOR_SPREAD = 0.35;
const HAND_BAND_MARGIN = 0.1;
const HAND_BAND_TOP_SHARE = 0.6;

export type AvatarState = "listening" | "thinking" | "speaking";
export type GestureName = "wave" | "tilt" | "bounce" | "check";
export type ReactionShown = "all" | "body" | "face";

const BREATH_HZ = 0.27;
const BREATH_CHEST = 0.018;
const BREATH_SPINE = 0.01;
const BLINK_MIN_S = 2.2;
const BLINK_MAX_S = 6;
const BLINK_DURATION_S = 0.16;
const GLANCE_MIN_S = 3;
const GLANCE_MAX_S = 8;
const GLANCE_HOLD_S = 1.1;
const GLANCE_YAW = 0.22;
const GLANCE_PITCH = 0.08;
const POSE_SMOOTHING = 6;
const BIG_GESTURE_COOLDOWN_S = 45;
const CHECK_COOLDOWN_S = 6;
const NOD_PERIOD_S = 2.4;
const SHIFT_PERIOD_S = 11;
const SHIFT_HIPS_ROLL = 0.025;
const SHIFT_SPINE_COUNTER = 0.015;
const SHIFT_CHEST_COUNTER = 0.01;
const SHIFT_HEAD_COUNTER = 0.012;
const MIN_BODY_SCALE = 0.5;
const MOUTH_SHAPES = ["aa", "ih", "ou", "ee", "oh"] as const;
const PHOTO_EXPRESSION_NAMES = [...MOUTH_SHAPES, ...FACE_EXPRESSIONS, "blink"] as const;
const PHOTO_WAVE_PROGRESS = 0.5;
const PHOTO_TILT = 0.22;

interface PhotoHold {
  look: PhotoLook;
  saved: { pose: PoseSnapshot; expressions: Map<string, number> } | null;
}

const GESTURE_DURATION_S: Record<GestureName, number> = { wave: 2.2, tilt: 1.4, bounce: 0.9, check: 1.6 };
const BIG_GESTURES: ReadonlySet<GestureName> = new Set(["wave", "bounce"]);

const CONTROLLED_BONES: VRMHumanBoneName[] = [
  "hips", "spine", "chest", "neck", "head", "leftUpperArm", "rightUpperArm", "leftLowerArm", "rightLowerArm",
];

interface Pose {
  rotations: Map<VRMHumanBoneName, THREE.Euler>;
  hipsLift: number;
}

function emptyPose(): Pose {
  const rotations = new Map<VRMHumanBoneName, THREE.Euler>();
  for (const bone of CONTROLLED_BONES) rotations.set(bone, new THREE.Euler());
  return { rotations, hipsLift: 0 };
}

function between(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function bell(progress: number): number {
  return Math.sin(Math.PI * Math.min(1, Math.max(0, progress)));
}

export interface AvatarOptions {
  reducedMotion: boolean;
}

export class Avatar {
  readonly root = new THREE.Group();
  vrm: VRM | null = null;
  modelGeneration = 0;
  reducedMotion: boolean;

  private mixer: THREE.AnimationMixer | null = null;
  private clips = new Map<string, THREE.AnimationClip>();
  private userClips = new Map<string, THREE.AnimationClip>();
  private attachedItems = new Map<string, THREE.Object3D>();
  private activeAction: THREE.AnimationAction | null = null;
  private state: AvatarState = "listening";
  private clock = 0;
  private blinkIn = between(BLINK_MIN_S, BLINK_MAX_S);
  private blinkAge = Infinity;
  private glanceIn = between(GLANCE_MIN_S, GLANCE_MAX_S);
  private glanceHold = 0;
  private glanceTarget = new THREE.Vector2();
  private glance = new THREE.Vector2();
  private gesture: { name: GestureName; age: number } | null = null;
  private readonly reactions = new ReactionTrack();
  private photo: PhotoHold | null = null;
  private cachedScale: number | null = null;
  private lastBigGestureAt = -Infinity;
  private lastCheckAt = -Infinity;
  private mouth: MouthWeights = { ...CLOSED_MOUTH };
  private face: FaceWeights = { ...NEUTRAL_FACE };
  private faceTarget: FaceWeights = { ...NEUTRAL_FACE };
  private pose = emptyPose();
  private ownUrls = new Set<string>();
  private loadingManager = new THREE.LoadingManager();
  private loader = new GLTFLoader(this.loadingManager);
  private loads = new LatestOnly();

  constructor(options: AvatarOptions) {
    this.reducedMotion = options.reducedMotion;
    this.loadingManager.setURLModifier((url) => (isAllowedModelUrl(url, this.ownUrls) ? url : BLOCKED_URL));
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  }

  private async loadOwnUrl(url: string): Promise<GLTF> {
    this.ownUrls.add(url);
    try {
      return await this.loader.loadAsync(url);
    } finally {
      this.ownUrls.delete(url);
    }
  }

  private async loadCheckedBlob(blob: Blob, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): Promise<GLTF> {
    const problem = modelFileProblem(new Uint8Array(await blob.arrayBuffer()), limits);
    if (problem) throw new Error(problem);
    const url = URL.createObjectURL(blob);
    try {
      return await this.loadOwnUrl(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  reserveLoad(): number {
    return this.loads.begin();
  }

  isCurrentLoad(ticket: number): boolean {
    return this.loads.isLatest(ticket);
  }

  async loadFromUrl(url: string, fallbacks: readonly string[] = [], ticket: number = this.loads.begin()): Promise<boolean> {
    let firstError: unknown = null;
    for (const candidate of [url, ...fallbacks]) {
      try {
        return this.adoptLoaded(ticket, await this.loadOwnUrl(candidate), candidate);
      } catch (error) {
        firstError ??= error;
      }
    }
    throw firstError;
  }

  async loadFromFile(
    file: File,
    rules: VisibilityRules | null = null,
    limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS,
    ticket: number = this.loads.begin(),
  ): Promise<boolean> {
    return this.adoptLoaded(ticket, await this.loadCheckedBlob(file, limits), file.name, rules);
  }

  private adoptLoaded(ticket: number, gltf: GLTF, label: string, rules: VisibilityRules | null = null): boolean {
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) throw new Error(`${label} is not a VRM file`);
    if (!this.loads.claim(ticket)) {
      VRMUtils.deepDispose(vrm.scene);
      return false;
    }
    this.adopt(vrm);
    this.applyVisibilityRules(rules);
    return true;
  }

  private adopt(vrm: VRM): void {
    this.dispose();
    VRMUtils.removeUnnecessaryVertices(vrm.scene);
    VRMUtils.combineSkeletons(vrm.scene);
    VRMUtils.rotateVRM0(vrm);
    vrm.scene.traverse((node) => {
      node.frustumCulled = false;
    });
    this.vrm = vrm;
    this.modelGeneration += 1;
    this.mirroredFrame = isMirroredFrame(vrm.humanoid.getNormalizedBoneNode("rightLowerArm")?.position.x ?? 0);
    this.armRests = { left: this.measureArm(vrm, "left"), right: this.measureArm(vrm, "right") };
    this.armSpread = 0;
    this.pose = emptyPose();
    this.addArmsDown(this.pose);
    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.root.add(vrm.scene);
    this.clips.clear();
    this.userClips.clear();
    this.attachedItems.clear();
    this.activeAction = null;
    this.restHipsY = null;
    this.springsNeedReset = true;
    this.cachedScale = null;
    this.reactions.stop();
    if (this.photo) this.photo.saved = null;
  }

  dispose(): void {
    if (!this.vrm) return;
    this.mixer?.stopAllAction();
    this.root.remove(this.vrm.scene);
    VRMUtils.deepDispose(this.vrm.scene);
    this.vrm = null;
    this.mixer = null;
  }

  get hasModel(): boolean {
    return this.vrm !== null;
  }

  currentState(): AvatarState {
    return this.state;
  }

  setState(state: AvatarState): void {
    this.state = state;
  }

  setMouth(weights: MouthWeights): void {
    this.mouth = weights;
  }

  setEmotion(emotion: Emotion): void {
    this.faceTarget = faceFor(emotion);
  }

  headHeight(): number {
    const head = this.vrm?.humanoid.getNormalizedBoneNode("head");
    if (!head) return 1.4;
    return head.getWorldPosition(new THREE.Vector3()).y;
  }

  bodyHeight(): number {
    if (!this.vrm) return 1.6;
    const box = new THREE.Box3().setFromObject(this.vrm.scene);
    return Math.max(0.5, box.max.y - box.min.y);
  }

  verticalExtent(): { bottom: number; top: number } {
    const bodyHeight = this.bodyHeight();
    if (!this.vrm) return { bottom: 0, top: bodyHeight };
    const bottom = new THREE.Box3().setFromObject(this.vrm.scene).min.y;
    const crown = CROWN_ABOVE_HEAD_BONE * Math.max(MIN_BODY_SCALE, bodyHeight / REFERENCE_BODY_HEIGHT);
    return { bottom, top: this.headHeight() + crown };
  }

  bodyScale(): number {
    this.cachedScale ??= Math.max(MIN_BODY_SCALE, this.bodyHeight() / REFERENCE_BODY_HEIGHT);
    return this.cachedScale;
  }

  bonePoint(name: VRMHumanBoneName): THREE.Vector3 | null {
    const bone = this.vrm?.humanoid.getRawBoneNode(name);
    return bone ? bone.getWorldPosition(new THREE.Vector3()) : null;
  }

  react(area: TouchArea, side: TouchSide): ReactionShown | null {
    if (!this.vrm || this.photo || this.gesture) return null;
    const body = !this.clipIsDriving();
    const face = this.state !== "speaking";
    if ((!body && !face) || !this.reactions.start(area, side)) return null;
    if (body && face) return "all";
    return body ? "body" : "face";
  }

  holdForPhoto(look: PhotoLook): void {
    this.reactions.stop();
    this.photo = { look, saved: this.photo?.saved ?? null };
    if (this.vrm) this.applyPhoto(this.vrm, this.photo, 0);
  }

  releasePhoto(): void {
    const saved = this.photo?.saved;
    this.photo = null;
    if (!this.vrm || !saved) return;
    restorePose(saved.pose);
    for (const [name, value] of saved.expressions) this.vrm.expressionManager?.setValue(name, value);
    this.vrm.update(0);
  }

  private applyPhoto(vrm: VRM, hold: PhotoHold, deltaSeconds: number): void {
    const expressions = vrm.expressionManager;
    if (this.springsNeedReset) this.strikePose(vrm, "relaxed");
    hold.saved ??= {
      pose: capturePose(this.humanoidNodes(vrm)),
      expressions: new Map(PHOTO_EXPRESSION_NAMES.map((name) => [name, expressions?.getValue(name) ?? 0])),
    };
    restorePose(hold.saved.pose);
    if (hold.look.pose !== "current") this.strikePose(vrm, hold.look.pose);
    const chosen = hold.look.expression === "current" ? null : photoFace(hold.look.expression);
    for (const [name, saved] of hold.saved.expressions) {
      const face = FACE_EXPRESSIONS.find((candidate) => candidate === name);
      expressions?.setValue(name, chosen ? (face ? chosen[face] : 0) : saved);
    }
    this.resetSpringsAfterFirstPose(vrm);
    vrm.update(deltaSeconds);
  }

  private humanoidNodes(vrm: VRM): THREE.Object3D[] {
    const names = Object.keys(vrm.humanoid.normalizedHumanBones) as VRMHumanBoneName[];
    return names.map((name) => vrm.humanoid.getNormalizedBoneNode(name)).filter((node) => node !== null);
  }

  private strikePose(vrm: VRM, pose: Exclude<PhotoPose, "current">): void {
    const target = emptyPose();
    this.addArmsDown(target);
    const raised = waveArm(PHOTO_WAVE_PROGRESS, this.armSpread);
    if (pose === "tilt") target.rotations.get("head")!.z = PHOTO_TILT;
    if (pose === "wave" || pose === "cheer") this.setArm(target, "right", raised);
    if (pose === "cheer") this.setArm(target, "left", mirrorArm(raised));
    for (const [bone, angles] of target.rotations) {
      const local = inFrame(angles, this.mirroredFrame);
      vrm.humanoid.getNormalizedBoneNode(bone)?.rotation.set(local.x, local.y, local.z);
    }
    const hips = vrm.humanoid.getNormalizedBoneNode("hips");
    if (hips) hips.position.y = this.hipsRestHeight();
  }

  registerClip(name: string, vrma: VRMAnimation): void {
    if (!this.vrm) throw new Error("load a VRM before registering clips");
    const clip = createVRMAnimationClip(vrma, this.vrm);
    clip.name = name;
    this.clips.set(name, clip);
  }

  async loadClip(name: string, url: string): Promise<void> {
    const gltf = await this.loadOwnUrl(url);
    const animations = gltf.userData.vrmAnimations as VRMAnimation[] | undefined;
    if (!animations || animations.length === 0) throw new Error(`${url} holds no VRM animation`);
    this.registerClip(name, animations[0]);
  }

  async loadUserClip(id: string, blob: Blob): Promise<void> {
    if (!this.vrm) throw new Error("load a VRM before adding animations");
    const gltf = await this.loadCheckedBlob(blob);
    const animations = gltf.userData.vrmAnimations as VRMAnimation[] | undefined;
    if (!animations || animations.length === 0) throw new Error("the file holds no VRM animation");
    this.addUserClip(id, createVRMAnimationClip(animations[0], this.vrm));
  }

  addUserClip(id: string, clip: THREE.AnimationClip): void {
    this.userClips.set(id, clip);
  }

  clearUserClips(): void {
    this.userClips.clear();
  }

  hasUserClip(id: string): boolean {
    return this.userClips.has(id);
  }

  playUserClip(id: string): boolean {
    const clip = this.userClips.get(id);
    return clip !== undefined && this.runClip(clip, false);
  }

  isWaving(): boolean {
    if (this.photo) return false;
    if (this.gesture?.name === "wave") return true;
    return this.clipIsDriving() && this.activeAction?.getClip().name === "wave";
  }

  hasClip(name: string): boolean {
    return this.clips.has(name);
  }

  playClip(name: string, loop: boolean): boolean {
    const clip = this.clips.get(name);
    return clip !== undefined && this.runClip(clip, loop);
  }

  private runClip(clip: THREE.AnimationClip, loop: boolean): boolean {
    if (!this.mixer) return false;
    const next = this.mixer.clipAction(clip);
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = false;
    if (this.activeAction && this.activeAction !== next) next.crossFadeFrom(this.activeAction, 0.3, false);
    next.play();
    this.activeAction = next;
    return true;
  }

  async loadItemScene(blob: Blob): Promise<THREE.Object3D> {
    return (await this.loadCheckedBlob(blob)).scene;
  }

  discardItemScene(scene: THREE.Object3D): void {
    VRMUtils.deepDispose(scene);
  }

  attachItem(id: string, scene: THREE.Object3D, attach: ItemAttach): boolean {
    const bone = this.vrm?.humanoid.getNormalizedBoneNode(attach.bone as VRMHumanBoneName);
    if (!bone) return false;
    this.detachItem(id);
    const mirrored = this.mirroredFrame;
    scene.position.set(mirrored ? -attach.position[0] : attach.position[0], attach.position[1], mirrored ? -attach.position[2] : attach.position[2]);
    scene.rotation.set(mirrored ? -attach.rotation[0] : attach.rotation[0], attach.rotation[1], mirrored ? -attach.rotation[2] : attach.rotation[2]);
    scene.scale.setScalar(attach.scale);
    scene.traverse((node) => {
      node.frustumCulled = false;
    });
    bone.add(scene);
    this.attachedItems.set(id, scene);
    return true;
  }

  detachItem(id: string): void {
    const scene = this.attachedItems.get(id);
    if (!scene) return;
    scene.removeFromParent();
    VRMUtils.deepDispose(scene);
    this.attachedItems.delete(id);
  }

  attachedItemIds(): string[] {
    return [...this.attachedItems.keys()];
  }

  applyVisibilityRules(rules: VisibilityRules | null): void {
    if (!this.vrm) return;
    if (rules) applyVisibility(this.vrm.scene, rules);
    else restoreVisibility(this.vrm.scene);
    this.armSpread = this.measureArmSpread(this.vrm);
    this.cachedScale = null;
  }

  private measureArmSpread(vrm: VRM): number {
    const upper = vrm.humanoid.getNormalizedBoneNode("rightUpperArm");
    const lower = vrm.humanoid.getNormalizedBoneNode("rightLowerArm");
    const hand = vrm.humanoid.getNormalizedBoneNode("rightHand");
    const hips = vrm.humanoid.getNormalizedBoneNode("hips");
    if (!upper || !lower || !hand || !hips) return 0;
    if (this.armRests.right.upper > MAX_REST_UPPER_FOR_SPREAD) return 0;
    vrm.scene.updateMatrixWorld(true);
    const shoulder = upper.getWorldPosition(new THREE.Vector3());
    const armLength = lower.position.length() + hand.position.length();
    const centre = hips.getWorldPosition(new THREE.Vector3()).x;
    const shoulderOffset = Math.abs(shoulder.x - centre);
    const handDrop = armLength * Math.sin(ARM_DOWN_ANGLE);
    const bandTop = shoulder.y - handDrop * HAND_BAND_TOP_SHARE;
    const bandBottom = shoulder.y - handDrop - HAND_BAND_MARGIN;
    const halfWidth = halfWidthInBand(vrm.scene, bandBottom, bandTop) - Math.abs(centre);
    return armSpreadFor(halfWidth, shoulderOffset, armLength);
  }

  stopClips(): void {
    this.mixer?.stopAllAction();
    this.activeAction = null;
  }

  private clipIsDriving(): boolean {
    return this.activeAction !== null && this.activeAction.isRunning();
  }

  triggerGesture(name: GestureName): boolean {
    if (!this.vrm || this.gesture) return false;
    if (this.reducedMotion && BIG_GESTURES.has(name)) return false;
    if (BIG_GESTURES.has(name) && this.clock - this.lastBigGestureAt < BIG_GESTURE_COOLDOWN_S) return false;
    if (name === "check" && this.clock - this.lastCheckAt < CHECK_COOLDOWN_S) return false;
    if (this.hasClip(name) && this.playClip(name, false)) {
      this.markGesture(name);
      return true;
    }
    this.gesture = { name, age: 0 };
    this.markGesture(name);
    return true;
  }

  private markGesture(name: GestureName): void {
    if (BIG_GESTURES.has(name)) this.lastBigGestureAt = this.clock;
    if (name === "check") this.lastCheckAt = this.clock;
  }

  update(deltaSeconds: number): void {
    if (!this.vrm) return;
    if (this.photo) {
      this.applyPhoto(this.vrm, this.photo, deltaSeconds);
      return;
    }
    this.clock += deltaSeconds;
    this.reactions.advance(deltaSeconds);
    this.mixer?.update(deltaSeconds);
    this.updateBlink(deltaSeconds);
    this.updateGlance(deltaSeconds);
    if (!this.clipIsDriving()) this.updatePose(deltaSeconds);
    this.applyMouth();
    this.applyFace(deltaSeconds);
    this.resetSpringsAfterFirstPose(this.vrm);
    this.vrm.update(deltaSeconds);
  }

  private resetSpringsAfterFirstPose(vrm: VRM): void {
    if (!this.springsNeedReset) return;
    this.springsNeedReset = false;
    vrm.scene.updateMatrixWorld(true);
    vrm.springBoneManager?.reset();
  }

  private updateBlink(deltaSeconds: number): void {
    const expressions = this.vrm?.expressionManager;
    if (!expressions) return;
    this.blinkIn -= deltaSeconds;
    if (this.blinkIn <= 0) {
      this.blinkAge = 0;
      this.blinkIn = between(BLINK_MIN_S, BLINK_MAX_S);
    }
    this.blinkAge += deltaSeconds;
    const progress = this.blinkAge / BLINK_DURATION_S;
    expressions.setValue("blink", progress <= 1 ? bell(progress) : 0);
  }

  private updateGlance(deltaSeconds: number): void {
    const allowed = !this.reducedMotion && this.state !== "speaking";
    if (!allowed) {
      this.glanceTarget.set(0, 0);
    } else if (this.glanceHold > 0) {
      this.glanceHold -= deltaSeconds;
      if (this.glanceHold <= 0) this.glanceTarget.set(0, 0);
    } else {
      this.glanceIn -= deltaSeconds;
      if (this.glanceIn <= 0) {
        this.glanceTarget.set(between(-GLANCE_YAW, GLANCE_YAW), between(-GLANCE_PITCH, GLANCE_PITCH));
        this.glanceHold = GLANCE_HOLD_S;
        this.glanceIn = between(GLANCE_MIN_S, GLANCE_MAX_S);
      }
    }
    const blend = 1 - Math.exp(-POSE_SMOOTHING * deltaSeconds);
    this.glance.lerp(this.glanceTarget, blend);
  }

  private updatePose(deltaSeconds: number): void {
    const target = emptyPose();
    this.addBreathing(target);
    this.addWeightShift(target);
    this.addArmsDown(target);
    this.addStateMotion(target);
    this.addGesture(target, deltaSeconds);
    this.addReaction(target);
    this.blendInto(target, deltaSeconds);
  }

  private addBreathing(target: Pose): void {
    const scale = this.reducedMotion ? 0.4 : 1;
    const wave = Math.sin(this.clock * Math.PI * 2 * BREATH_HZ);
    target.rotations.get("chest")!.x += wave * BREATH_CHEST * scale;
    target.rotations.get("spine")!.x += wave * BREATH_SPINE * scale;
  }

  private addWeightShift(target: Pose): void {
    if (this.reducedMotion) return;
    const shift = Math.sin((this.clock / SHIFT_PERIOD_S) * Math.PI * 2);
    target.rotations.get("hips")!.z += shift * SHIFT_HIPS_ROLL;
    target.rotations.get("spine")!.z -= shift * SHIFT_SPINE_COUNTER;
    target.rotations.get("chest")!.z -= shift * SHIFT_CHEST_COUNTER;
    target.rotations.get("head")!.z += shift * SHIFT_HEAD_COUNTER;
  }

  private addArmsDown(target: Pose): void {
    this.setArm(target, "left", relaxedArm("left", this.armSpread));
    this.setArm(target, "right", relaxedArm("right", this.armSpread));
  }

  private measureArm(vrm: VRM, side: ArmSide): ArmRest {
    const lower = vrm.humanoid.getNormalizedBoneNode(`${side}LowerArm`);
    const hand = vrm.humanoid.getNormalizedBoneNode(`${side}Hand`);
    if (!lower || !hand) return T_POSE_REST;
    return measureArmRest(lower.position, hand.position);
  }

  private setArm(target: Pose, side: ArmSide, absolute: ArmAngles): void {
    const angles = relativeToRest(absolute, side, this.armRests[side]);
    target.rotations.get(`${side}UpperArm`)!.set(angles.upper.x, angles.upper.y, angles.upper.z);
    target.rotations.get(`${side}LowerArm`)!.set(angles.lower.x, angles.lower.y, angles.lower.z);
  }

  private addStateMotion(target: Pose): void {
    const head = target.rotations.get("head")!;
    head.y += this.glance.x;
    head.x += this.glance.y;
    if (this.state === "thinking") {
      head.x += -0.05;
      head.z += 0.04;
    }
    if (this.state === "speaking" && !this.reducedMotion) {
      head.x += Math.sin((this.clock / NOD_PERIOD_S) * Math.PI * 2) * 0.025;
    }
  }

  private addGesture(target: Pose, deltaSeconds: number): void {
    if (!this.gesture) return;
    this.gesture.age += deltaSeconds;
    const duration = GESTURE_DURATION_S[this.gesture.name];
    const progress = this.gesture.age / duration;
    if (progress >= 1) {
      this.gesture = null;
      return;
    }
    const weight = bell(progress);
    const head = target.rotations.get("head")!;
    switch (this.gesture.name) {
      case "tilt":
        head.z += 0.22 * weight;
        break;
      case "check":
        head.z += 0.12 * weight;
        head.x += -0.1 * weight;
        target.rotations.get("chest")!.x += -0.03 * weight;
        break;
      case "bounce":
        target.hipsLift += 0.025 * Math.abs(Math.sin(progress * Math.PI * 3)) * weight;
        break;
      case "wave":
        this.setArm(target, "right", waveArm(progress, this.armSpread));
        break;
    }
  }

  private addReaction(target: Pose): void {
    const reaction = this.reactions.frame(this.reducedMotion);
    if (!reaction) return;
    for (const [bone, angles] of Object.entries(reaction.bones)) {
      const rotation = target.rotations.get(bone as VRMHumanBoneName)!;
      rotation.x += angles.x;
      rotation.y += angles.y;
      rotation.z += angles.z;
    }
    target.hipsLift += reaction.hipsLift;
  }

  private blendInto(target: Pose, deltaSeconds: number): void {
    const blend = 1 - Math.exp(-POSE_SMOOTHING * deltaSeconds);
    for (const [bone, desired] of target.rotations) {
      const node = this.vrm?.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      const current = this.pose.rotations.get(bone)!;
      current.x += (desired.x - current.x) * blend;
      current.y += (desired.y - current.y) * blend;
      current.z += (desired.z - current.z) * blend;
      const local = inFrame(current, this.mirroredFrame);
      node.rotation.set(local.x, local.y, local.z);
    }
    this.pose.hipsLift += (target.hipsLift - this.pose.hipsLift) * blend;
    const hips = this.vrm?.humanoid.getNormalizedBoneNode("hips");
    if (hips) hips.position.y = this.pose.hipsLift + this.hipsRestHeight();
  }

  private hipsRestHeight(): number {
    const hips = this.vrm?.humanoid.getNormalizedBoneNode("hips");
    if (!hips) return 0;
    if (this.restHipsY === null) this.restHipsY = hips.position.y;
    return this.restHipsY;
  }

  private springsNeedReset = false;
  private restHipsY: number | null = null;
  private mirroredFrame = false;
  private armSpread = 0;
  private armRests: Record<ArmSide, ArmRest> = { left: T_POSE_REST, right: T_POSE_REST };

  private applyFace(deltaSeconds: number): void {
    const expressions = this.vrm?.expressionManager;
    if (!expressions) return;
    const reaction = this.state === "speaking" ? null : this.reactions.frame(this.reducedMotion);
    this.face = easeFace(this.face, reaction?.face ?? this.faceTarget, deltaSeconds);
    for (const name of FACE_EXPRESSIONS) expressions.setValue(name, this.face[name]);
  }

  private applyMouth(): void {
    const expressions = this.vrm?.expressionManager;
    if (!expressions) return;
    for (const shape of MOUTH_SHAPES) expressions.setValue(shape, this.mouth[shape]);
  }
}
