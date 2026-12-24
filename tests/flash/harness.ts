import * as THREE from "three";
import { CHANGE_DEFAULTS, COVER_EFFECTS } from "../../src/addons/change";
import { Avatar } from "../../src/avatar";
import type { VisibilityRules } from "../../src/addons/outfit";
import { BACKGROUNDS, type BackgroundId } from "../../src/backgrounds";
import { showCaption } from "../../src/captions";
import { EMOTIONS } from "../../src/cues/protocol";
import { CHANNELS_PER_POINT } from "../../src/flashguard";
import { MOVE_LIMITS, type MoveStep } from "../../src/moves/format";
import { PHOTO_EXPRESSIONS, PHOTO_POSES } from "../../src/photo";
import { RenderedFrame } from "../../src/renderedframe";
import { Room, type CameraMode } from "../../src/room";
import { SCENERY_CHOICES, type SceneryChoice } from "../../src/scenery/mood";
import { seededRandom } from "../../src/scenes/kit";
import { STARTER_CLIPS } from "../../src/starterpack";
import { TextTimedSpeech } from "../../src/visemes";
import { Surroundings } from "../../src/mixed/surroundings";
import { HOSTILE_PATTERNS, HOSTILE_RATE, HOSTILE_SCREEN, type Pattern } from "./hostile";
import { FlashMeter, type FlashReport } from "./meter";

const FRAMES_PER_SECOND = 30;
const CELL_PIXELS = Number(new URLSearchParams(window.location.search).get("cell") ?? 10);
const AREA_CELL_PIXELS = CELL_PIXELS / 2;
const SETTLE_SECONDS = 3;
const STARTER_SECONDS = 7;
const STARTER_LOOP_SECONDS = 11;
const OPEN_MOUTH = 0.3;
const MOUTH_SHAPES = ["aa", "ih", "ou", "ee", "oh"] as const;
const DEFAULT_AVATAR = "/avatars/default.vrm";
const PLACEHOLDER_AVATAR = "/avatars/placeholder.vrm";
const HAT = "/examples/addons/Items/top-hat.glb";
const WAVE = "/examples/addons/Animations/wave.vrma";

Math.random = seededRandom(5);

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const captions = document.getElementById("captions")!;
const copy = document.createElement("canvas");
const context = copy.getContext("2d", { willReadFrequently: true })!;
const room = new Room(canvas, false, "starry");
const avatar = new Avatar({ reducedMotion: false });
room.scene.add(avatar.root);

function newMeter(framesPerSecond: number, cellPixels = CELL_PIXELS): FlashMeter {
  copy.width = window.innerWidth;
  copy.height = window.innerHeight;
  return new FlashMeter(copy.width, copy.height, cellPixels, framesPerSecond);
}

function sample(meter: FlashMeter, source: CanvasImageSource | null): Uint8ClampedArray {
  if (source) context.drawImage(source, 0, 0, copy.width, copy.height);
  const { data } = context.getImageData(0, 0, copy.width, copy.height);
  meter.add(data);
  return data;
}

const SPOKEN = "Oh my, what a lovely day for a walk, is it not? Yes! Absolutely, we should go. ".repeat(6);

function draw(shown = true, framesPerSecond = FRAMES_PER_SECOND): boolean {
  avatar.update(1 / framesPerSecond);
  room.setWaving(avatar.isWaving());
  return room.render(1 / framesPerSecond, shown, avatar.look);
}

function letTimePass(): void {
  for (let frame = 0; frame < SETTLE_SECONDS * FRAMES_PER_SECOND; frame += 1) draw(frame === 0);
}

async function show(url: string): Promise<void> {
  await avatar.loadFromUrl(url);
  room.frame(avatar.headHeight(), avatar.bodyHeight(), avatar.verticalExtent());
}

interface Measured extends FlashReport {
  held: number;
  longestStill: number;
  frames: number;
}

async function measure(seconds: number, step: (frame: number) => void | Promise<void> = () => undefined, framesPerSecond = FRAMES_PER_SECOND): Promise<Measured> {
  const meter = newMeter(framesPerSecond);
  const areaMeter = newMeter(framesPerSecond, AREA_CELL_PIXELS);
  const frames = seconds * framesPerSecond;
  let held = 0;
  let still = 0;
  let longestStill = 0;
  let onScreen: Uint8ClampedArray | null = null;
  for (let frame = 0; frame < frames; frame += 1) {
    await step(frame);
    const drawnBefore = room.renderer.info.render.frame;
    const isShown = draw(true, framesPerSecond);
    const picture = sample(meter, room.renderer.info.render.frame > drawnBefore ? canvas : null);
    const standsStill = !isShown && picture.every((value, at) => value === onScreen?.[at]);
    if (!isShown) held += 1;
    still = standsStill ? still + 1 : 0;
    longestStill = Math.max(longestStill, still);
    onScreen = picture;
    sample(areaMeter, null);
  }
  return { ...meter.report(), share: areaMeter.report().share, held, longestStill, frames };
}

