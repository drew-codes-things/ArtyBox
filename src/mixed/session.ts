import * as THREE from "three";
import type { Avatar } from "../avatar";
import type { Room } from "../room";
import { PointerBeam } from "./beam";
import { HeadsetPanel, type RoomAction } from "./panel";
import { REAL_SCALE, clampScale, floorPoint, headTurn, pointAhead, readRay, yawTowards } from "./placement";
import { Surroundings, type LightReading } from "./surroundings";

export const SESSION_FEATURES = ["local-floor", "hit-test", "dom-overlay", "light-estimation"] as const;
export const QUEST_FRAME_RATE = 72;
export const NEEDS_PAGE_NOTICE = "Left your room: there is a question for you that cannot be answered from inside the headset. Answer it here, then go back in.";
export const SWAPPED_NOTICE = "Left your room because the character changed.";
export const NO_EARS_NOTICE = "This browser has no speech recognition, so you cannot talk from inside the room. Leave the room to type.";
export const PLACE_HINT = "Point at the floor and pull the trigger to place.";

const ASSUMED_EYE_HEIGHT = 1.4;
const MAX_STEP_SECONDS = 0.1;
const TURN_STEP = Math.PI / 12;
const SIZE_STEP = 1.1;
const STICK_DEAD_ZONE = 0.25;
const STICK_TURN_PER_SECOND = 1.8;
const STICK_GROWTH_PER_SECOND = 0.8;
const LEVEL_SURFACE = 0.9;
const POINTERS_DRAWN = 2;
export const NEWS_SHOWN_MS = 10_000;

export interface MixedStage {
  room: Room;
  avatar: Avatar;
}

export interface MicControl {
  label(): string | null;
  press(): void;
}

export interface RoomViewState {
  active: boolean;
  overlay: boolean;
}

export interface MixedDeps {
  xr(): XRSystem | undefined;
  stage(): MixedStage | null;
  overlayRoot(): Element;
  cannotStart(): string | null;
  unlockAudio(): void;
  notify(message: string): void;
  message(): string;
  cardOpen(): boolean;
  reducedMotion(): boolean;
  mic: MicControl;
  stop(): void;
  createCanvas(): HTMLCanvasElement;
  entering(): void;
  frame(): void;
  left(): void;
  changed(state: RoomViewState): void;
}

type LitSession = XRSession & { requestLightProbe?(): Promise<object> };
type LitFrame = XRFrame & { getLightEstimate?(probe: object): LightReading | null | undefined };

interface Undo {
  scene: (() => void)[];
  page: (() => void)[];
}

interface Home {
  parent: THREE.Object3D | null;
  position: THREE.Vector3;
  rotation: THREE.Euler;
}

interface Live {
  session: XRSession;
  stage: MixedStage;
  surroundings: Surroundings;
  panel: HeadsetPanel | null;
  beams: PointerBeam[];
  footY: number;
  floorY: number;
  standingY: number;
  placed: boolean;
  placing: boolean;
  aimed: boolean;
  hitTest: boolean;
  viewerHits: XRHitTestSource | null;
  pointer: XRInputSource | null;
  pointerHits: Map<XRInputSource, XRHitTestSource | null>;
  aimedWith: XRInputSource | null;
  probe: object | null;
  torn: boolean;
  news: string;
  newsUntil: number;
  lastFrame: number;
  undo: Undo;
}

function ignore(): void {}

function unwind(steps: (() => void)[]): void {
  while (steps.length > 0) steps.pop()!();
}

function sendHome(avatar: Avatar, home: Home): void {
  if (home.parent) home.parent.add(avatar.root);
  else avatar.root.removeFromParent();
  avatar.root.position.copy(home.position);
  avatar.root.rotation.copy(home.rotation);
  avatar.lookYaw = 0;
  avatar.root.updateMatrixWorld(true);
  avatar.vrm?.springBoneManager?.reset();
}

