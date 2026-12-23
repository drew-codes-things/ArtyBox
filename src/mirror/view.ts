import * as THREE from "three";
import { LARGE_MODEL_LIMITS } from "../addons/modelguard";
import { Avatar } from "../avatar";
import { showCaption } from "../captions";
import { CHANNELS_PER_POINT, FlashGuard, SAMPLE_GRID } from "../flashguard";
import { RenderedFrame } from "../renderedframe";
import { SwapGate } from "../swapgate";
import { closeUpFraming, easeBetween, fullLengthFraming, stepWaveEase } from "../framing";
import { addAvatarLights } from "../scenes/kit";
import { CaptionInk } from "./captionink";
import { applyLights, sampleLights } from "./lights";
import { HIDDEN_SCENE, STALE_AFTER_MS, STREAM_ROUTE, parseScene, type LiveScene, type Pose, type Scene, type StreamLights } from "./message";
import { applyPose } from "./pose";
import { characterBox, type Box } from "./settings";
import { LightSwings, isSpokenOn, movesLikeABody } from "./steps";
import "./output.css";

const FOV = 28;
const MAX_FRAME_SECONDS = 0.1;
const RETRY_ASSET_MS = 1000;
const RECONNECT_MS = 10000;
const HOSTED = import.meta.env.VITE_ARTYBOX_HOSTED === "1";
const HOSTED_HELP = "No picture: a hosted copy of ArtyBox cannot stream. Run ArtyBox with npm run dev or npm run preview on this computer and use the address shown in its Stream panel.";
const UNREACHABLE_HELP = "No picture: this page gets it from ArtyBox run with npm run dev or npm run preview on this computer, opened at 127.0.0.1 or localhost. A hosted copy cannot stream. Trying again.";
const FULL_HELP = "No picture: too many output views are open. Use one browser source per scene and close the others. Trying again.";
const RIM = { color: 0x8fa8ff, intensity: 0.8, position: [-1, 1, -1] as [number, number, number] };

const canvas = document.getElementById("character") as HTMLCanvasElement;
const captions = document.getElementById("caption") as HTMLElement;
const help = document.getElementById("help") as HTMLElement;
const base = import.meta.env.BASE_URL;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 100);
addAvatarLights(scene, RIM);
const avatar = new Avatar({ reducedMotion: false });
scene.add(avatar.root);
let renderer: THREE.WebGLRenderer | null = null;

let latest: Scene = HIDDEN_SCENE;
let frameHandle = 0;
let staleTimer = 0;
let lastFrame = 0;
let waveEase = 0;
let boxKey = "";
let framing = { focus: 1.4, body: 1.6, bottom: 0, top: 1.7 };
let shownModel = "";
let loadingModel = "";
let shownRules = "";
let springsNeedReset = false;
const items = new Set<string>();
const loadingItems = new Set<string>();

type Shown = LiveScene & { lights: StreamLights };

interface Picture {
  live: Shown;
  box: Box;
}

const changes = new SwapGate();
const lightSwings = new LightSwings();
let changeCount = 0;
let held: Picture | null = null;
let poseChangedAt = 0;

interface Screen {
  picture: Picture;
  hasCharacter: boolean;
}

const guard = new FlashGuard();
const captionInk = new CaptionInk(captions);
const emptyFrame = new Uint8Array(SAMPLE_GRID.columns * SAMPLE_GRID.rows * CHANNELS_PER_POINT);
let frame: RenderedFrame | null = null;
let onScreen: Screen | null = null;

function fillIn(next: LiveScene, before: Shown | undefined): Shown {
  return {
    ...next,
    bones: { ...before?.bones, ...next.bones },
    expressions: { ...before?.expressions, ...next.expressions },
    lights: { ...(before?.lights ?? sampleLights(scene)), ...next.lights },
  };
}

function lookOf({ live: { model, rules, items, settings }, box }: Picture): string {
  return JSON.stringify([model, rules, items, settings, box]);
}

function poseOf({ bones, hips, expressions, waving }: LiveScene): Pose {
  return { bones, hips, expressions, waving };
}

