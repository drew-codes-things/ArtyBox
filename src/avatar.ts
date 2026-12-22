import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRM, VRMLoaderPlugin, VRMUtils, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, createVRMAnimationClip, type VRMAnimation } from "@pixiv/three-vrm-animation";
import { BLOCKED_URL, STANDARD_MODEL_LIMITS, isAllowedModelUrl, modelFileProblem, type ModelLimits } from "./addons/modelguard";
import { applyVisibility, restoreVisibility, type VisibilityRules } from "./addons/outfit";
import type { ItemAttach } from "./addons/manifest";
import { LatestOnly } from "./latest";
import { ARM_DOWN_ANGLE, T_POSE_REST, armSpreadFor, inFrame, isMirroredFrame, measureArmRest, relativeToRest, relaxedArm, waveArm, waveRaise, type ArmAngles, type ArmRest, type ArmSide } from "./wave";
import { CROWN_ABOVE_HEAD_BONE, REFERENCE_BODY_HEIGHT } from "./framing";
import { halfWidthInBand } from "./bodywidth";
import { CLOSED_MOUTH, type MouthWeights } from "./visemes";
import { nearestShapes } from "./mouthshape";
import { ModelFaces, NEUTRAL_FACE, easeFace, type FaceWeights } from "./expression";
import { NO_FEELING, type CueGesture, type Feeling } from "./cues/protocol";
import { GestureGate } from "./cues/gesturegate";
import { SpeechMotion } from "./speechmotion";
import { SpeechOverlay } from "./speechoverlay";
import { PoseFade, PoseLayer } from "./poselayers";

const MAX_REST_UPPER_FOR_SPREAD = 0.35;
const HAND_BAND_MARGIN = 0.1;
const HAND_BAND_TOP_SHARE = 0.6;

export type AvatarState = "listening" | "thinking" | "speaking";
export type GestureName = CueGesture | "check";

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
export const CLIP_SPACING_S = 2;
const CHECK_COOLDOWN_S = 6;
const NOD_PERIOD_S = 2.4;
const SHIFT_PERIOD_S = 11;
const SHIFT_HIPS_ROLL = 0.025;
const SHIFT_SPINE_COUNTER = 0.015;
const SHIFT_CHEST_COUNTER = 0.01;
const SHIFT_HEAD_COUNTER = 0.012;
const MIN_BODY_SCALE = 0.5;
const NOD_ANGLE = 0.24;
const SHAKE_ANGLE = 0.32;

const GESTURE_DURATION_S: Record<GestureName, number> = { wave: 2.2, tilt: 1.4, bounce: 0.9, check: 1.6, nod: 1.4, shake: 1.4 };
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

export interface ClipPlayback {
  loop: boolean;
  holdsStill: boolean;
  calm: boolean;
}

const PLAY_ONCE: ClipPlayback = { loop: false, holdsStill: false, calm: false };

export interface AvatarOptions {
  reducedMotion: boolean;
}

export class Avatar {
  readonly root = new THREE.Group();
  vrm: VRM | null = null;
  modelGeneration = 0;
  look = 0;
  modelSource: string | Blob | null = null;
  visibilityRules: VisibilityRules | null = null;
  reducedMotion: boolean;
  lookYaw = 0;
  bodyMotionStrength = 1;
  bodyHeld = false;
  onReadyChange: () => void = () => undefined;

  private readonly itemBlobs = new WeakMap<THREE.Object3D, Blob>();
  private readonly itemLooks = new Map<string, { blob: Blob; attach: ItemAttach }>();

