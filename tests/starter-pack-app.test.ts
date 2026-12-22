import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUNDLED_ANIMATIONS } from "../build/bundled-animations";
import type { PanelActions, PanelView } from "../src/addons/panel";
import { ModelFaces } from "../src/expression";
import { STARTER_CLIPS, withStarterClips } from "../src/starterpack";
import { fakeFile } from "./helpers/addon-files";
import { exampleFile, makeRig, type Rig } from "./helpers/addon-rig";
import { PUBLIC_DIR } from "./helpers/motion-rig";

const panel = vi.hoisted(() => ({ view: null as unknown, actions: null as unknown, renders: 0 }));

vi.mock("../src/addons/panel", () => ({
  renderLibrary: (_container: unknown, view: PanelView, actions: PanelActions) => Object.assign(panel, { view, actions, renders: panel.renders + 1 }),
  summaryText: () => "read",
}));

const view = () => panel.view as PanelView;
const actions = () => panel.actions as PanelActions;
const listed = () => view().library.animations.map((entry) => entry.id);
const FRAME = 1 / 30;

const requests: string[] = [];
let gate: Promise<void> = Promise.resolve();

function servePack(): void {
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    await gate;
    const name = url.slice(url.lastIndexOf("/") + 1);
    return new Response(new Uint8Array(readFileSync(join(PUBLIC_DIR, "animations", name))));
  });
}

beforeEach(() => {
  requests.length = 0;
  gate = Promise.resolve();
  Object.assign(panel, { view: null, actions: null, renders: 0 });
  servePack();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openPanel(rig: Rig): Promise<void> {
  rig.elements.toggle.click();
  await vi.waitFor(() => expect(panel.view).not.toBeNull());
}

function characterFile(): File {
  return new File([new Uint8Array(readFileSync(join(PUBLIC_DIR, "avatars", "placeholder.vrm")))], "placeholder.vrm");
}

async function rigWithCharacter(): Promise<Rig> {
  const rig = makeRig();
  await rig.avatar.loadFromFile(characterFile());
  await openPanel(rig);
  return rig;
}

async function play(rig: Rig, id: string): Promise<void> {
  const played = vi.spyOn(rig.avatar, "playUserClip");
  actions().playAnimation(`starter:${id}`);
  await vi.waitFor(() => expect(played).toHaveBeenCalled());
  played.mockRestore();
}

function pose(rig: Rig): number[] {
  const bones = ["hips", "spine", "head", "leftUpperArm", "rightUpperArm", "rightLowerArm", "leftUpperLeg"] as const;
  const hips = rig.avatar.vrm!.humanoid.getNormalizedBoneNode("hips")!;
  return [...hips.position.toArray(), ...bones.flatMap((bone) => rig.avatar.vrm!.humanoid.getNormalizedBoneNode(bone)!.quaternion.toArray())];
}

function run(rig: Rig, seconds: number): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += FRAME) rig.avatar.update(FRAME);
}

function furthest(from: number[], to: number[]): number {
  return Math.max(...from.map((value, index) => Math.abs(value - to[index])));
}