export class MixedReality {
  private live: Live | null = null;
  private starting = false;
  private attempt = 0;
  private gestured = false;
  private latest: XRSession | null = null;
  private readonly viewer = new THREE.Vector3();
  private readonly forward = new THREE.Vector3(0, 0, -1);
  private readonly origin = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly body = new THREE.Vector3();

  constructor(private readonly deps: MixedDeps, private readonly now: () => number = () => performance.now()) {}

  get active(): boolean {
    return this.live !== null && !this.live.torn;
  }

  async start(): Promise<void> {
    const xr = this.deps.xr();
    if (!xr || this.starting || this.live) return;
    const refusal = this.deps.cannotStart();
    if (refusal) return this.deps.notify(refusal);
    const stage = this.deps.stage();
    if (!stage) return;
    this.starting = true;
    const attempt = ++this.attempt;
    let session: XRSession | null = null;
    let ended = false;
    const abandoned = (): boolean => attempt !== this.attempt || ended;
    const undo: Undo = { scene: [], page: [] };
    try {
      this.deps.unlockAudio();
      session = await xr.requestSession("immersive-ar", { optionalFeatures: [...SESSION_FEATURES], domOverlay: { root: this.deps.overlayRoot() } });
      this.latest = session;
      session.addEventListener("end", () => {
        ended = true;
      });
      const floor = await session.requestReferenceSpace("local-floor").then(() => true, () => false);
      if (!abandoned()) {
        const { renderer } = stage.room;
        const restore = stage.room.holdRenderer();
        undo.page.push(restore);
        renderer.xr.enabled = true;
        renderer.xr.setReferenceSpaceType(floor ? "local-floor" : "local");
        const presenting = renderer.xr.setSession(session);
        session.addEventListener("end", () => {
          if (this.latest === session) restore();
        });
        await presenting;
      }
      if (abandoned()) this.abandon(session, undo);
      else this.enter(session, stage, floor, undo);
    } catch (error) {
      const wanted = !abandoned();
      this.abandon(session, undo);
      if (wanted) this.deps.notify(`Your room could not be opened: ${(error as Error).message}`);
    } finally {
      this.starting = false;
    }
  }

  leave(reason = ""): void {
    this.attempt += 1;
    const live = this.live;
    if (!live || live.torn) return;
    this.tearDown(live);
    if (reason) this.deps.notify(reason);
    live.session.end().catch(() => this.finish());
  }

  characterChanging(): void {
    this.leave(SWAPPED_NOTICE);
  }

  say(news: string): void {
    if (!this.live || !news) return;
    this.live.news = news;
    this.live.newsUntil = this.now() + NEWS_SHOWN_MS;
  }

  act(action: RoomAction): void {
    const live = this.live;
    if (!live || live.torn) return;
    const scale = live.surroundings.anchor.scale.x;
    if (action === "move") live.placing = true;
    else if (action === "turn-left") this.turn(live, TURN_STEP);
    else if (action === "turn-right") this.turn(live, -TURN_STEP);
    else if (action === "smaller") this.resize(live, scale / SIZE_STEP);
    else if (action === "bigger") this.resize(live, scale * SIZE_STEP);
    else if (action === "real-size") this.resize(live, REAL_SCALE);
    else if (action === "stop") this.deps.stop();
    else if (action === "leave") this.leave();
    else if (this.deps.mic.label() === null) this.say(NO_EARS_NOTICE);
    else this.deps.mic.press();
  }

  touchStarted(): void {
    this.gestured = false;
  }

  pinch(growth: number, turned: number): void {
    const live = this.live;
    this.gestured = true;
    if (!live || live.torn || !live.placed) return;
    this.resize(live, live.surroundings.anchor.scale.x * growth);
    this.turn(live, turned);
  }

  lookAtPerson(avatar: Avatar): void {
    const live = this.live;
    if (!live || live.torn || !live.placed) return;
    const { anchor, shadow } = live.surroundings;
    shadow.position.x = avatar.root.position.x;
    shadow.position.z = avatar.root.position.z;
    anchor.updateWorldMatrix(true, false);
    this.body.copy(avatar.root.position).applyMatrix4(anchor.matrixWorld);
    const wanted = yawTowards(this.body, this.viewer) - anchor.rotation.y - avatar.root.rotation.y;
    avatar.lookYaw = this.deps.reducedMotion() ? 0 : headTurn(wanted);
  }

