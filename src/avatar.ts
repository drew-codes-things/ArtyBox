import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRM, VRMLoaderPlugin, VRMUtils, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, createVRMAnimationClip, type VRMAnimation } from "@pixiv/three-vrm-animation";
import { BLOCKED_URL, STANDARD_MODEL_LIMITS, isAllowedModelUrl, modelFileProblem, type ModelLimits } from "./addons/modelguard";
import { applyVisibility, restoreVisibility, type VisibilityRules } from "./addons/outfit";
import type { ItemAttach } from "./addons/manifest";
import { LatestOnly } from "./latest";
import { ARM_DOWN_ANGLE, T_POSE_REST, armSpreadFor, inFrame, isMirroredFrame, measureArmRest, mirrorArm, relativeToRest, relaxedArm, waveArm, waveRaise, type ArmAngles, type ArmRest, type ArmSide } from "./wave";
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
import type { Move } from "./moves/format";
import { MovePlayer, fittedTo } from "./moves/player";
import { ChangeCover } from "./changecover";
import { OutfitSwap, type CoverFrame } from "./outfitswap";
import { RoomFade } from "./roomfade";
import type { OutfitChange } from "./addons/change";
import { ReactionTrack } from "./reactions";
import { PHOTO_NEUTRAL_FACE, capturePose, photoFace, restorePose, type PhotoLook, type PhotoPose, type PoseSnapshot } from "./photo";
import type { TouchArea, TouchSide } from "./bodyarea";

const MAX_REST_UPPER_FOR_SPREAD = 0.35;
const HAND_BAND_MARGIN = 0.1;
const HAND_BAND_TOP_SHARE = 0.6;

export type AvatarState = "listening" | "thinking" | "speaking";
export type GestureName = CueGesture | "check";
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
export const CLIP_SPACING_S = 2;
const CHECK_COOLDOWN_S = 6;
const NOD_PERIOD_S = 2.4;
const SHIFT_PERIOD_S = 11;
const SHIFT_HIPS_ROLL = 0.025;
const SHIFT_SPINE_COUNTER = 0.015;
const SHIFT_CHEST_COUNTER = 0.01;
const SHIFT_HEAD_COUNTER = 0.012;
const NAP_HEAD_DROP = 0.38;
const NAP_CHEST_DROP = 0.06;
const MIN_BODY_SCALE = 0.5;
const MOUTH_SHAPES = ["aa", "ih", "ou", "ee", "oh"] as const;
const PHOTO_WAVE_PROGRESS = 0.5;
const PHOTO_TILT = 0.22;

interface PhotoHold {
  look: PhotoLook;
  saved: { pose: PoseSnapshot; expressions: Map<string, number> } | null;
}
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
const UPRIGHT = new THREE.Vector3(0, 1, 0);
const NORMAL_PACE = 1;