describe("the starter pack list", () => {
  it("names every pinned clip and nothing else", () => {
    expect(STARTER_CLIPS.map((clip) => clip.file.path).sort()).toEqual(BUNDLED_ANIMATIONS.map((pin) => pin.path).sort());
    expect(new Set(STARTER_CLIPS.map((clip) => clip.name)).size).toBe(STARTER_CLIPS.length);
  });

  it("loops the idles and dances, and holds only the dances still for reduced motion", () => {
    const looping = STARTER_CLIPS.filter((clip) => clip.playback.loop).map((clip) => clip.id);
    const holding = STARTER_CLIPS.filter((clip) => clip.playback.holdsStill).map((clip) => clip.id);
    expect(looping).toEqual(["idle-breathe", "idle-shift", "idle-look", "dance-sway", "dance-step", "dance-twist"].map((id) => `starter:${id}`));
    expect(holding).toEqual(["dance-sway", "dance-step", "dance-twist"].map((id) => `starter:${id}`));
  });

  it("marks only the idles as calm", () => {
    const calm = STARTER_CLIPS.filter((clip) => clip.playback.calm).map((clip) => clip.id);
    expect(calm).toEqual(["idle-breathe", "idle-shift", "idle-look"].map((id) => `starter:${id}`));
  });

  it("gives way to a person's own clip with the same id under another name", () => {
    const ids = withStarterClips([{ id: "bow", name: "Curtsy", file: fakeFile("Animations/bow.vrma", "x") }]).map((entry) => entry.id);
    expect(ids).not.toContain("starter:bow");
  });

  it("gives way to a person's own clip named after a starter clip's file", () => {
    const ids = withStarterClips([{ id: "mine", name: "Idle breathe", file: fakeFile("Animations/mine.vrma", "x") }]).map((entry) => entry.id);
    expect(ids).not.toContain("starter:idle-breathe");
  });

  it("gives way to a person's own clip of the same name, however it is written", () => {
    const own = [
      { id: "wave", name: "wave", file: fakeFile("Animations/wave.vrma", "x") },
      { id: "my-dance", name: "Sway Dance", file: fakeFile("Animations/my.vrma", "x") },
      { id: "x", name: "Thumbs_Up", file: fakeFile("Animations/x.vrma", "x") },
    ];
    const ids = withStarterClips(own).map((entry) => entry.id);
    expect(ids.slice(0, 3)).toEqual(["wave", "my-dance", "x"]);
    expect(ids).not.toContain("starter:wave");
    expect(ids).not.toContain("starter:dance-sway");
    expect(ids).not.toContain("starter:thumbs-up");
    expect(ids).toContain("starter:bow");
    expect(ids).toHaveLength(own.length + STARTER_CLIPS.length - 3);
  });
});