  private abandon(session: XRSession | null, undo: Undo): void {
    if (this.live) this.tearDown(this.live);
    this.live = null;
    unwind(undo.scene);
    session?.end().catch(ignore);
    unwind(undo.page);
  }

  private enter(session: XRSession, stage: MixedStage, floor: boolean, undo: Undo): void {
    undo.page.push(() => this.deps.left());
    this.deps.entering();
    const { room, avatar } = stage;
    const manager = room.renderer.xr;
    const home: Home = { parent: avatar.root.parent, position: avatar.root.position.clone(), rotation: avatar.root.rotation.clone() };
    const footY = avatar.verticalExtent().bottom;
    const view = room.enterPassthrough();
    undo.page.push(() => view.restoreView());
    undo.scene.push(() => this.deps.changed({ active: false, overlay: false }));
    undo.scene.push(() => view.restoreScene());
    const surroundings = new Surroundings(room.scene);
    undo.scene.push(() => surroundings.dispose());
    undo.scene.push(() => sendHome(avatar, home));
    surroundings.anchor.add(avatar.root);
    avatar.inRoom = true;
    undo.scene.push(() => {
      avatar.inRoom = false;
    });
    const overlay = Boolean(session.domOverlayState?.type);
    let panel: HeadsetPanel | null = null;
    const beams: PointerBeam[] = [];
    if (!overlay) {
      panel = new HeadsetPanel(room.scene, this.deps.createCanvas());
      undo.scene.push(() => panel?.dispose());
      while (beams.length < POINTERS_DRAWN) {
        const beam = new PointerBeam(room.scene);
        undo.scene.push(() => beam.dispose());
        beams.push(beam);
      }
    }
    const live: Live = {
      session,
      stage,
      surroundings,
      panel,
      beams,
      footY,
      floorY: floor ? 0 : -ASSUMED_EYE_HEIGHT,
      standingY: 0,
      placed: false,
      placing: false,
      aimed: false,
      hitTest: false,
      viewerHits: null,
      pointer: null,
      pointerHits: new Map(),
      aimedWith: null,
      probe: null,
      torn: false,
      news: "",
      newsUntil: 0,
      lastFrame: this.now(),
      undo,
    };
    this.live = live;
    this.gestured = false;
    this.listen(live);
    undo.scene.push(() => {
      live.viewerHits?.cancel();
      for (const hits of live.pointerHits.values()) hits?.cancel();
    });
    undo.scene.push(() => manager.setAnimationLoop(null));
    manager.setAnimationLoop((_time: number, frame?: XRFrame) => {
      if (frame) this.step(live, frame);
      this.deps.frame();
    });
    if (!overlay && session.supportedFrameRates?.includes(QUEST_FRAME_RATE)) session.updateTargetFrameRate?.(QUEST_FRAME_RATE).catch(ignore);
    void this.askForHitTest(live);
    void this.askForLight(live);
    this.deps.changed({ active: true, overlay });
  }

  private listen(live: Live): void {
    const manager = live.stage.room.renderer.xr;
    const { session, undo } = live;
    const ended = (): void => this.finish();
    manager.addEventListener("sessionend", ended);
    undo.page.push(() => manager.removeEventListener("sessionend", ended));
    const on = (type: string, listener: (event: XRInputSourceEvent) => void): void => {
      session.addEventListener(type, listener as EventListener);
      undo.scene.push(() => session.removeEventListener(type, listener as EventListener));
    };
    on("selectstart", (event) => this.aimWith(live, event.inputSource));
    on("select", (event) => this.select(live, event));
    on("squeeze", () => {
      live.placing = true;
    });
    on("inputsourceschange", () => this.followPointers(live));
  }