function lightAtTopAndBottom(): number[] {
  const renderer = new THREE.WebGLRenderer();
  const { width, height } = renderer.domElement;
  const top = new THREE.Vector4(0, height / 2, width, height / 2);
  renderer.setClearColor(0x000000);
  renderer.clear();
  renderer.setScissorTest(true);
  renderer.setScissor(top);
  renderer.setClearColor(0xffffff);
  renderer.clear();
  renderer.setScissorTest(false);
  const frame = new RenderedFrame(renderer);
  const points = frame.read();
  const read = [points[0]!, points[points.length - CHANNELS_PER_POINT]!];
  frame.dispose();
  renderer.dispose();
  return read;
}

async function settle(background: BackgroundId, scenery: SceneryChoice, view: CameraMode = "close"): Promise<void> {
  avatar.stopClips();
  room.resize();
  room.setBackground(background);
  room.setScenery(scenery);
  room.setMood("neutral");
  room.setCameraMode(view);
  if (!avatar.hasModel) await show(DEFAULT_AVATAR);
  room.frame(avatar.headHeight(), avatar.bodyHeight(), avatar.verticalExtent());
  letTimePass();
}

const every = (frames: number, action: (turn: number) => void | Promise<void>) => (frame: number) => (frame % frames === 0 ? action(frame / frames) : undefined);

const BRIGHT_AND_DARK: BackgroundId[] = ["beach", "starry"];

async function hatScene() {
  return avatar.loadItemScene(await (await fetch(HAT)).blob());
}

function materialNames(): string[] {
  const names = new Set<string>();
  avatar.vrm!.scene.traverse((node) => {
    const material = (node as { material?: { name: string } | { name: string }[] }).material;
    for (const entry of [material ?? []].flat()) names.add(entry.name);
  });
  return [...names];
}

function withoutClothes(): VisibilityRules {
  return { showMeshes: [], hideMeshes: [], showMaterials: [], hideMaterials: materialNames().filter((name) => !/face|eye|mouth|skin|hair/i.test(name)), matchNodeNames: false };
}

type Scenario = () => Promise<Measured>;

const scenarios: Record<string, Scenario> = {};

for (const { id } of BACKGROUNDS) {
  scenarios[`scene ${id}`] = async () => {
    await settle(id, "off");
    return measure(10);
  };
  scenarios[`scene ${id} full length`] = async () => {
    await settle(id, "off", "full");
    return measure(6);
  };
  for (const scenery of SCENERY_CHOICES) {
    if (scenery.id === "off" || scenery.id === "auto") continue;
    scenarios[`weather ${scenery.id} on ${id}`] = async () => {
      await settle(id, scenery.id);
      return measure(6);
    };
  }
}

for (const rate of [10, 4]) {
  const label = `${rate} a second`;
  const frames = Math.round(FRAMES_PER_SECOND / rate);
  scenarios[`background switching ${label}`] = async () => {
    await settle("starry", "off");
    return measure(6, every(frames, (turn) => void room.setBackground(BRIGHT_AND_DARK[turn % 2]!)));
  };
  scenarios[`feeling and mood changing ${label}`] = async () => {
    await settle("starry", "auto");
    return measure(12, every(frames, (turn) => {
      const emotion = EMOTIONS[turn % EMOTIONS.length]!;
      avatar.setFeeling({ emotion, strength: 1 });
      room.setMood(emotion);
    }));
  };
  scenarios[`weather choice changing ${label}`] = async () => {
    await settle("starry", "off");
    return measure(8, every(frames, (turn) => room.setScenery(SCENERY_CHOICES[turn % SCENERY_CHOICES.length]!.id)));
  };
  scenarios[`outfit changing over beach ${label}`] = async () => {
    await settle("beach", "off");
    const rules = withoutClothes();
    const report = await measure(6, every(frames, (turn) => avatar.applyVisibilityRules(turn % 2 === 0 ? rules : null)));
    avatar.applyVisibilityRules(null);
    return report;
  };
  scenarios[`character changing ${label}`] = async () => {
    await settle("beach", "off");
    const report = await measure(5, every(frames, (turn) => show(turn % 2 === 0 ? PLACEHOLDER_AVATAR : DEFAULT_AVATAR)));
    await show(DEFAULT_AVATAR);
    return report;
  };
  scenarios[`example hat on and off ${label}`] = async () => {
    await settle("beach", "off");
    const hats = [await hatScene()];
    const report = await measure(5, every(frames, async (turn) => {
      if (turn % 2 === 0) avatar.attachItem("top-hat", hats.shift() ?? (await hatScene()), { bone: "head", position: [0, 0.2, 0], rotation: [0, 0, 0], scale: 1 });
      else avatar.detachItem("top-hat");
    }));
    avatar.detachItem("top-hat");
    return report;
  };
}