function repetition(loop: boolean): [THREE.AnimationActionLoopStyles, number] {
  return loop ? [THREE.LoopRepeat, Infinity] : [THREE.LoopOnce, 1];
}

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
  isNapping = false;
  onReadyChange: () => void = () => undefined;
  isShown: () => boolean = () => true;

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
  private readonly moves = new MovePlayer();
  private readonly swaps = new OutfitSwap();
  private readonly roomFade = new RoomFade();
  private isInRoom = false;
  private readonly cover = new ChangeCover(this.root);
  private coverHeight: number | null = null;
  private readonly turnLayer = new PoseLayer();
  private changeClip: THREE.AnimationClip | null = null;
  private isMoveOfChange = false;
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
  private readonly reactions = new ReactionTrack();
  private photo: PhotoHold | null = null;
  private cachedScale: number | null = null;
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

  get isLoading(): boolean {
    return !this.loads.isLatest(this.settledLoad);
  }

  settleLoad(ticket: number): void {
    if (this.loads.isLatest(ticket)) this.settledLoad = ticket;
    this.onReadyChange();
  }

  get isReady(): boolean {
    return this.vrm !== null && !this.isLoading;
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
    this.restHips = vrm.humanoid.getNormalizedBoneNode("hips")?.position.clone() ?? new THREE.Vector3();
    this.springsNeedReset = true;
    this.cachedScale = null;
    this.reactions.stop();
    if (this.photo) this.photo.saved = null;
    this.speechBody.attach(vrm, this.mirroredFrame);
    this.moves.attach(vrm, this.mirroredFrame);
  }

  private humanoidJoints(vrm: VRM): THREE.Object3D[] {
    const bones = Object.keys(vrm.humanoid.humanBones) as VRMHumanBoneName[];
    return bones.flatMap((bone) => vrm.humanoid.getNormalizedBoneNode(bone) ?? []);
  }

  dispose(): void {
    if (!this.vrm) return;
    this.endChangeAtOnce();
    this.moves.cancel();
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
    if (state === "speaking") this.finishChange();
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
    const body = !this.isGesturing() && !this.bodyHeld;
    const face = this.state !== "speaking";
    if ((!body && !face) || !this.reactions.start(area, side)) return null;
    if (body && face) return "all";
    return body ? "body" : "face";
  }

  holdForPhoto(look: PhotoLook): void {
    this.endChangeAtOnce();
    this.reactions.stop();
    const struck = this.photo?.look.pose ?? "current";
    this.photo = { look, saved: this.photo?.saved ?? null };
    this.look += 1;
    if (!this.vrm) return;
    this.applyPhoto(this.vrm, this.photo, 0);
    if (look.pose !== struck) this.settleSprings(this.vrm);
  }

  releasePhoto(): void {
    const saved = this.photo?.saved;
    if (this.photo) this.look += 1;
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
      expressions: new Map(this.photoExpressionNames().map((name) => [name, expressions?.getValue(name) ?? 0])),
    };
    restorePose(hold.saved.pose);
    if (hold.look.pose !== "current") this.strikePose(vrm, hold.look.pose);
    const chosen = hold.look.expression === "current" ? null : photoFace(hold.look.expression);
    for (const [name, saved] of hold.saved.expressions) {
      expressions?.setValue(name, chosen ? (chosen[name] ?? 0) : saved);
    }
    this.resetSpringsAfterFirstPose(vrm);
    vrm.update(deltaSeconds);
  }

  private photoExpressionNames(): string[] {
    return [...new Set([...MOUTH_SHAPES, ...Object.keys(PHOTO_NEUTRAL_FACE), ...this.faces.expressionNames(), "blink"])];
  }

  private humanoidNodes(vrm: VRM): THREE.Object3D[] {
    const names = Object.keys(vrm.humanoid.normalizedHumanBones) as VRMHumanBoneName[];
    return names.map((name) => vrm.humanoid.getNormalizedBoneNode(name)).filter((node) => node !== null);
  }

  private strikePose(vrm: VRM, pose: Exclude<PhotoPose, "current">): void {
    for (const node of this.humanoidNodes(vrm)) node.quaternion.identity();
    vrm.humanoid.getNormalizedBoneNode("hips")?.position.copy(this.restHips);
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
    if (this.photo) return false;
    if (this.gesture?.name === "wave") return true;
    return this.clipIsDriving() && this.activeAction?.getClip().name === "wave";
  }

  needsWholeBody(): boolean {
    if (this.moves.active) return this.moves.wholeBody;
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
    if (this.activeAction?.getClip() === clip && this.activeAction.isRunning() && this.activeAction.timeScale === NORMAL_PACE) {
      this.activeAction.setLoop(...repetition(loop));
      this.changeClip = null;
      return true;
    }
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

  private runClip(clip: THREE.AnimationClip, loop: boolean, pace = NORMAL_PACE): boolean {
    if (!this.mixer) return false;
    this.beginClipChange();
    const next = this.mixer.clipAction(clip);
    next.reset();
    next.setLoop(...repetition(loop));
    next.clampWhenFinished = false;
    next.timeScale = pace;
    next.play();
    this.activeAction = next;
    this.changeClip = null;
    this.sinceClipStart = 0;
    if (!this.isCalmClip(clip)) {
      this.sinceMovingStart = 0;
      this.gesture = null;
      this.moves.cancel();
    }
    return true;
  }

  private beginClipChange(): void {
    this.turnLayer.restore();
    if (this.reducedMotion || this.springsNeedReset) this.clipFade.cancel();
    else this.clipFade.begin();
    this.restoreLayers();
    this.mixer?.stopAllAction();
    this.returnTo = null;
  }

  releasePose(): void {
    this.restoreLayers();
  }

  private restoreLayers(): void {
    this.turnLayer.restore();
    this.clipFade.restore();
    this.moves.restore();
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
    if (action.time + deltaSeconds * action.timeScale < action.getClip().duration) return;
    this.returnToEarlierClip();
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

  hasBone(name: string): boolean {
    return Boolean(this.vrm?.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName));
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
    this.cachedScale = null;
  }

  private measureArmSpread(vrm: VRM): number {
    const upper = vrm.humanoid.getNormalizedBoneNode("rightUpperArm");
    const lower = vrm.humanoid.getNormalizedBoneNode("rightLowerArm");
    const hand = vrm.humanoid.getNormalizedBoneNode("rightHand");
    const hips = vrm.humanoid.getNormalizedBoneNode("hips");
    if (!upper || !lower || !hand || !hips) return 0;
    if (this.armRests.right.upper > MAX_REST_UPPER_FOR_SPREAD) return 0;
    return this.withStraightBody(() => this.withRestingPose(vrm, () => this.spreadFromShape(vrm, upper, lower, hand, hips)));
  }

  private withRestingPose<Result>(vrm: VRM, measure: () => Result): Result {
    const wasNeverPosed = this.springsNeedReset;
    if (wasNeverPosed) return measure();
    const { humanoid } = vrm;
    const bones = Object.keys(humanoid.humanBones) as VRMHumanBoneName[];
    const shown = capturePose([...this.humanoidNodes(vrm), ...bones.flatMap((bone) => humanoid.getRawBoneNode(bone) ?? [])]);
    humanoid.resetNormalizedPose();
    humanoid.update();
    try {
      return measure();
    } finally {
      restorePose(shown);
    }
  }

  private withStraightBody<Result>(measure: () => Result): Result {
    const position = this.root.position.clone();
    const rotation = this.root.rotation.clone();
    const parent = this.root.parent;
    this.root.removeFromParent();
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    try {
      return measure();
    } finally {
      this.root.position.copy(position);
      this.root.rotation.copy(rotation);
      parent?.add(this.root);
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
    if (!this.vrm || this.isGesturing()) return false;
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

  canShowMoves(): boolean {
    const isHeldByLoop = this.keepsTheBody() && this.activeAction!.loop !== THREE.LoopOnce;
    return this.isReady && !this.reducedMotion && !this.bodyHeld && !isHeldByLoop;
  }

  playMove(move: Move): boolean {
    if (!this.vrm || this.reducedMotion || this.bodyHeld || this.isGesturing()) return false;
    if (!this.moves.play(move, this.armSpread)) return false;
    this.isMoveOfChange = false;
    return true;
  }

  playCuedMove(move: Move): boolean {
    const name = JSON.stringify(move.steps);
    if (!this.gate.allows(name, this.clock) || !this.playMove(move)) return false;
    this.gate.noteCued(name, this.clock);
    return true;
  }

  stopMove(): void {
    this.finishChange();
    this.moves.stop();
  }

  get isChanging(): boolean {
    return this.swaps.active || this.roomFade.active;
  }

  get inRoom(): boolean {
    return this.isInRoom;
  }

  set inRoom(inRoom: boolean) {
    this.endChangeAtOnce();
    this.isInRoom = inRoom;
  }

  swapUnannounced(swap: () => void): void {
    if (!this.fadesInRoom(swap)) swap();
  }

  private fadesInRoom(swap: () => void): boolean {
    if (!this.isInRoom || !this.vrm) return false;
    this.roomFade.ask(swap);
    return true;
  }

  playChange(change: OutfitChange | null, swap: () => void): boolean {
    if (this.fadesInRoom(swap)) return true;
    this.finishChange();
    const isAnimated = change !== null && this.canAnimateChange() && (this.startChangeMotion(change) || change.cover !== "none");
    if (isAnimated) this.swaps.begin(change, swap);
    else swap();
    return isAnimated;
  }

  finishChange(): void {
    if (!this.swaps.active) return;
    this.turnLayer.restore();
    this.stopChangeMotion();
    this.swaps.finish();
  }

  private endChangeAtOnce(): void {
    this.finishChange();
    this.roomFade.finish();
    this.turnLayer.restore();
    this.swaps.clearCover();
    this.removeCover();
  }

  canAnimateChange(): boolean {
    return this.vrm !== null && !this.photo && !this.reducedMotion && !this.bodyHeld && this.state !== "speaking" && this.isShown();
  }

  private startChangeMotion({ animationId, move, seconds }: OutfitChange): boolean {
    this.changeClip = null;
    this.isMoveOfChange = false;
    if (move) {
      this.isMoveOfChange = this.playMove(fittedTo(move, seconds));
      return this.isMoveOfChange;
    }
    const clip = animationId === null ? undefined : this.userClips.get(animationId);
    if (!clip || clip.duration <= 0 || this.sinceMovingStart < CLIP_SPACING_S) return false;
    const interrupted = this.clipIsDriving() && this.activeAction!.loop !== THREE.LoopOnce ? this.activeAction!.getClip() : this.returnTo;
    this.runClip(clip, false, clip.duration / seconds);
    this.returnTo = interrupted === clip ? null : interrupted;
    this.changeClip = clip;
    return true;
  }

  private stopChangeMotion(): void {
    if (this.isMoveOfChange) this.moves.stop();
    const isPickedByViewer = this.waitingClip?.clip === this.changeClip;
    if (this.changeClip !== null && !isPickedByViewer && this.activeAction?.getClip() === this.changeClip) this.returnToEarlierClip();
    this.changeClip = null;
    this.isMoveOfChange = false;
  }

  private returnToEarlierClip(): void {
    if (this.returnTo) this.runClip(this.returnTo, true);
    else this.endClips();
  }

  private updateChange(deltaSeconds: number): void {
    if (this.isInRoom) {
      this.roomFade.advance(deltaSeconds);
      this.showCover({ turn: 0, veil: this.roomFade.veil, glitter: false }, deltaSeconds);
      return;
    }
    if (this.reducedMotion) this.endChangeAtOnce();
    else if (this.bodyHeld) this.finishChange();
    this.swaps.advance(deltaSeconds);
    this.showCover(this.swaps.frame, deltaSeconds);
  }

  private showCover(frame: Readonly<CoverFrame>, deltaSeconds: number): void {
    if (frame.veil > 0) this.cover.show(frame, (this.coverHeight ??= this.standingHeight()), deltaSeconds);
    else this.removeCover();
  }

  private removeCover(): void {
    this.cover.remove();
    this.coverHeight = null;
  }

  private standingHeight(): number {
    const { vrm } = this;
    if (!vrm) return REFERENCE_BODY_HEIGHT;
    const measure = (): number => {
      this.root.updateMatrixWorld(true);
      return this.bodyHeight();
    };
    return this.withStraightBody(() => this.withRestingPose(vrm, measure));
  }

  private turnForChange(): void {
    const { turn } = this.swaps.frame;
    const hips = this.vrm?.humanoid.getNormalizedBoneNode("hips");
    if (turn === 0 || !hips) return;
    this.turnLayer.keep(hips);
    hips.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(UPRIGHT, turn));
  }

  isGesturing(): boolean {
    return this.gesture !== null || this.waitingClip !== null || this.moves.active || this.keepsTheBody();
  }

  private markGesture(name: GestureName): void {
    if (BIG_GESTURES.has(name)) this.lastBigGestureAt = this.clock;
    if (name === "check") this.lastCheckAt = this.clock;
  }

  update(deltaSeconds: number, realSeconds = deltaSeconds): void {
    if (!this.vrm) return;
    if (this.photo) {
      this.applyPhoto(this.vrm, this.photo, deltaSeconds);
      return;
    }
    this.clock += deltaSeconds;
    this.sinceClipStart += realSeconds;
    this.sinceMovingStart += realSeconds;
    this.reactions.advance(deltaSeconds);
    this.finishEndingClip(deltaSeconds);
    this.startWaitingClip();
    this.restoreLayers();
    this.updateChange(deltaSeconds);
    this.holdStillIfAsked();
    this.mixer?.update(deltaSeconds);
    this.updateBlink(deltaSeconds);
    this.updateGlance(deltaSeconds);
    this.ageGesture(deltaSeconds);
    if (this.clipIsDriving()) this.layerOverClip();
    else this.updatePose(deltaSeconds);
    this.updateSpeechMotion(deltaSeconds);
    this.updateMove(deltaSeconds);
    this.clipFade.apply(deltaSeconds);
    this.turnForChange();
    this.applyMouth();
    this.applyFace(deltaSeconds);
    this.resetSpringsAfterFirstPose(this.vrm);
    this.vrm.update(deltaSeconds);
  }

  private updateMove(deltaSeconds: number): void {
    if (this.bodyHeld) this.moves.cancel();
    else if (this.reducedMotion) this.moves.stop();
    this.moves.apply(deltaSeconds);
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
    this.settleSprings(vrm);
  }

  private settleSprings(vrm: VRM): void {
    vrm.update(0);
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
    const blink = progress <= 1 ? bell(progress) : 0;
    expressions.setValue("blink", this.isNapping ? 1 : blink);
  }

  private updateGlance(deltaSeconds: number): void {
    const allowed = !this.reducedMotion && !this.isNapping && this.state !== "speaking";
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
    head.y += this.glance.x + this.lookYaw;
    head.x += this.glance.y;
    if (this.isNapping) {
      head.x += NAP_HEAD_DROP;
      target.rotations.get("chest")!.x += NAP_CHEST_DROP;
    }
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

  private addReaction(target: Pose): void {
    const reaction = this.reactions.frame(this.reducedMotion);
    if (!reaction || this.keepsTheBody() || this.bodyHeld) return;
    for (const [bone, angles] of Object.entries(reaction.bones)) {
      const rotation = target.rotations.get(bone as VRMHumanBoneName)!;
      rotation.x += angles.x;
      rotation.y += angles.y;
      rotation.z += angles.z;
    }
    target.hipsLift += reaction.hipsLift;
  }

  private layerOverClip(): void {
    this.layerGestureOverClip();
    if (!this.reactions.isActive) return;
    const offsets = emptyPose();
    this.addReaction(offsets);
    this.addOffsetsOverClip(offsets);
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
    if (hips) hips.position.y = this.pose.hipsLift + this.restHips.y;
  }

  private springsNeedReset = false;
  private restHips = new THREE.Vector3();
  private mirroredFrame = false;
  private armSpread = 0;
  private armRests: Record<ArmSide, ArmRest> = { left: T_POSE_REST, right: T_POSE_REST };

  private applyFace(deltaSeconds: number): void {
    const expressions = this.vrm?.expressionManager;
    if (!expressions) return;
    const reaction = this.state === "speaking" ? null : this.reactions.frame(this.reducedMotion);
    this.face = easeFace(this.face, reaction?.face ?? this.faces.faceFor(this.feeling, this.state === "speaking"), deltaSeconds);
    for (const [name, weight] of Object.entries(this.face)) expressions.setValue(name, weight);
  }

  private applyMouth(): void {
    const expressions = this.vrm?.expressionManager;
    if (!expressions) return;
    const mouth = nearestShapes(this.mouth, expressions.expressionMap);
    for (const shape of MOUTH_SHAPES) expressions.setValue(shape, mouth[shape]);
  }
}