  private async askForHitTest(live: Live): Promise<void> {
    const enabled = live.session.enabledFeatures;
    if (!live.session.requestHitTestSource || (enabled && !enabled.includes("hit-test"))) return;
    live.hitTest = true;
    live.placing = true;
    try {
      const space = await live.session.requestReferenceSpace("viewer");
      const source = await live.session.requestHitTestSource({ space });
      if (live.torn) source?.cancel();
      else live.viewerHits = source ?? null;
    } catch {
      live.hitTest = false;
    }
    this.followPointers(live);
  }

  private followPointers(live: Live): void {
    if (live.torn) return;
    const tracked: XRInputSource[] = [];
    for (const source of live.session.inputSources ?? []) if (source.targetRayMode === "tracked-pointer") tracked.push(source);
    for (const [source, hits] of live.pointerHits) {
      if (tracked.includes(source)) continue;
      hits?.cancel();
      live.pointerHits.delete(source);
    }
    if (!live.pointer || !tracked.includes(live.pointer)) live.pointer = tracked.at(-1) ?? null;
    if (!live.hitTest) return;
    for (const source of tracked) if (!live.pointerHits.has(source)) this.askForPointerHits(live, source);
  }

  private askForPointerHits(live: Live, source: XRInputSource): void {
    const wanted = live.session.requestHitTestSource?.({ space: source.targetRaySpace });
    if (!wanted) return;
    live.pointerHits.set(source, null);
    wanted.then(
      (hits) => {
        if (live.torn || live.pointerHits.get(source) !== null) hits.cancel();
        else live.pointerHits.set(source, hits);
      },
      ignore,
    );
  }

  private aimWith(live: Live, source: XRInputSource): void {
    if (source.targetRayMode === "tracked-pointer") live.pointer = source;
  }

  private async askForLight(live: Live): Promise<void> {
    try {
      live.probe = (await (live.session as LitSession).requestLightProbe?.()) ?? null;
    } catch {
      live.probe = null;
    }
  }

  private step(live: Live, frame: XRFrame): void {
    if (live.torn) return;
    const now = this.now();
    const delta = Math.min(MAX_STEP_SECONDS, Math.max(0, (now - live.lastFrame) / 1000));
    live.lastFrame = now;
    const card = this.deps.cardOpen();
    if (card && live.panel) return this.leave(NEEDS_PAGE_NOTICE);
    const reference = live.stage.room.renderer.xr.getReferenceSpace();
    const pose = reference && frame.getViewerPose(reference);
    live.surroundings.ring.visible = false;
    for (const beam of live.beams) beam.hide();
    if (!reference || !pose) return;
    readRay(pose.transform.matrix, this.viewer, this.forward);
    this.readSticks(live, delta);
    if (!live.placed && !live.hitTest) {
      pointAhead(this.viewer, this.forward, live.floorY, this.target);
      this.place(live, this.target);
    }
    if (live.placing && !card) this.aim(live, frame, reference);
    const light = live.probe && (frame as LitFrame).getLightEstimate?.(live.probe);
    if (light) live.surroundings.estimate(light, delta);
    if (!live.panel) return;
    const news = now < live.newsUntil ? live.news : "";
    live.panel.show(live.placing ? PLACE_HINT : "", news || this.deps.message(), this.deps.mic.label() ?? "No mic here");
    live.panel.update(now, delta, this.viewer, this.forward);
    this.drawBeams(live, frame, reference);
  }

  private drawBeams(live: Live, frame: XRFrame, reference: XRReferenceSpace): void {
    const sources = live.session.inputSources;
    let drawn = 0;
    for (let index = 0; sources && index < sources.length && drawn < live.beams.length; index += 1) {
      const source = sources[index]!;
      if (source.targetRayMode !== "tracked-pointer") continue;
      const pose = frame.getPose(source.targetRaySpace, reference);
      if (!pose) continue;
      readRay(pose.transform.matrix, this.origin, this.direction);
      const { ring } = live.surroundings;
      let reach = live.panel?.reach(this.origin, this.direction) ?? null;
      if (reach === null && source === live.pointer && ring.visible) reach = this.origin.distanceTo(ring.position);
      live.beams[drawn]!.show(this.origin, this.direction, reach);
      drawn += 1;
    }
  }

