import * as THREE from "three";
import { BackgroundHost, applyBackground, type AppliedBackground, type BackgroundFrame, type BackgroundId } from "./backgrounds";
import { avatarClearDistance, closeUpFraming, easeBetween, edgeFraming, fullLengthFraming, stepWaveEase } from "./framing";
import { FlashGuard } from "./flashguard";
import { visibleArea } from "./visiblearea";
import { CLOSE_ZOOM, FULL_ZOOM, cameraPose, initialOrbit, type CameraPose, type OrbitState } from "./orbit";
import { takePicture, type PhotoBackdrop } from "./photo";
import { RenderedFrame } from "./renderedframe";
import { SceneryLayer } from "./scenery/layer";
import { SwapGate } from "./swapgate";
import type { SceneryChoice } from "./scenery/mood";
import type { Emotion } from "./cues/protocol";
import { CAMERA_FOLLOW_RATE, keepHeadInFrame, shotFraming, type Figure, type Lens } from "./shotframing";
import type { ShotName } from "./shots";
import type { Spot } from "./walk";

export type CameraMode = "close" | "full";

function readPixels(source: HTMLCanvasElement): Uint8ClampedArray | null {
  const copy = document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  const context = copy.getContext("2d");
  if (!context) return null;
  context.drawImage(source, 0, 0);
  return context.getImageData(0, 0, copy.width, copy.height).data;
}

export interface PassthroughView {
  restoreScene(): void;
  restoreView(): void;
}

interface WaitingPicture {
  take(): void;
  giveUp(reason: Error): void;
}

const DIRECTED_SMOOTHING = 1.4;
const FOV = 28;
const FOG_MARGIN = 1.5;
const SOFTENED_SHARE = 0.2;