describe("the starter pack in the add-on panel", () => {
  it("is listed as soon as the panel opens, without fetching anything", async () => {
    await openPanel(makeRig());
    expect(listed()).toEqual(STARTER_CLIPS.map((clip) => clip.id));
    expect(requests).toEqual([]);
  });

  it("is listed after the person's own animations, which win by name", async () => {
    const rig = makeRig();
    await rig.browser.readFiles([exampleFile("Animations/wave.vrma")]);
    expect(listed()[0]).toBe("wave");
    expect(listed()).not.toContain("starter:wave");
    expect(listed()).toContain("starter:clap");
    expect(rig.elements.status.textContent).toBe("read");
    expect(requests).toEqual([]);
  });

  it("fetches a clip once, on first play, from under the page's base", async () => {
    const rig = await rigWithCharacter();
    await play(rig, "bow");
    await play(rig, "bow");
    expect(requests).toEqual(["/animations/bow.vrma"]);
  });

  it("says so when a clip cannot be fetched", async () => {
    const rig = await rigWithCharacter();
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    actions().playAnimation("starter:bow");
    await vi.waitFor(() => expect(rig.elements.status.textContent).toMatch(/Could not play Bow: .*404/));
  });

  it("does not start a clip that was stopped while it was still loading", async () => {
    const rig = await rigWithCharacter();
    const played = vi.spyOn(rig.avatar, "playUserClip");
    const loaded = vi.spyOn(rig.avatar, "loadUserClip");
    let release = () => {};
    gate = new Promise((resolve) => (release = resolve));
    actions().playAnimation("starter:bow");
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    actions().stopAnimation();
    release();
    await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
    await loaded.mock.results[0].value;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(played).not.toHaveBeenCalled();
  });

  it("plays a gesture once and goes back to the resting pose, legs and all", async () => {
    const rig = await rigWithCharacter();
    rig.avatar.reducedMotion = true;
    run(rig, 0.5);
    const resting = pose(rig);
    await play(rig, "bow");
    run(rig, 1.6);
    expect(furthest(pose(rig), resting)).toBeGreaterThan(0.05);
    run(rig, 3);
    expect(furthest(pose(rig), resting)).toBeLessThan(0.02);
  });

  it("loops a dance until it is stopped", async () => {
    const rig = await rigWithCharacter();
    await play(rig, "dance-twist");
    run(rig, 15);
    const later = pose(rig);
    run(rig, 0.4);
    expect(furthest(pose(rig), later)).toBeGreaterThan(0.02);
    actions().stopAnimation();
    run(rig, 1);
    expect(rig.avatar.vrm!.humanoid.getNormalizedBoneNode("leftUpperLeg")!.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.01);
  });

  it("holds a dance still under reduced motion, and lets it move again when that is turned off", async () => {
    const rig = await rigWithCharacter();
    rig.avatar.reducedMotion = true;
    await play(rig, "dance-sway");
    run(rig, 0.5);
    const held = pose(rig);
    run(rig, 3.3);
    expect(furthest(pose(rig), held)).toBeLessThan(1e-6);
    expect(rig.avatar.vrm!.humanoid.getNormalizedBoneNode("leftUpperArm")!.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.5);
    rig.avatar.reducedMotion = false;
    run(rig, 0.7);
    expect(furthest(pose(rig), held)).toBeGreaterThan(0.02);
    rig.avatar.reducedMotion = true;
    run(rig, 0.5);
    expect(furthest(pose(rig), held)).toBeLessThan(1e-6);
  });

  it("leaves the face and mouth to speaking while a clip plays", async () => {
    const rig = await rigWithCharacter();
    const values = new Map<string, number>();
    Object.defineProperty(rig.avatar.vrm!, "expressionManager", { value: { setValue: (name: string, value: number) => values.set(name, value), update: () => {} } });
    const faces = new ModelFaces({ expressionMap: { sad: { binds: [{}], overrideMouth: "none" } } });
    Object.defineProperty(rig.avatar, "faces", { value: faces });
    await play(rig, "laugh");
    rig.avatar.setState("speaking");
    rig.avatar.setFeeling({ emotion: "sad", strength: 1 });
    rig.avatar.setMouth({ aa: 0.7, ih: 0, ou: 0, ee: 0, oh: 0 });
    run(rig, 1.5);
    expect(values.get("aa")).toBe(0.7);
    expect(values.get("sad")).toBeGreaterThan(0);
  });

  it("lets the reply ask for a gesture over a calm idle, but not during a dance", async () => {
    const calm = await rigWithCharacter();
    await play(calm, "idle-breathe");
    run(calm, 1);
    expect(calm.avatar.playCuedGesture("nod")).toBe(true);
    const dancing = await rigWithCharacter();
    await play(dancing, "wave");
    run(dancing, 0.2);
    expect(dancing.avatar.playCuedGesture("nod")).toBe(false);
  });

  it("is never used by an automatic gesture", async () => {
    const rig = await rigWithCharacter();
    await play(rig, "wave");
    actions().stopAnimation();
    expect(rig.avatar.hasClip("wave")).toBe(false);
  });
});