for (const cover of COVER_EFFECTS) {
  for (const [label, rate] of [["one after the other", 0.4], ["4 a second", 4]] as const) {
    scenarios[`outfit change with cover ${cover} ${label} on beach`] = async () => {
      await settle("beach", "off", "full");
      const rules = withoutClothes();
      const change = { animationId: null, move: null, ...CHANGE_DEFAULTS, cover };
      const report = await measure(6, every(Math.round(FRAMES_PER_SECOND / rate), (turn) => void avatar.playChange(change, () => avatar.applyVisibilityRules(turn % 2 === 0 ? rules : null))));
      avatar.finishChange();
      avatar.applyVisibilityRules(null);
      return report;
    };
  }
}

const FACES_FRONT = { white: () => true, black: () => false, "two-sided": (z: number) => z > 0, "two-sided, turned": (z: number) => z <= 0 };
type Paint = keyof typeof FACES_FRONT;
const PAINTED_CLOTHES: Record<string, [Paint | null, Paint | null]> = {
  white: [null, "white"],
  black: [null, "black"],
  "white and black": ["white", "black"],
  "two-sided": ["two-sided", "two-sided, turned"],
};
const ROOM_VIEW_SECONDS = 6;
const FEWEST_ROOM_SWAPS = 3;
const ROOM_WALLS = [
  { wall: "white", color: 0xffffff, rates: [1, 4, 10] },
  { wall: "black", color: 0x000000, rates: [4] },
];
const QUICK_TURN = { animationId: null, move: null, seconds: 1, swapAt: 0.25, cover: "turn" } as const;

function clothesMeshes(): THREE.Mesh[] {
  const { hideMaterials } = withoutClothes();
  const meshes: THREE.Mesh[] = [];
  avatar.vrm!.scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && [mesh.material].flat().some(({ name }) => hideMaterials.includes(name))) meshes.push(mesh);
  });
  return meshes;
}

function paintClothes(): { wear(paint: Paint | null): void; remove(): void } {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const { hideMaterials } = withoutClothes();
  const clothes = clothesMeshes().map((mesh) => ({ mesh, own: mesh.material, painted: Array.isArray(mesh.material) ? mesh.material.map((each) => (hideMaterials.includes(each.name) ? material : each)) : material }));
  if (clothes.length === 0) throw new Error("the character has no clothes to paint");
  const wear = (paint: Paint | null): void => {
    for (const { mesh, own, painted } of clothes) {
      mesh.material = paint === null ? own : painted;
      if (paint === null) continue;
      const places = mesh.geometry.getAttribute("position");
      const colors = Float32Array.from({ length: places.count * 3 }, (_, at) => (FACES_FRONT[paint](places.getZ(Math.floor(at / 3))) ? 1 : 0));
      mesh.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    }
  };
  const remove = (): void => {
    wear(null);
    for (const { mesh } of clothes) mesh.geometry.deleteAttribute("color");
    material.dispose();
  };
  return { wear, remove };
}