function followSmallSteps(shown: Picture, wanted: Picture, seconds: number): boolean {
  const { live } = wanted;
  const hasSteadyPose = movesLikeABody(shown.live, live, seconds - poseChangedAt);
  const hasSteadyLights = !lightSwings.turnsBack(live.lights);
  const hasSteadyCaption = isSpokenOn(shown.live.caption, live.caption);
  if (hasSteadyPose && JSON.stringify(poseOf(live)) !== JSON.stringify(poseOf(shown.live))) poseChangedAt = seconds;
  held = {
    box: shown.box,
    live: {
      ...shown.live,
      ...(hasSteadyPose && poseOf(live)),
      ...(hasSteadyLights && { lights: live.lights }),
      ...(hasSteadyCaption && { caption: live.caption }),
    },
  };
  return hasSteadyPose && hasSteadyLights && hasSteadyCaption && lookOf(shown) === lookOf(wanted);
}

function holdPicture(next: LiveScene, seconds: number): Picture | null {
  const wanted = { live: fillIn(next, held?.live), box: characterBox(next.settings, window.innerWidth, window.innerHeight) };
  if (held && followSmallSteps(held, wanted, seconds)) return held;
  if (!changes.allows(changeCount + 1, seconds)) return held;
  changeCount += 1;
  lightSwings.accept(wanted.live.lights);
  poseChangedAt = seconds;
  held = wanted;
  return held;
}