  private aim(live: Live, frame: XRFrame, reference: XRReferenceSpace): void {
    const hits = live.pointer && live.pointerHits.has(live.pointer) ? live.pointerHits.get(live.pointer) : live.viewerHits;
    live.aimed = false;
    live.aimedWith = live.pointer;
    if (hits) {
      const surface = frame.getHitTestResults(hits)[0]?.getPose(reference)?.transform.matrix;
      if (surface && surface[5]! > LEVEL_SURFACE) {
        this.target.set(surface[12]!, surface[13]!, surface[14]!);
        live.aimed = true;
      }
    }
    if (!live.aimed) {
      const pointing = live.pointer && frame.getPose(live.pointer.targetRaySpace, reference);
      if (pointing) readRay(pointing.transform.matrix, this.origin, this.direction);
      else {
        this.origin.copy(this.viewer);
        this.direction.copy(this.forward);
      }
      live.aimed = floorPoint(this.origin, this.direction, live.floorY, this.target);
    }
    if (!live.aimed) return;
    live.surroundings.ring.position.copy(this.target);
    live.surroundings.ring.visible = true;
  }

  private select(live: Live, event: XRInputSourceEvent): void {
    const reference = live.stage.room.renderer.xr.getReferenceSpace();
    const pose = reference && event.frame.getPose(event.inputSource.targetRaySpace, reference);
    this.aimWith(live, event.inputSource);
    if (live.panel && pose) {
      readRay(pose.transform.matrix, this.origin, this.direction);
      const action = live.panel.hit(this.origin, this.direction);
      if (action) return this.act(action);
    }
    if (!live.placing || this.gestured || this.deps.cardOpen()) return;
    if (reference && live.aimedWith !== live.pointer && event.inputSource === live.pointer) this.aim(live, event.frame, reference);
    if (!live.aimed) pointAhead(this.viewer, this.forward, live.floorY, this.target);
    this.place(live, this.target);
  }

  private place(live: Live, point: THREE.Vector3): void {
    const { anchor, lights, ring } = live.surroundings;
    live.standingY = point.y;
    live.floorY = point.y;
    anchor.position.set(point.x, point.y - live.footY * anchor.scale.y, point.z);
    anchor.rotation.y = yawTowards(anchor.position, this.viewer);
    lights.rotation.y = anchor.rotation.y;
    anchor.visible = true;
    ring.visible = false;
    live.placed = true;
    live.placing = false;
    live.aimed = false;
    anchor.updateMatrixWorld(true);
    live.stage.avatar.vrm?.springBoneManager?.reset();
  }

  private turn(live: Live, angle: number): void {
    live.surroundings.anchor.rotation.y += angle;
  }

  private resize(live: Live, scale: number): void {
    const { anchor } = live.surroundings;
    anchor.scale.setScalar(clampScale(scale));
    anchor.position.y = live.standingY - live.footY * anchor.scale.y;
  }

  private readSticks(live: Live, delta: number): void {
    const sources = live.session.inputSources;
    if (!sources || !live.placed) return;
    for (let index = 0; index < sources.length; index += 1) {
      const axes = sources[index]!.gamepad?.axes;
      if (!axes) continue;
      const across = axes[2] ?? 0;
      const down = axes[3] ?? 0;
      if (Math.abs(across) > STICK_DEAD_ZONE) this.turn(live, -across * STICK_TURN_PER_SECOND * delta);
      if (Math.abs(down) > STICK_DEAD_ZONE) this.resize(live, live.surroundings.anchor.scale.x * Math.exp(-down * STICK_GROWTH_PER_SECOND * delta));
    }
  }

  private tearDown(live: Live): void {
    live.torn = true;
    unwind(live.undo.scene);
  }

  private finish(): void {
    const live = this.live;
    if (!live) return;
    this.tearDown(live);
    this.live = null;
    unwind(live.undo.page);
  }
}