export class Room {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 100);
  readonly renderer: THREE.WebGLRenderer;
  reducedMotion: boolean;

  private readonly background = new BackgroundHost(this.scene);
  private readonly scenery = new SceneryLayer(this.scene);
  private readonly swaps = new SwapGate();
  private readonly guard = new FlashGuard();
  private readonly frameOnCanvas: RenderedFrame;
  private backgroundLook = 0;
  private waitingPictures: WaitingPicture[] = [];
  private pendingSize: { width: number; height: number } | null = null;
  private swapClock = 0;
  private orbit: OrbitState = initialOrbit();
  private focusHeight = 1.4;
  private bodyHeight = 1.6;
  private footY = 0;
  private topY = 1.7;
  private ambience = 0;
  private clock = 0;
  private waving = false;
  private waveEase = 0;
  private inset = { left: 0, top: 0 };
  private lookTarget = new THREE.Vector3();
  private shot: ShotName | null = null;
  private figure: Figure | null = null;
  private spot: Spot = { x: 0, z: 0 };
  private topInset = 0;
  private passthrough = false;
  private isOnEdge = false;
  private readonly backgroundFrame: BackgroundFrame = { clock: 0, delta: 0, ambience: 0, reduced: false };
  appliedBackground!: AppliedBackground;
  backdrop: PhotoBackdrop = "scene";

  constructor(canvas: HTMLCanvasElement, reducedMotion: boolean, background: BackgroundId) {
    this.reducedMotion = reducedMotion;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.frameOnCanvas = new RenderedFrame(this.renderer);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    try {
      this.setBackground(background);
    } catch (error) {
      this.renderer.dispose();
      throw error;
    }
    this.resize();
    this.snapCamera();
  }

  setScenery(choice: SceneryChoice): void {
    this.scenery.setChoice(choice);
  }

  setMood(mood: Emotion): void {
    this.scenery.setMood(mood);
  }

  setBackground(id: BackgroundId): AppliedBackground {
    this.scenery.relight();
    this.appliedBackground = applyBackground(this.background, id);
    this.backgroundLook += 1;
    this.renderer.setClearColor(this.appliedBackground.clearColor, 1);
    return this.appliedBackground;
  }

  setPhotoBackdrop(backdrop: PhotoBackdrop, plainColor: string): void {
    this.backdrop = backdrop;
    this.backgroundLook += 1;
    this.background.setSceneryHidden(backdrop !== "scene");
    this.scenery.setHidden(backdrop !== "scene");
    if (backdrop === "plain") this.renderer.setClearColor(plainColor, 1);
    else this.renderer.setClearColor(this.appliedBackground.clearColor, backdrop === "clear" ? 0 : 1);
  }

  snapshot(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      this.waitingPictures.push({ take: () => resolve(this.pictureOnCanvas()), giveUp: reject });
    });
  }

  dropPictures(): void {
    for (const { giveUp } of this.waitingPictures.splice(0)) giveUp(new Error("photo mode was closed before the picture was drawn"));
  }

  private pictureOnCanvas(): Promise<Blob> {
    const canvas = this.renderer.domElement;
    return takePicture({
      contextLost: () => this.renderer.getContext().isContextLost(),
      pixels: () => readPixels(canvas),
      encode: () => new Promise((resolve) => canvas.toBlob(resolve, "image/png")),
    });
  }

  frame(focusHeight: number, bodyHeight: number, extent: { bottom: number; top: number }): void {
    this.focusHeight = focusHeight;
    this.bodyHeight = bodyHeight;
    this.footY = extent.bottom;
    this.topY = extent.top;
    this.keepFogBehindAvatar();
  }

  private keepFogBehindAvatar(): void {
    this.background.setFogFloor(avatarClearDistance(this.bodyHeight, FOV, this.camera.aspect, FOG_MARGIN));
  }

  setCameraMode(mode: CameraMode): void {
    this.orbit = { ...this.orbit, zoom: mode === "close" ? CLOSE_ZOOM : FULL_ZOOM };
  }

  standOnTheEdge(): void {
    this.isOnEdge = true;
    this.setCameraMode("full");
    this.snapCamera();
  }

  mode(): CameraMode {
    if (this.shot && this.figure) return this.shot === "full" ? "full" : "close";
    return this.orbit.zoom > (CLOSE_ZOOM + FULL_ZOOM) / 2 ? "full" : "close";
  }

  orbitState(): OrbitState {
    return this.orbit;
  }

  setOrbit(next: OrbitState): void {
    this.orbit = next;
  }

  setShot(shot: ShotName | null): void {
    this.shot = shot;
  }

  directedShot(): ShotName | null {
    return this.shot;
  }

  setSubject(figure: Figure): void {
    this.figure = figure;
  }

  setSpot(spot: Spot): void {
    this.spot = spot;
  }

  setTopInset(inset: number): void {
    this.topInset = inset;
  }

  setAmbience(level: number): void {
    this.ambience = Math.min(1, Math.max(0, level));
  }

  setViewInset(left: number, top: number): void {
    if (left === this.inset.left && top === this.inset.top) return;
    this.inset = { left, top };
    this.resize();
  }

  enterPassthrough(): PassthroughView {
    const position = this.camera.position.clone();
    const quaternion = this.camera.quaternion.clone();
    this.passthrough = true;
    this.scenery.dispose();
    this.background.setHidden(true);
    return {
      restoreScene: () => {
        this.passthrough = false;
        this.background.setHidden(false);
      },
      restoreView: () => {
        this.camera.position.copy(position);
        this.camera.quaternion.copy(quaternion);
        this.resize();
      },
    };
  }

  holdRenderer(): () => void {
    const pixelRatio = this.renderer.getPixelRatio();
    return () => {
      this.renderer.xr.enabled = false;
      this.renderer.xr.isPresenting = false;
      this.renderer.setAnimationLoop(null);
      this.renderer.setPixelRatio(pixelRatio);
      this.resize();
    };
  }

  resize(): void {
    if (this.renderer.xr?.isPresenting) return;
    const { width, height, top, keyboardOpen } = visibleArea(window.innerWidth, window.innerHeight, window.visualViewport);
    const canvas = this.renderer.domElement;
    canvas.style.top = keyboardOpen ? `${top}px` : "";
    canvas.style.height = keyboardOpen ? `${height}px` : "";
    this.pendingSize = { width, height };
    this.camera.aspect = width / height;
    if (this.inset.left || this.inset.top) this.camera.setViewOffset(width, height, (-this.inset.left * width) / 2, (-this.inset.top * height) / 2, width, height);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.keepFogBehindAvatar();
  }

  private lens(): Lens {
    return { fov: FOV, aspect: this.camera.aspect, topInset: this.topInset };
  }

  private orbitPose(): CameraPose {
    const closeUp = closeUpFraming(this.focusHeight, this.bodyHeight, FOV, this.camera.aspect);
    const full = (this.isOnEdge ? edgeFraming : fullLengthFraming)(this.footY, this.topY, FOV, this.camera.aspect);
    return cameraPose(
      { lookY: closeUp.lookY, distance: easeBetween(closeUp.distance, closeUp.waveDistance, this.waveEase), rise: closeUp.cameraY - closeUp.lookY },
      { lookY: full.lookY, distance: full.distance, rise: 0 },
      this.orbit,
    );
  }

  private shotPose(shot: ShotName, figure: Figure): CameraPose {
    const view = shotFraming(shot, figure, this.lens());
    return cameraPose(view, view, { zoom: CLOSE_ZOOM, yaw: this.orbit.yaw, pitch: 0 });
  }

  private cameraGoal(): { position: THREE.Vector3; look: THREE.Vector3 } {
    const figure = this.figure;
    let pose = this.shot && figure ? this.shotPose(this.shot, figure) : this.orbitPose();
    if (figure && (this.spot.x !== 0 || this.spot.z !== 0)) pose = keepHeadInFrame(pose, figure, this.spot, this.lens());
    return { position: new THREE.Vector3(pose.x, pose.y, pose.z), look: new THREE.Vector3(pose.lookX ?? 0, pose.lookY, pose.lookZ ?? 0) };
  }

  private snapCamera(): void {
    const goal = this.cameraGoal();
    this.camera.position.copy(goal.position);
    this.lookTarget.copy(goal.look);
    this.camera.lookAt(this.lookTarget);
  }

  setWaving(waving: boolean): void {
    this.waving = waving;
  }

  render(deltaSeconds: number, draw = true, otherLook = 0, elapsedSeconds = deltaSeconds): boolean {
    this.swapClock += elapsedSeconds;
    if (this.passthrough) {
      if (draw) this.renderer.render(this.scene, this.camera);
      return draw && this.swaps.allows(this.backgroundLook + otherLook, this.swapClock);
    }
    this.clock += deltaSeconds;
    this.waveEase = this.reducedMotion ? 0 : stepWaveEase(this.waveEase, this.waving, deltaSeconds);
    const goal = this.cameraGoal();
    const rate = this.shot ? DIRECTED_SMOOTHING : CAMERA_FOLLOW_RATE;
    const blend = this.reducedMotion ? 1 : 1 - Math.exp(-rate * deltaSeconds);
    this.camera.position.lerp(goal.position, blend);
    this.lookTarget.lerp(goal.look, blend);
    this.camera.lookAt(this.lookTarget);
    const frame = this.backgroundFrame;
    frame.clock = this.clock;
    frame.delta = deltaSeconds;
    frame.ambience = this.ambience;
    frame.reduced = this.reducedMotion;
    this.background.update(frame);
    this.scenery.update(deltaSeconds, this.clock, this.reducedMotion, this.camera, draw);
    if (!draw || !this.swaps.allows(this.backgroundLook + otherLook, this.swapClock)) return false;
    this.applyPendingSize();
    this.renderer.render(this.scene, this.camera);
    this.background.afterRender();
    if (!this.staysSafe()) return false;
    for (const { take } of this.waitingPictures.splice(0)) take();
    return true;
  }

  private staysSafe(): boolean {
    if (this.keepsIfSafe()) return true;
    this.frameOnCanvas.mixIn(SOFTENED_SHARE);
    if (!this.keepsIfSafe()) this.frameOnCanvas.restore();
    return false;
  }

  private keepsIfSafe(): boolean {
    const isSafe = this.guard.admits(this.frameOnCanvas.read(), { width: window.innerWidth, height: window.innerHeight }, this.swapClock);
    if (isSafe) this.frameOnCanvas.keep();
    return isSafe;
  }

  private applyPendingSize(): void {
    if (!this.pendingSize) return;
    this.renderer.setSize(this.pendingSize.width, this.pendingSize.height, false);
    this.pendingSize = null;
  }

  dispose(): void {
    this.scenery.dispose();
    this.background.dispose();
    this.frameOnCanvas.dispose();
    this.renderer.dispose();
  }
}