async function fetchAsset(id: string): Promise<Blob> {
  const response = await fetch(`${base}${STREAM_ROUTE}asset/${id}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`asset ${id}: HTTP ${response.status}`);
  return response.blob();
}

function retryLater(release: () => void): (error: unknown) => void {
  return (error) => {
    console.error(error);
    window.setTimeout(release, RETRY_ASSET_MS);
  };
}

function loadModel(id: string): void {
  if (loadingModel === id) return;
  loadingModel = id;
  const ticket = avatar.reserveLoad();
  fetchAsset(id)
    .then((blob) => avatar.loadFromFile(new File([blob], "model.vrm"), null, LARGE_MODEL_LIMITS, ticket))
    .then((adopted) => {
      if (!adopted || loadingModel !== id) return;
      shownModel = id;
      shownRules = "";
      items.clear();
      springsNeedReset = true;
      framing = { focus: avatar.headHeight(), body: avatar.bodyHeight(), ...avatar.verticalExtent() };
    })
    .catch(
      retryLater(() => {
        if (loadingModel === id) loadingModel = "";
      }),
    );
}

function syncItems(live: LiveScene): void {
  const wanted = new Set(live.items.map((item) => item.asset));
  for (const id of items) {
    if (wanted.has(id)) continue;
    avatar.detachItem(id);
    items.delete(id);
  }
  for (const { asset, attach } of live.items) {
    if (items.has(asset) || loadingItems.has(asset)) continue;
    loadingItems.add(asset);
    const generation = avatar.modelGeneration;
    fetchAsset(asset)
      .then((blob) => avatar.loadItemScene(blob))
      .then((loaded) => {
        loadingItems.delete(asset);
        if (generation !== avatar.modelGeneration || !avatar.attachItem(asset, loaded, attach)) avatar.discardItemScene(loaded);
        else items.add(asset);
      })
      .catch(retryLater(() => loadingItems.delete(asset)));
  }
}

function syncRules(live: LiveScene): void {
  const key = JSON.stringify(live.rules);
  if (key === shownRules) return;
  shownRules = key;
  avatar.applyVisibilityRules(live.rules);
}

function layOut(box: Box): void {
  const key = JSON.stringify(box);
  if (key === boxKey || !renderer) return;
  boxKey = key;
  Object.assign(canvas.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  renderer.setSize(box.width, box.height, false);
  camera.aspect = box.width / box.height;
  camera.updateProjectionMatrix();
}

function aim(live: LiveScene, deltaSeconds: number): void {
  if (live.settings.view === "full") {
    const full = fullLengthFraming(framing.bottom, framing.top, FOV, camera.aspect);
    camera.position.set(0, full.lookY, full.distance);
    camera.lookAt(0, full.lookY, 0);
    return;
  }
  const close = closeUpFraming(framing.focus, framing.body, FOV, camera.aspect);
  waveEase = stepWaveEase(waveEase, live.waving, deltaSeconds);
  camera.position.set(0, close.cameraY, easeBetween(close.distance, close.waveDistance, waveEase));
  camera.lookAt(0, close.lookY, 0);
}

function showText(live: LiveScene): void {
  captions.dataset.place = live.settings.captionPlace;
  captions.style.setProperty("--caption-scale", String(live.settings.captionSize / 100));
  captions.hidden = !live.settings.captions || live.caption === "";
  showCaption(captions, captions.hidden ? "" : live.caption);
}

function clearScreen(): void {
  onScreen = null;
  canvas.hidden = true;
  captions.hidden = true;
  captions.textContent = "";
}

function blank(): void {
  cancelAnimationFrame(frameHandle);
  frameHandle = 0;
  held = null;
  clearScreen();
  guard.record(emptyFrame, viewSize(), performance.now() / 1000);
}

function viewSize(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight };
}

function sampleScreen({ left, top, width, height }: Box): Uint8Array {
  const view = viewSize();
  const character = canvas.hidden ? null : frame?.read({ left: left / view.width, top: top / view.height, width: width / view.width, height: height / view.height });
  return captionInk.over(character ?? emptyFrame.slice());
}

function showIfSafe(picture: Picture, seconds: number): void {
  if (guard.admits(sampleScreen(picture.box), viewSize(), seconds)) {
    onScreen = { picture, hasCharacter: !canvas.hidden };
    if (onScreen.hasCharacter) frame?.keep();
  } else if (onScreen) putBack(onScreen);
  else clearScreen();
}

function putBack({ picture: { live, box }, hasCharacter }: Screen): void {
  layOut(box);
  if (hasCharacter) frame?.restore();
  canvas.hidden = !hasCharacter;
  showText(live);
}

function draw(now: number): void {
  frameHandle = 0;
  if (!latest.visible) return;
  const deltaSeconds = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const picture = holdPicture(latest, now / 1000);
  if (picture) {
    drawPicture(picture, deltaSeconds);
    showIfSafe(picture, now / 1000);
  }
  frameHandle = requestAnimationFrame(draw);
}

function drawPicture({ live, box }: Picture, deltaSeconds: number): void {
  layOut(box);
  applyLights(scene, live.lights);
  if (shownModel !== live.model) {
    canvas.hidden = true;
    loadModel(live.model);
  } else if (avatar.vrm && renderer) {
    syncRules(live);
    syncItems(live);
    applyPose(avatar.vrm, live);
    if (springsNeedReset) {
      avatar.vrm.scene.updateMatrixWorld(true);
      avatar.vrm.springBoneManager?.reset();
      springsNeedReset = false;
    }
    avatar.vrm.update(deltaSeconds);
    aim(live, deltaSeconds);
    renderer.render(scene, camera);
    canvas.hidden = false;
  }
  showText(live);
}

function show(next: Scene): void {
  latest = next;
  window.clearTimeout(staleTimer);
  if (!next.visible) {
    blank();
    return;
  }
  staleTimer = window.setTimeout(() => show(HIDDEN_SCENE), STALE_AFTER_MS);
  renderer ??= new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  frame ??= new RenderedFrame(renderer);
  if (frameHandle === 0) {
    lastFrame = performance.now();
    frameHandle = requestAnimationFrame(draw);
  }
}

function readEvent(data: string): Scene {
  try {
    return parseScene(JSON.parse(data)) ?? HIDDEN_SCENE;
  } catch {
    return HIDDEN_SCENE;
  }
}

let events: EventSource | null = null;
let reconnectTimer = 0;

function explain(message: string): void {
  help.textContent = message;
  help.hidden = message === "";
}

function disconnect(): void {
  window.clearTimeout(reconnectTimer);
  events?.close();
  events = null;
  show(HIDDEN_SCENE);
}

function reconnectSlowly(why: string): void {
  disconnect();
  explain(why);
  reconnectTimer = window.setTimeout(connect, RECONNECT_MS);
}

function connect(): void {
  const source = new EventSource(`${base}${STREAM_ROUTE}events`);
  events = source;
  source.onmessage = (event: MessageEvent<string>) => {
    explain("");
    show(readEvent(event.data));
  };
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) reconnectSlowly(UNREACHABLE_HELP);
    else show(HIDDEN_SCENE);
  };
  source.addEventListener("full", () => reconnectSlowly(FULL_HELP));
}

if (HOSTED) explain(HOSTED_HELP);
else connect();
window.addEventListener("pagehide", () => {
  disconnect();
  avatar.dispose();
});