for (const { wall, color, rates } of ROOM_WALLS) {
  for (const [clothes, outfits] of Object.entries(PAINTED_CLOTHES)) {
    for (const rate of rates) {
      scenarios[`room view ${clothes} clothes ${rate} a second by a ${wall} wall`] = async () => {
        await settle("beach", "off", "full");
        const paint = paintClothes();
        const view = room.enterPassthrough();
        const surroundings = new Surroundings(room.scene);
        surroundings.anchor.visible = true;
        surroundings.anchor.add(avatar.root);
        room.renderer.setClearColor(color, 1);
        avatar.inRoom = true;
        let isSecondWorn = false;
        let swaps = 0;
        const report = await measure(ROOM_VIEW_SECONDS, every(Math.round(FRAMES_PER_SECOND / rate), () => {
          const isSecondPicked = !isSecondWorn;
          avatar.playChange(QUICK_TURN, () => {
            if (isSecondPicked !== isSecondWorn) swaps += 1;
            isSecondWorn = isSecondPicked;
            paint.wear(outfits[isSecondPicked ? 1 : 0]);
          });
        }));
        if (swaps < FEWEST_ROOM_SWAPS) throw new Error(`the clothes changed only ${swaps} times`);
        avatar.inRoom = false;
        paint.remove();
        room.scene.add(avatar.root);
        surroundings.dispose();
        view.restoreScene();
        view.restoreView();
        return report;
      };
    }
  }
}

for (const id of BRIGHT_AND_DARK) {
  scenarios[`speaking mouth on ${id}`] = async () => {
    await settle(id, "off");
    const speech = new TextTimedSpeech();
    speech.append(SPOKEN);
    avatar.setState("speaking");
    let widest = 0;
    const report = await measure(8, () => {
      widest = Math.max(widest, ...MOUTH_SHAPES.map((shape) => avatar.vrm!.expressionManager!.getValue(shape) ?? 0));
      speech.advance(1000 / FRAMES_PER_SECOND);
      avatar.setMouth(speech.mouth());
    });
    if (widest < OPEN_MOUTH) throw new Error(`the made-up speech opened the mouth only to ${widest.toFixed(2)}`);
    avatar.setState("listening");
    avatar.setMouth(new TextTimedSpeech().mouth());
    return report;
  };
}

for (const rate of [0.5, 4, 10]) {
  scenarios[`example wave started ${rate} a second on beach`] = async () => {
    await settle("beach", "off");
    await avatar.loadUserClip("wave", await (await fetch(WAVE)).blob());
    return measure(6, every(Math.round(FRAMES_PER_SECOND / rate), () => void avatar.playUserClip("wave")));
  };
}

const PAIRS = [["wave", "shrug"]] as const;
const clipPath = (name: string) => (name === "wave" ? WAVE : `/animations/${name}.vrma`);

async function loadPair(pair: readonly string[]): Promise<void> {
  for (const name of pair) await avatar.loadUserClip(name, await (await fetch(clipPath(name))).blob());
}

for (const pair of PAIRS) {
  for (const rate of [4, 2, 0.5]) {
    scenarios[`animations ${pair.join(" and ")} in turn ${rate} a second on beach`] = async () => {
      await settle("beach", "off");
      await loadPair(pair);
      return measure(6, every(Math.round(FRAMES_PER_SECOND / rate), (turn) => void avatar.playUserClip(pair[turn % 2]!)));
    };
  }
}

scenarios["animation and stop in turn 4 a second on beach"] = async () => {
  await settle("beach", "off");
  await loadPair(["shrug"]);
  return measure(6, every(Math.round(FRAMES_PER_SECOND / 4), (turn) => void (turn % 2 === 0 ? avatar.playUserClip("shrug") : avatar.stopClips())));
};