  private readonly speechBody = new SpeechOverlay(new SpeechMotion(Math.floor(Math.random() * 2 ** 32)));
  private speechLevel = 0;
  private spokenText = "";
  private mixer: THREE.AnimationMixer | null = null;
  private clips = new Map<string, THREE.AnimationClip>();
  private userClips = new Map<string, THREE.AnimationClip>();
  private stillUnderReducedMotion = new WeakSet<THREE.AnimationClip>();
  private calmClips = new WeakSet<THREE.AnimationClip>();
  private returnTo: THREE.AnimationClip | null = null;
  private waitingClip: { clip: THREE.AnimationClip; loop: boolean } | null = null;
  private sinceClipStart = Infinity;
  private sinceMovingStart = Infinity;
  private readonly clipFade = new PoseFade();
  private readonly gestureLayer = new PoseLayer();
  private settledLoad = 0;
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
  private lastBigGestureAt = -Infinity;
  private lastCheckAt = -Infinity;
  private mouth: MouthWeights = { ...CLOSED_MOUTH };
  private readonly gate = new GestureGate();
  private faces = new ModelFaces(null);
  private face: FaceWeights = NEUTRAL_FACE;
  private feeling: Feeling = NO_FEELING;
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
    const ticket = this.loads.begin();
    this.onReadyChange();
    return ticket;
  }

  settleLoad(ticket: number): void {
    if (this.loads.isLatest(ticket)) this.settledLoad = ticket;
    this.onReadyChange();
  }

  get isReady(): boolean {
    return this.vrm !== null && this.loads.isLatest(this.settledLoad);
  }

  isCurrentLoad(ticket: number): boolean {
    return this.loads.isLatest(ticket);
  }

  async loadFromUrl(url: string, fallbacks: readonly string[] = [], ticket: number = this.reserveLoad()): Promise<boolean> {
    let firstError: unknown = null;
    try {
      for (const candidate of [url, ...fallbacks]) {
        try {
          return this.adoptLoaded(ticket, await this.loadOwnUrl(candidate), candidate, null, candidate);
        } catch (error) {
          firstError ??= error;
        }
      }
      throw firstError;
    } finally {
      this.settleLoad(ticket);
    }
  }

  async loadFromFile(
    file: File,
    rules: VisibilityRules | null = null,
    limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS,
    ticket: number = this.reserveLoad(),
  ): Promise<boolean> {
    try {
      return this.adoptLoaded(ticket, await this.loadCheckedBlob(file, limits), file.name, rules, file);
    } finally {
      this.settleLoad(ticket);
    }
  }

  private adoptLoaded(ticket: number, gltf: GLTF, label: string, rules: VisibilityRules | null, source: string | Blob): boolean {
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) throw new Error(`${label} is not a VRM file`);
    if (!this.loads.claim(ticket)) {
      VRMUtils.deepDispose(vrm.scene);
      return false;
    }
    this.adopt(vrm);
    this.modelSource = source;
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
    this.look += 1;
    this.faces = new ModelFaces(vrm.expressionManager);
    this.face = NEUTRAL_FACE;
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
    this.itemLooks.clear();
    this.activeAction = null;
    this.returnTo = null;
    this.waitingClip = null;
    this.sinceClipStart = Infinity;
    this.sinceMovingStart = Infinity;
    this.clipFade.attach(this.humanoidJoints(vrm));
    this.restHipsY = null;
    this.springsNeedReset = true;
    this.speechBody.attach(vrm, this.mirroredFrame);
  }

  private humanoidJoints(vrm: VRM): THREE.Object3D[] {
    const bones = Object.keys(vrm.humanoid.humanBones) as VRMHumanBoneName[];
    return bones.flatMap((bone) => vrm.humanoid.getNormalizedBoneNode(bone) ?? []);
  }

  dispose(): void {
    if (!this.vrm) return;
    this.mixer?.stopAllAction();
    this.root.remove(this.vrm.scene);
    VRMUtils.deepDispose(this.vrm.scene);
    this.vrm = null;
    this.mixer = null;
    this.modelSource = null;
    this.itemLooks.clear();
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

  setSpeech(level: number, spokenText: string): void {
    this.speechLevel = level;
    this.spokenText = spokenText;
  }

  stopSpeechMotion(): void {
    this.speechBody.motion.interrupt();
  }

  setFeeling(feeling: Feeling): void {
    this.feeling = feeling;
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

  async loadUserClip(id: string, blob: Blob, isStillWanted: () => boolean = () => true): Promise<void> {
    if (!this.vrm) throw new Error("load a VRM before adding animations");
    const gltf = await this.loadCheckedBlob(blob);
    const animations = gltf.userData.vrmAnimations as VRMAnimation[] | undefined;
    if (!animations || animations.length === 0) throw new Error("the file holds no VRM animation");
    if (isStillWanted()) this.addUserClip(id, createVRMAnimationClip(animations[0], this.vrm));
  }

  addUserClip(id: string, clip: THREE.AnimationClip): void {
    this.userClips.set(id, clip);
  }

  clearUserClips(isKept: (id: string) => boolean = () => false): void {
    for (const [id, clip] of this.userClips) {
      if (isKept(id)) continue;
      if (this.activeAction?.getClip() === clip) this.endClips();
      if (this.waitingClip?.clip === clip) this.waitingClip = null;
      if (this.returnTo === clip) this.returnTo = null;
      this.mixer?.uncacheClip(clip);
      this.userClips.delete(id);
    }
  }

  hasUserClip(id: string): boolean {
    return this.userClips.has(id);
  }

  playUserClip(id: string, playback: ClipPlayback = PLAY_ONCE): boolean {
    const clip = this.userClips.get(id);
    if (!clip) return false;
    if (playback.holdsStill) this.stillUnderReducedMotion.add(clip);
    if (playback.calm) this.calmClips.add(clip);
    return this.chooseClip(clip, playback.loop);
  }

  isWaving(): boolean {
    if (this.gesture?.name === "wave") return true;
    return this.clipIsDriving() && this.activeAction?.getClip().name === "wave";
  }

  needsWholeBody(): boolean {
    if (this.gesture) return BIG_GESTURES.has(this.gesture.name);
    if (!this.activeAction?.isRunning()) return false;
    const clip = this.activeAction.getClip();
    const bigGesture = [...BIG_GESTURES].some((name) => this.clips.get(name) === clip);
    return bigGesture || [...this.userClips.values()].includes(clip);
  }

  hasClip(name: string): boolean {
    return this.clips.has(name);
  }

  playClip(name: string, loop: boolean): boolean {
    const clip = this.clips.get(name);
    return clip !== undefined && this.chooseClip(clip, loop);
  }

  private chooseClip(clip: THREE.AnimationClip, loop: boolean): boolean {
    if (!this.mixer) return false;
    this.waitingClip = null;
    if (this.activeAction?.getClip() === clip && this.activeAction.isRunning()) return true;
    if (this.sinceClipStart >= CLIP_SPACING_S) return this.runClip(clip, loop);
    this.waitingClip = { clip, loop };
    return true;
  }

  private startWaitingClip(): void {
    const waiting = this.waitingClip;
    if (!waiting || this.sinceClipStart < CLIP_SPACING_S) return;
    this.waitingClip = null;
    this.runClip(waiting.clip, waiting.loop);
  }

  private runClip(clip: THREE.AnimationClip, loop: boolean): boolean {
    if (!this.mixer) return false;
    this.beginClipChange();
    const next = this.mixer.clipAction(clip);
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = false;
    next.play();
    this.activeAction = next;
    this.sinceClipStart = 0;
    if (!this.isCalmClip(clip)) {
      this.sinceMovingStart = 0;
      this.gesture = null;
    }
    return true;
  }

  private beginClipChange(): void {
    if (this.reducedMotion || this.springsNeedReset) this.clipFade.cancel();
    else this.clipFade.begin();
    this.restoreLayers();
    this.mixer?.stopAllAction();
    this.returnTo = null;
  }

  private restoreLayers(): void {
    this.clipFade.restore();
    this.speechBody.restore();
    this.gestureLayer.restore();
  }

  private isCalmClip(clip: THREE.AnimationClip): boolean {
    return clip === this.clips.get("idle") || this.calmClips.has(clip);
  }

  private keepsTheBody(): boolean {
    return this.clipIsDriving() && !this.isCalmClip(this.activeAction!.getClip());
  }

  private finishEndingClip(deltaSeconds: number): void {
    const action = this.activeAction;
    if (!action || action.loop !== THREE.LoopOnce || action.paused) return;
    if (action.time + deltaSeconds < action.getClip().duration) return;
    if (this.returnTo) this.runClip(this.returnTo, true);
    else this.endClips();
  }

  settleInIdle(): void {
    this.waitingClip = null;
    if (this.keepsTheBody()) {
      if (this.returnTo) this.runClip(this.returnTo, true);
      else {
        const idle = this.clips.get("idle");
        this.endClips();
        if (idle) this.runClip(idle, true);
      }
    }
    this.clipFade.cancel();
  }

  async loadItemScene(blob: Blob): Promise<THREE.Object3D> {
    const { scene } = await this.loadCheckedBlob(blob);
    this.itemBlobs.set(scene, blob);
    return scene;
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
    this.look += 1;
    const blob = this.itemBlobs.get(scene);
    if (blob) this.itemLooks.set(id, { blob, attach });
    return true;
  }

  detachItem(id: string): void {
    const scene = this.attachedItems.get(id);
    if (!scene) return;
    scene.removeFromParent();
    VRMUtils.deepDispose(scene);
    this.attachedItems.delete(id);
    this.look += 1;
    this.itemLooks.delete(id);
  }

  attachedLooks(): { blob: Blob; attach: ItemAttach }[] {
    return [...this.itemLooks.values()];
  }

  attachedItemIds(): string[] {
    return [...this.attachedItems.keys()];
  }

  applyVisibilityRules(rules: VisibilityRules | null): void {
    if (!this.vrm) return;
    this.visibilityRules = rules;
    if (rules) applyVisibility(this.vrm.scene, rules);
    else restoreVisibility(this.vrm.scene);
    this.look += 1;
    this.armSpread = this.measureArmSpread(this.vrm);
  }

  private measureArmSpread(vrm: VRM): number {
    const upper = vrm.humanoid.getNormalizedBoneNode("rightUpperArm");
    const lower = vrm.humanoid.getNormalizedBoneNode("rightLowerArm");
    const hand = vrm.humanoid.getNormalizedBoneNode("rightHand");
    const hips = vrm.humanoid.getNormalizedBoneNode("hips");
    if (!upper || !lower || !hand || !hips) return 0;
    if (this.armRests.right.upper > MAX_REST_UPPER_FOR_SPREAD) return 0;
    return this.withStraightBody(() => this.spreadFromShape(vrm, upper, lower, hand, hips));
  }

  private withStraightBody<Result>(measure: () => Result): Result {
    const position = this.root.position.clone();
    const rotation = this.root.rotation.clone();
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    try {
      return measure();
    } finally {
      this.root.position.copy(position);
      this.root.rotation.copy(rotation);
      this.root.updateMatrixWorld(true);
    }
  }

  private spreadFromShape(vrm: VRM, upper: THREE.Object3D, lower: THREE.Object3D, hand: THREE.Object3D, hips: THREE.Object3D): number {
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
    this.waitingClip = null;
    this.endClips();
  }

  private endClips(): void {
    this.beginClipChange();
    this.activeAction = null;
  }

  private clipIsDriving(): boolean {
    return this.activeAction !== null && (this.activeAction.isRunning() || this.activeAction.paused);
  }

  private holdStillIfAsked(): void {
    const action = this.activeAction;
    if (!action || !this.stillUnderReducedMotion.has(action.getClip())) return;
    action.paused = this.reducedMotion;
    if (this.reducedMotion) action.time = 0;
  }

  triggerGesture(name: GestureName): boolean {
    if (!this.vrm || this.gesture || this.waitingClip || this.keepsTheBody()) return false;
    if (this.reducedMotion && BIG_GESTURES.has(name)) return false;
    if (BIG_GESTURES.has(name) && this.clock - this.lastBigGestureAt < BIG_GESTURE_COOLDOWN_S) return false;
    if (name === "check" && this.clock - this.lastCheckAt < CHECK_COOLDOWN_S) return false;
    if (this.hasClip(name) && this.playGestureClip(name)) {
      this.markGesture(name);
      return true;
    }
    this.gesture = { name, age: 0 };
    this.markGesture(name);
    return true;
  }

  private playGestureClip(name: GestureName): boolean {
    const interrupted = this.clipIsDriving() ? this.activeAction!.getClip() : null;
    const clip = this.clips.get(name);
    if (!clip || this.sinceMovingStart < CLIP_SPACING_S || !this.runClip(clip, false)) return false;
    this.returnTo = interrupted;
    return true;
  }

  playCuedGesture(name: CueGesture): boolean {
    if (this.reducedMotion || this.bodyHeld || this.isGesturing() || !this.gate.allows(name, this.clock)) return false;
    if (!this.triggerGesture(name)) return false;
    this.gate.noteCued(name, this.clock);
    return true;
  }

  private isGesturing(): boolean {
    return this.gesture !== null || this.keepsTheBody();
  }

  private markGesture(name: GestureName): void {
    if (BIG_GESTURES.has(name)) this.lastBigGestureAt = this.clock;
    if (name === "check") this.lastCheckAt = this.clock;
  }

  update(deltaSeconds: number, realSeconds = deltaSeconds): void {
    if (!this.vrm) return;
    this.clock += deltaSeconds;
    this.sinceClipStart += realSeconds;
    this.sinceMovingStart += realSeconds;
    this.finishEndingClip(deltaSeconds);
    this.startWaitingClip();
    this.restoreLayers();
    this.holdStillIfAsked();
    this.mixer?.update(deltaSeconds);
    this.updateBlink(deltaSeconds);
    this.updateGlance(deltaSeconds);
    this.ageGesture(deltaSeconds);
    if (this.clipIsDriving()) this.layerGestureOverClip();
    else this.updatePose(deltaSeconds);
    this.updateSpeechMotion(deltaSeconds);
    this.clipFade.apply(deltaSeconds);
    this.applyMouth();
    this.applyFace(deltaSeconds);
    this.resetSpringsAfterFirstPose(this.vrm);
    this.vrm.update(deltaSeconds);
  }

  private speechStrength(): number {
    return this.reducedMotion ? 0 : this.bodyMotionStrength;
  }

  private updateSpeechMotion(deltaSeconds: number): void {
    if (this.state === "thinking") this.speechBody.motion.interrupt();
    const strength = this.isGesturing() || this.bodyHeld ? 0 : this.speechStrength();
    this.speechBody.motion.step(deltaSeconds, this.speechLevel, this.spokenText, this.state === "speaking", strength);
    this.speechBody.apply();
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
    this.addGesture(target);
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
    head.y += this.glance.x + this.lookYaw;
    head.x += this.glance.y;
    if (this.state === "thinking") {
      head.x += -0.05;
      head.z += 0.04;
    }
    if (this.state === "speaking" && !this.reducedMotion && this.bodyMotionStrength <= 0) {
      head.x += Math.sin((this.clock / NOD_PERIOD_S) * Math.PI * 2) * 0.025;
    }
  }

  private ageGesture(deltaSeconds: number): void {
    if (!this.gesture) return;
    this.gesture.age += deltaSeconds;
    if (this.gesture.age >= GESTURE_DURATION_S[this.gesture.name]) this.gesture = null;
  }

  private addGesture(target: Pose): void {
    if (!this.gesture) return;
    const progress = this.gesture.age / GESTURE_DURATION_S[this.gesture.name];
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
      case "nod":
        head.x += NOD_ANGLE * Math.sin(progress * Math.PI * 4) * weight;
        break;
      case "shake":
        head.y += SHAKE_ANGLE * Math.sin(progress * Math.PI * 4) * weight;
        break;
      case "wave":
        this.setArm(target, "right", waveArm(progress, this.armSpread));
        break;
    }
  }

  private layerGestureOverClip(): void {
    if (!this.gesture) return;
    const offsets = emptyPose();
    this.addGesture(offsets);
    if (this.gesture.name === "wave") this.raiseArmOverClip(offsets, waveRaise(this.gesture.age / GESTURE_DURATION_S.wave));
    else this.addOffsetsOverClip(offsets);
  }

  private raiseArmOverClip(target: Pose, raised: number): void {
    for (const bone of ["rightUpperArm", "rightLowerArm"] as const) {
      const node = this.vrm?.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      const local = inFrame(target.rotations.get(bone)!, this.mirroredFrame);
      this.gestureLayer.keep(node);
      node.quaternion.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(local.x, local.y, local.z)), raised);
    }
  }

  private addOffsetsOverClip(offsets: Pose): void {
    for (const [bone, offset] of offsets.rotations) {
      const node = this.vrm?.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      const local = inFrame(offset, this.mirroredFrame);
      this.gestureLayer.keep(node);
      node.rotation.set(node.rotation.x + local.x, node.rotation.y + local.y, node.rotation.z + local.z);
    }
    const hips = this.vrm?.humanoid.getNormalizedBoneNode("hips");
    if (!hips) return;
    this.gestureLayer.keep(hips);
    hips.position.y += offsets.hipsLift;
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
    this.face = easeFace(this.face, this.faces.faceFor(this.feeling, this.state === "speaking"), deltaSeconds);
    for (const [name, weight] of Object.entries(this.face)) expressions.setValue(name, weight);
  }

  private applyMouth(): void {
    const expressions = this.vrm?.expressionManager;
    if (!expressions) return;
    const mouth = nearestShapes(this.mouth, expressions.expressionMap);
    for (const shape of ["aa", "ih", "ou", "ee", "oh"] as const) expressions.setValue(shape, mouth[shape]);
  }
}
