import * as THREE from "three";
import { LARGE_MODEL_LIMITS } from "../addons/modelguard";
import { Avatar } from "../avatar";
import { showCaption } from "../captions";
import { SwapGate } from "../swapgate";
import { closeUpFraming, easeBetween, fullLengthFraming, stepWaveEase } from "../framing";
import { addAvatarLights } from "../scenes/kit";
import { applyLights } from "./lights";
import { HIDDEN_SCENE, LIGHT_ROLES, STALE_AFTER_MS, STREAM_ROUTE, parseScene, type LiveScene, type Scene, type StreamLights } from "./message";
import { applyPose } from "./pose";
import { characterBox, type Box, type OutputSettings } from "./settings";
import "./output.css";

const FOV = 28;
const MAX_FRAME_SECONDS = 0.1;
const RETRY_ASSET_MS = 1000;
const RECONNECT_MS = 10000;
const LIGHT_STEP = 0.02;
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

type Look = Pick<LiveScene, "model" | "rules" | "items"> & { view: OutputSettings["view"]; box: Box };

const looks = new SwapGate();
const lightJumps = new SwapGate();
let jumpCount = 0;
let heldLook: Look | null = null;
let heldLights: StreamLights | undefined;

function holdLook(live: LiveScene, seconds: number): Look | null {
  const box = characterBox(live.settings, window.innerWidth, window.innerHeight);
  const { model, rules, items, settings } = live;
  const { view } = settings;
  if (looks.allows(JSON.stringify([model, rules, items, view, box]), seconds)) heldLook = { model, rules, items, view, box };
  return heldLook;
}

function lightValues(lights: StreamLights): number[] {
  return LIGHT_ROLES.flatMap((role) => {
    const light = lights[role];
    return light ? [...light.color, light.intensity, ...light.position] : [];
  });
}

function isSmallStep(from: StreamLights, to: StreamLights): boolean {
  const before = lightValues(from);
  const after = lightValues(to);
  return before.length === after.length && after.every((value, index) => Math.abs(value - before[index]!) <= LIGHT_STEP);
}

function holdLights(wanted: StreamLights, seconds: number): StreamLights | undefined {
  if (heldLights && isSmallStep(heldLights, wanted)) heldLights = wanted;
  else if (lightJumps.allows(jumpCount + 1, seconds)) {
    jumpCount += 1;
    heldLights = wanted;
  }
  return heldLights;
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

function blank(): void {
  cancelAnimationFrame(frameHandle);
  frameHandle = 0;
  looks.clear();
  heldLook = null;
  heldLights = undefined;
  canvas.hidden = true;
  captions.hidden = true;
  captions.textContent = "";
}

function draw(now: number): void {
  frameHandle = 0;
  if (!latest.visible) return;
  const deltaSeconds = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const look = holdLook(latest, now / 1000);
  if (look) {
    const { box, view, ...worn } = look;
    drawLook({ ...latest, ...worn, settings: { ...latest.settings, view } }, box, deltaSeconds, now / 1000);
  }
  frameHandle = requestAnimationFrame(draw);
}

function drawLook(live: LiveScene, box: Box, deltaSeconds: number, seconds: number): void {
  layOut(box);
  const lights = live.lights && holdLights(live.lights, seconds);
  if (lights) applyLights(scene, lights);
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