function holdFetches(): () => void {
  let release = () => {};
  gate = new Promise((resolve) => (release = resolve));
  return () => release();
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const isLoading = (id: string) => view().loadingAnimationIds.has(`starter:${id}`);
const actionCount = (rig: Rig) => (rig.avatar as unknown as { mixer: THREE.AnimationMixer & { stats: { actions: { total: number } } } }).mixer.stats.actions.total;
const playingName = (rig: Rig) => (rig.avatar as unknown as { activeAction: THREE.AnimationAction | null }).activeAction?.getClip().name ?? null;

describe("the Play buttons while the character changes", () => {
  it("become usable once a character that was not there at opening is ready", async () => {
    const rig = makeRig();
    await openPanel(rig);
    expect(view().characterLoaded).toBe(false);
    await rig.avatar.loadFromFile(characterFile());
    expect(view().characterLoaded).toBe(true);
  });

  it("are disabled while another character loads, and come back after it loads or fails", async () => {
    const rig = await rigWithCharacter();
    const loading = rig.avatar.loadFromFile(characterFile());
    expect(view().characterLoaded).toBe(false);
    await loading;
    expect(view().characterLoaded).toBe(true);
    const failing = rig.avatar.loadFromFile(new File(["junk"], "junk.vrm"));
    expect(view().characterLoaded).toBe(false);
    await expect(failing).rejects.toThrow();
    expect(view().characterLoaded).toBe(true);
  });
});

describe("a clip that is slow to arrive", () => {
  it("is fetched once however often it is clicked, and says it is loading", async () => {
    const rig = await rigWithCharacter();
    const played = vi.spyOn(rig.avatar, "playUserClip");
    const release = holdFetches();
    for (let click = 0; click < 3; click += 1) actions().playAnimation("starter:bow");
    await settled();
    expect(requests).toHaveLength(1);
    expect(isLoading("bow")).toBe(true);
    release();
    await vi.waitFor(() => expect(played).toHaveBeenCalled());
    await settled();
    expect(played).toHaveBeenCalledTimes(1);
    expect(isLoading("bow")).toBe(false);
  });

  it("starts only the newest pick", async () => {
    const rig = await rigWithCharacter();
    const played = vi.spyOn(rig.avatar, "playUserClip");
    const release = holdFetches();
    actions().playAnimation("starter:bow");
    await settled();
    gate = Promise.resolve();
    actions().playAnimation("starter:clap");
    await vi.waitFor(() => expect(played).toHaveBeenCalled());
    release();
    await settled();
    expect(played.mock.calls.map(([id]) => id)).toEqual(["starter:clap"]);
  });

  it("is asked for under the page's base path", async () => {
    vi.stubEnv("BASE_URL", "/box/");
    try {
      const rig = await rigWithCharacter();
      await play(rig, "bow");
      expect(requests).toEqual(["/box/animations/bow.vrma"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps quiet about a failure once another clip was picked", async () => {
    const rig = await rigWithCharacter();
    let fail = () => {};
    const failure = new Promise<Response>((resolve) => (fail = () => resolve(new Response("", { status: 404 }))));
    vi.stubGlobal("fetch", (url: string) => (url.endsWith("bow.vrma") ? failure : Promise.resolve(new Response(new Uint8Array(readFileSync(join(PUBLIC_DIR, "animations", "clap.vrma")))))));
    actions().playAnimation("starter:bow");
    await play(rig, "clap");
    fail();
    await settled();
    expect(rig.elements.status.textContent).not.toMatch(/Could not play/);
  });

  it("takes its error down when a retry works", async () => {
    const rig = await rigWithCharacter();
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    actions().playAnimation("starter:bow");
    await vi.waitFor(() => expect(rig.elements.status.textContent).toMatch(/Could not play Bow/));
    servePack();
    await play(rig, "bow");
    expect(rig.elements.status.textContent).toBe("");
  });
});

describe("reading the folder again", () => {
  it("does not fetch starter clips again or pile up actions", async () => {
    const rig = await rigWithCharacter();
    for (let round = 0; round < 5; round += 1) {
      await rig.browser.readFiles([exampleFile("Animations/wave.vrma")]);
      await play(rig, "bow");
      const played = vi.spyOn(rig.avatar, "playUserClip");
      actions().playAnimation("wave");
      await vi.waitFor(() => expect(played).toHaveBeenCalled());
      played.mockRestore();
      run(rig, 0.1);
    }
    expect(requests).toEqual(["/animations/bow.vrma"]);
    expect(actionCount(rig)).toBeLessThanOrEqual(2);
  });
});

describe("leaving the room", () => {
  it("comes back in idle instead of starting the dance again", async () => {
    const rig = await rigWithCharacter();
    run(rig, 0.5);
    await play(rig, "dance-sway");
    run(rig, 1);
    rig.browser.leaveRoom();
    expect(playingName(rig)).toBeNull();
    run(rig, FRAME);
    expect(rig.avatar.vrm!.humanoid.getNormalizedBoneNode("leftUpperLeg")!.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.01);
  });

  it("does not start a clip that was still loading", async () => {
    const rig = await rigWithCharacter();
    const played = vi.spyOn(rig.avatar, "playUserClip");
    const release = holdFetches();
    actions().playAnimation("starter:dance-sway");
    await settled();
    rig.browser.leaveRoom();
    release();
    await settled();
    expect(played).not.toHaveBeenCalled();
  });

  it("leaves a calm idle playing", async () => {
    const rig = await rigWithCharacter();
    await play(rig, "idle-breathe");
    const before = playingName(rig);
    rig.browser.leaveRoom();
    expect(playingName(rig)).toBe(before);
  });
});

function speakingGap(moving: Rig, still: Rig): number {
  let widest = 0;
  for (let frame = 0; frame < 240; frame += 1) {
    for (const rig of [moving, still]) {
      rig.avatar.setState("speaking");
      rig.avatar.setSpeech(frame % 12 < 5 ? 0.7 : 0, "");
      rig.avatar.update(FRAME);
    }
    widest = Math.max(widest, furthest(pose(moving), pose(still)));
  }
  return widest;
}

async function pair(id: string): Promise<[Rig, Rig]> {
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  const rigs: Rig[] = [];
  for (let count = 0; count < 2; count += 1) {
    const rig = await rigWithCharacter();
    await play(rig, id);
    rigs.push(rig);
  }
  rigs[1].avatar.bodyMotionStrength = 0;
  return [rigs[0], rigs[1]];
}

describe("the body over a starter clip", () => {
  it("moves with speech over a calm idle", async () => {
    const [moving, still] = await pair("idle-breathe");
    expect(speakingGap(moving, still)).toBeGreaterThan(0.02);
  });

  it("belongs to a dance while one plays", async () => {
    const [moving, still] = await pair("dance-sway");
    expect(speakingGap(moving, still)).toBeLessThan(1e-6);
  });

  it.each(["wave", "tilt", "check", "bounce"] as const)("shows the %s gesture over a calm idle", async (name) => {
    const [gesturing, plain] = await pair("idle-breathe");
    for (const rig of [gesturing, plain]) run(rig, 0.5);
    expect(gesturing.avatar.triggerGesture(name)).toBe(true);
    let widest = 0;
    for (let elapsed = 0; elapsed < 1.2; elapsed += FRAME) {
      gesturing.avatar.update(FRAME);
      plain.avatar.update(FRAME);
      widest = Math.max(widest, furthest(pose(gesturing), pose(plain)));
    }
    expect(widest).toBeGreaterThan(0.01);
    for (const rig of [gesturing, plain]) run(rig, 2);
    expect(furthest(pose(gesturing), pose(plain))).toBeLessThan(1e-6);
  });

  it.each(["dance-sway", "bow"])("skips an automatic wave during %s", async (id) => {
    const rig = await rigWithCharacter();
    await play(rig, id);
    run(rig, 0.2);
    expect(rig.avatar.triggerGesture("wave")).toBe(false);
    expect(rig.avatar.isWaving()).toBe(false);
  });

  it("returns to the calm idle after a gesture that has its own clip", async () => {
    const rig = await rigWithCharacter();
    await play(rig, "idle-breathe");
    const idle = playingName(rig);
    const clips = (rig.avatar as unknown as { clips: Map<string, THREE.AnimationClip> }).clips;
    clips.set("tilt", new THREE.AnimationClip("tilt", 0.5, []));
    expect(rig.avatar.triggerGesture("tilt")).toBe(true);
    expect(playingName(rig)).toBe("tilt");
    run(rig, 1);
    expect(playingName(rig)).toBe(idle);
  });
});