scenarios["mouth opening and closing 5 a second on beach"] = async () => {
  await settle("beach", "off");
  const report = await measure(6, (frame) => avatar.setMouth({ aa: frame % 6 < 3 ? 1 : 0, ih: 0, ou: 0, ee: 0, oh: 0 }));
  avatar.setMouth({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
  return report;
};

for (const rate of [10, 4]) {
  scenarios[`background switching ${rate} a second while resizing`] = async () => {
    await settle("starry", "off");
    return measure(6, (frame) => {
      if (frame % Math.round(FRAMES_PER_SECOND / rate) === 0) room.setBackground(BRIGHT_AND_DARK[(frame / Math.round(FRAMES_PER_SECOND / rate)) % 2]!);
      room.resize();
    });
  };
}

for (const { id, name, file, playback } of STARTER_CLIPS) {
  for (const background of BRIGHT_AND_DARK) {
    scenarios[`starter animation ${id.replace("starter:", "")} on ${background}`] = async () => {
      await settle(background, "off");
      await avatar.loadUserClip(name, await file.blob());
      avatar.playUserClip(name, playback);
      return measure(playback.loop ? STARTER_LOOP_SECONDS : STARTER_SECONDS);
    };
  }
}

const armAt = (raise: number) => ({ rightArm: { raise, forward: 10, elbow: 80 }, leftArm: { raise, forward: 10, elbow: 80 } });
const QUICK_MOVES: Record<string, [MoveStep, MoveStep]> = {
  "small arm swings": [{ seconds: 0.1, ...armAt(95) }, { seconds: 0.1, ...armAt(75) }],
  "wide arm swings": [{ seconds: 0.1, ...armAt(110) }, { seconds: 0.1, ...armAt(70) }],
};

for (const [name, steps] of Object.entries(QUICK_MOVES)) {
  scenarios[`described move with ${name} asked for on every frame on beach`] = async () => {
    await settle("beach", "off");
    const move = { steps: Array.from({ length: MOVE_LIMITS.maxSteps }, (_, index) => steps[index % 2]!) };
    const report = await measure(5, () => void avatar.playMove(move));
    avatar.stopMove();
    return report;
  };
}

scenarios["touches 10 a second on beach"] = async () => {
  await settle("beach", "off");
  return measure(5, every(3, (turn) => void avatar.react((["head", "arm", "body"] as const)[turn % 3]!, turn % 2 === 0 ? "left" : "right")));
};

scenarios["photo choices changing 10 a second"] = async () => {
  await settle("beach", "off");
  const report = await measure(5, every(3, (turn) => {
    avatar.holdForPhoto({ pose: PHOTO_POSES[turn % PHOTO_POSES.length]!, expression: PHOTO_EXPRESSIONS[turn % PHOTO_EXPRESSIONS.length]! });
    room.setPhotoBackdrop("plain", turn % 2 === 0 ? "#ffffff" : "#000000");
  }));
  avatar.releasePhoto();
  room.setPhotoBackdrop("scene", "#000000");
  return report;
};

for (const gesture of ["wave", "bounce", "nod", "shake", "tilt"] as const) {
  scenarios[`built-in ${gesture} on beach`] = async () => {
    await settle("beach", "off");
    avatar.triggerGesture(gesture);
    return measure(4);
  };
}

function showPattern(pattern: Pattern): (frame: number) => void {
  const { innerWidth: width, innerHeight: height } = window;
  const scale = HOSTILE_SCREEN.width / width;
  const pixels = new Uint8Array(width * height * CHANNELS_PER_POINT).fill(255);
  const texture = new THREE.DataTexture(pixels, width, height);
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: "in vec3 position; out vec2 place; void main() { place = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: "precision highp float; uniform sampler2D pattern; in vec2 place; out vec4 color; void main() { color = texture(pattern, place); }",
    uniforms: { pattern: { value: texture } },
    depthTest: false,
  });
  const cover = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  cover.frustumCulled = false;
  cover.renderOrder = Infinity;
  for (const other of room.scene.children) other.visible = false;
  room.scene.add(cover);
  return (frame) => {
    for (let at = 0; at < width * height; at += 1) pixels.set(pattern(((at % width) + 0.5) * scale, (Math.floor(at / width) + 0.5) * scale, frame), at * CHANNELS_PER_POINT);
    texture.needsUpdate = true;
  };
}

for (const [name, pattern] of Object.entries(HOSTILE_PATTERNS)) {
  scenarios[`hostile ${name}`] = async () => measure(2, showPattern(pattern), HOSTILE_RATE);
}

let captionMeter: FlashMeter | null = null;

Object.assign(window, {
  flash: {
    names: () => Object.keys(scenarios),
    run: (name: string) => scenarios[name]!(),
    async captionsBegin(background: BackgroundId, framesPerSecond: number) {
      await settle(background, "off");
      captionMeter = newMeter(framesPerSecond);
    },
    caption(text: string) {
      showCaption(captions, text);
    },
    async captionsFrame(png: string) {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      sample(captionMeter!, image);
    },
    lightAtTopAndBottom,
    captionsReport: () => captionMeter!.report(),
    async holdBrightFrame() {
      await settle("starry", "off");
      return (["beach", "starry", "beach", "starry"] as const).map((id) => {
        room.setBackground(id);
        return draw();
      });
    },
    async brightness(png: string) {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      context.drawImage(image, 0, 0, copy.width, copy.height);
      const { data } = context.getImageData(0, 0, copy.width, copy.height);
      return data.reduce((sum, value, at) => (at % 4 === 3 ? sum : sum + value), 0) / (copy.width * copy.height * 3);
    },
  },
});
