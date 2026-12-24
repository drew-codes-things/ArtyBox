import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_BUTTONS, PANEL_DRAW_ORDER, PANEL_METRES, PANEL_PIXELS, REDRAW_EVERY_MS, HeadsetPanel, buttonAt, wrapLines, type RoomAction } from "../src/mixed/panel";
import { HEAD_TURN_LIMIT, MAX_SCALE, MIN_SCALE } from "../src/mixed/placement";
import { BEAM_METRES, PointerBeam } from "../src/mixed/beam";
import { MixedReality, NEEDS_PAGE_NOTICE, NO_EARS_NOTICE, SESSION_FEATURES, SWAPPED_NOTICE, type MixedDeps } from "../src/mixed/session";
import { INSECURE_NOTICE, IOS_NOTICE, keepFocus, offerRoomView, wireRoomView, wireTwoFingers } from "../src/mixed/setup";
import { MAX_LIGHT_GAIN, MIN_LIGHT_GAIN, Surroundings } from "../src/mixed/surroundings";
import { ChangeCover } from "../src/changecover";
import { Room } from "../src/room";
import { AVATAR_FILL } from "../src/scenes/kit";
import { FakeFrame, FakeManager, FakeSession, fakeCanvas, poseAt, selectEvent } from "./helpers/fake-xr";

const managers = vi.hoisted(() => ({ next: null as unknown, draws: 0 }));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    readonly domElement: HTMLCanvasElement;
    readonly xr = managers.next;
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      this.domElement = canvas;
    }
    setPixelRatio(): void {}
    getPixelRatio(): number {
      return 1;
    }
    setAnimationLoop(): void {}
    setClearColor(): void {}
    setSize(): void {}
    render(): void {
      managers.draws += 1;
    }
    dispose(): void {}
  },
}));

beforeEach(() => vi.stubGlobal("window", { innerWidth: 400, innerHeight: 800, devicePixelRatio: 2, visualViewport: null }));
afterEach(() => vi.unstubAllGlobals());

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

interface Options {
  overlay?: boolean;
  hitTest?: boolean;
  floor?: boolean;
  mic?: string | null;
}

function rig(options: Options = {}) {
  const manager = new FakeManager();
  managers.next = manager;
  managers.draws = 0;
  const room = new Room({ style: {} } as HTMLCanvasElement, false, "starry");
  const session = new FakeSession(options);
  session.floor = options.floor ?? true;
  const springs = vi.fn();
  const avatar = { root: new THREE.Group(), lookYaw: 0, inRoom: false, vrm: { springBoneManager: { reset: springs } }, verticalExtent: () => ({ bottom: 0.1, top: 1.7 }) };
  room.scene.add(avatar.root);
  const clock = { now: 1000 };
  const canvas = fakeCanvas();
  const requestSession = vi.fn(async () => session);
  const state = { card: false, refusal: null as string | null, message: "", reduced: false };
  const deps = {
    xr: () => ({ requestSession }) as unknown as XRSystem,
    stage: () => ({ room, avatar: avatar as never }),
    overlayRoot: () => ({}) as Element,
    cannotStart: () => state.refusal,
    unlockAudio: vi.fn(),
    notify: vi.fn(),
    message: () => state.message,
    cardOpen: () => state.card,
    reducedMotion: () => state.reduced,
    mic: { label: () => (options.mic === undefined ? null : options.mic), press: vi.fn() },
    stop: vi.fn(),
    createCanvas: () => canvas.canvas,
    entering: vi.fn(),
    frame: vi.fn(() => room.render(0.05)),
    left: vi.fn(),
    changed: vi.fn(),
  } satisfies MixedDeps;
  const mixed = new MixedReality(deps, () => clock.now);
  const frame = new FakeFrame();
  const tick = (milliseconds = 250): void => {
    clock.now += milliseconds;
    manager.loop?.(clock.now, frame);
    mixed.lookAtPerson(avatar as never);
  };
  const start = async (): Promise<void> => {
    await mixed.start();
    await flush();
  };
  const trigger = (mode?: string): void => void session.dispatchEvent(selectEvent(frame, mode));
  const anchor = (): THREE.Object3D => avatar.root.parent!;
  return { manager, room, session, avatar, mixed, deps, state, frame, tick, start, trigger, anchor, requestSession, canvas, springs };
}

function panelMesh(room: Room): THREE.Mesh {
  return room.scene.children.find((child) => (child as THREE.Mesh).isMesh && (child as THREE.Mesh).renderOrder === PANEL_DRAW_ORDER) as THREE.Mesh;
}

function ringMesh(room: Room): THREE.Object3D {
  return room.scene.children.find((child) => (child as THREE.Mesh).geometry?.type === "RingGeometry")!;
}

function pointAtButton(test: ReturnType<typeof rig>, action: RoomAction): void {
  const button = PANEL_BUTTONS.find((candidate) => candidate.action === action)!;
  const mesh = panelMesh(test.room);
  mesh.updateMatrixWorld(true);
  const spot = new THREE.Vector3(
    ((button.x + button.width / 2) / PANEL_PIXELS.width - 0.5) * PANEL_METRES.width,
    (0.5 - (button.y + button.height / 2) / PANEL_PIXELS.height) * PANEL_METRES.height,
    0,
  ).applyMatrix4(mesh.matrixWorld);
  test.frame.pointing = poseAt([0, 1.6, 0], spot.toArray());
}

function press(test: ReturnType<typeof rig>, action: RoomAction): void {
  pointAtButton(test, action);
  test.trigger();
  test.frame.pointing = null;
}

describe("offering the room view", () => {
  const elements = () => ({ enter: { hidden: true } as HTMLButtonElement, secureNote: { hidden: true, textContent: "" } as HTMLElement });
  const agent = "Mozilla/5.0 (Linux; Android 10; K) Chrome/140 Mobile";

  it("shows the button only where immersive AR is supported", async () => {
    for (const supported of [true, false]) {
      const shown = elements();
      const isSessionSupported = vi.fn(async () => supported);
      await offerRoomView({ isSecureContext: true, navigator: { userAgent: agent, xr: { isSessionSupported } as unknown as XRSystem } }, shown);
      expect(isSessionSupported).toHaveBeenCalledWith("immersive-ar");
      expect(shown.enter.hidden).toBe(!supported);
    }
  });

  it("says in one sentence that the iPhone browser cannot do it", async () => {
    for (const isSecureContext of [true, false]) {
      const shown = elements();
      await offerRoomView({ isSecureContext, navigator: { userAgent: "Mozilla/5.0 (iPhone)" } }, shown);
      expect(shown.enter.hidden).toBe(true);
      expect(shown.secureNote).toMatchObject({ hidden: false, textContent: IOS_NOTICE });
    }
    expect(IOS_NOTICE.match(/[.!?]/g)).toHaveLength(1);
  });

  it("says nothing on a desktop browser without WebXR", async () => {
    const shown = elements();
    await offerRoomView({ isSecureContext: true, navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0)" } }, shown);
    expect(shown.enter.hidden).toBe(true);
    expect(shown.secureNote.hidden).toBe(true);
  });

  it("stays hidden when the support check fails", async () => {
    const shown = elements();
    const xr = { isSessionSupported: async () => Promise.reject(new Error("blocked")) } as unknown as XRSystem;
    await offerRoomView({ isSecureContext: true, navigator: { userAgent: agent, xr } }, shown);
    expect(shown.enter.hidden).toBe(true);
  });

  it("says a secure page is needed on a device that could otherwise do it", async () => {
    const phone = elements();
    await offerRoomView({ isSecureContext: false, navigator: { userAgent: agent } }, phone);
    expect(phone.secureNote).toMatchObject({ hidden: false, textContent: INSECURE_NOTICE });
    const desktop = elements();
    await offerRoomView({ isSecureContext: false, navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0)" } }, desktop);
    expect(desktop.secureNote.hidden).toBe(true);
  });
});

describe("starting", () => {
  it("asks for immersive AR with optional features and never for the camera picture", async () => {
    const test = rig({ overlay: true });
    await test.start();
    expect(test.requestSession).toHaveBeenCalledWith("immersive-ar", { optionalFeatures: [...SESSION_FEATURES], domOverlay: { root: {} } });
    expect(SESSION_FEATURES.join()).not.toContain("camera-access");
    expect(test.mixed.active).toBe(true);
    expect(test.manager.enabled).toBe(true);
    expect(test.manager.spaceType).toBe("local-floor");
    expect(test.deps.changed).toHaveBeenLastCalledWith({ active: true, overlay: true });
    expect(test.session.updateTargetFrameRate).not.toHaveBeenCalled();
  });

  it("picks 72 frames a second in a headset", async () => {
    const test = rig();
    await test.start();
    expect(test.session.updateTargetFrameRate).toHaveBeenCalledWith(72);
  });

  it("reports a refused start and leaves the page alone", async () => {
    const test = rig();
    test.requestSession.mockRejectedValueOnce(new Error("permission denied"));
    await test.start();
    expect(test.deps.notify).toHaveBeenCalledWith("Your room could not be opened: permission denied");
    expect(test.mixed.active).toBe(false);
    expect(test.deps.entering).not.toHaveBeenCalled();
    expect(test.avatar.root.parent).toBe(test.room.scene);
    expect(test.manager.enabled).toBe(false);
  });

  it("gives the reason instead of asking when the page cannot start", async () => {
    const test = rig();
    test.state.refusal = "Turn portrait mode off first.";
    await test.start();
    expect(test.requestSession).not.toHaveBeenCalled();
    expect(test.deps.notify).toHaveBeenCalledWith("Turn portrait mode off first.");
  });

  it("asks once for two quick taps and drops a session the page no longer wants", async () => {
    const test = rig();
    const first = test.mixed.start();
    const second = test.mixed.start();
    test.mixed.characterChanging();
    await Promise.all([first, second]);
    expect(test.requestSession).toHaveBeenCalledTimes(1);
    expect(test.session.end).toHaveBeenCalled();
    expect(test.mixed.active).toBe(false);
    expect(test.deps.entering).not.toHaveBeenCalled();
    expect(test.manager.enabled).toBe(false);
  });
});

describe("placing with hit-test", () => {
  it("keeps the character hidden with a ring on the floor until a tap", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.frame.surface = [0.4, 0.02, -1.2];
    test.tick();
    expect(test.anchor().visible).toBe(false);
    expect(ringMesh(test.room).visible).toBe(true);
    expect(ringMesh(test.room).position.toArray()).toEqual([expect.closeTo(0.4), expect.closeTo(0.02), expect.closeTo(-1.2)]);
    test.trigger("screen");
    expect(test.anchor().visible).toBe(true);
    expect(test.anchor().position.x).toBeCloseTo(0.4);
    expect(test.anchor().position.y).toBeCloseTo(0.02 - 0.1);
    expect(test.anchor().scale.x).toBe(1);
    expect(test.anchor().rotation.y).toBeCloseTo(Math.atan2(-0.4, 1.2));
    expect(test.springs).toHaveBeenCalled();
    test.tick();
    expect(ringMesh(test.room).visible).toBe(false);
  });

  it("ignores a wall and aims at the floor plane instead", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.frame.surface = [0, 1, -1];
    test.frame.normalUp = false;
    test.tick();
    expect(ringMesh(test.room).position.y).toBeCloseTo(0);
    expect(ringMesh(test.room).position.z).toBeCloseTo(-3.2);
  });

  it("places 1.5 m in front when a tap finds no floor", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.frame.viewer = poseAt([0, 1.6, 0], [0, 1.6, -2]);
    test.tick();
    test.trigger("screen");
    expect(test.anchor().position.z).toBeCloseTo(-1.5);
  });

  it("moves again only after Move or a squeeze", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.frame.surface = [0, 0, -1];
    test.tick();
    test.trigger();
    test.frame.surface = [1, 0, -2];
    test.tick();
    test.trigger();
    expect(test.anchor().position.x).toBeCloseTo(0);
    test.mixed.act("move");
    test.tick();
    test.trigger();
    expect(test.anchor().position.x).toBeCloseTo(1);
    test.session.dispatchEvent(new Event("squeeze"));
    test.frame.surface = [-1, 0, -2];
    test.tick();
    test.trigger();
    expect(test.anchor().position.x).toBeCloseTo(-1);
  });

  it("cancels its hit sources when leaving", async () => {
    const test = rig();
    test.session.inputSources = [{ targetRayMode: "tracked-pointer", targetRaySpace: {} }];
    await test.start();
    expect(test.session.hitSources).toHaveLength(2);
    test.mixed.leave();
    for (const source of test.session.hitSources) expect(source.cancel).toHaveBeenCalled();
  });
});

describe("placing without hit-test", () => {
  it("stands the character 1.5 m in front at floor height at once", async () => {
    const test = rig({ overlay: true, hitTest: false });
    await test.start();
    test.tick();
    expect(test.anchor().visible).toBe(true);
    expect(test.anchor().position.toArray()).toEqual([expect.closeTo(0), expect.closeTo(-0.1), expect.closeTo(-1.5)]);
    expect(test.session.requestHitTestSource).not.toHaveBeenCalled();
    test.mixed.act("move");
    test.frame.viewer = poseAt([0, 1.6, 0], [1, 0, -1]);
    test.tick();
    test.trigger("screen");
    expect(test.anchor().position.x).toBeCloseTo(1);
  });

  it("assumes an eye height when the device has no floor", async () => {
    const test = rig({ overlay: true, hitTest: false, floor: false });
    await test.start();
    test.frame.viewer = poseAt([0, 0, 0], [0, 0, -1]);
    test.tick();
    expect(test.manager.spaceType).toBe("local");
    expect(test.anchor().position.y).toBeCloseTo(-1.5);
  });
});

describe("turning, sizing and looking", () => {
  const placed = async (options: Options = {}) => {
    const test = rig({ overlay: true, hitTest: false, ...options });
    await test.start();
    test.tick();
    return test;
  };

  it("sizes within limits, keeps the feet on the floor and returns to real size", async () => {
    const test = await placed();
    for (let step = 0; step < 30; step += 1) test.mixed.act("bigger");
    expect(test.anchor().scale.x).toBe(MAX_SCALE);
    expect(test.anchor().position.y).toBeCloseTo(-0.1 * MAX_SCALE);
    for (let step = 0; step < 60; step += 1) test.mixed.act("smaller");
    expect(test.anchor().scale.x).toBe(MIN_SCALE);
    test.mixed.act("real-size");
    expect(test.anchor().scale.x).toBe(1);
  });

  it("turns with the buttons, two fingers and the thumbstick", async () => {
    const test = await placed();
    const before = test.anchor().rotation.y;
    test.mixed.act("turn-left");
    expect(test.anchor().rotation.y).toBeCloseTo(before + Math.PI / 12);
    test.mixed.act("turn-right");
    test.mixed.pinch(1.2, 0.3);
    expect(test.anchor().rotation.y).toBeCloseTo(before + 0.3);
    expect(test.anchor().scale.x).toBeCloseTo(1.2);
    test.session.inputSources = [{ gamepad: { axes: [0, 0, 1, -1] } }];
    test.tick(100);
    expect(test.anchor().rotation.y).toBeLessThan(before + 0.3);
    expect(test.anchor().scale.x).toBeGreaterThan(1.2);
  });

  it("does not place from the tap that ends a two finger gesture", async () => {
    const test = await placed();
    test.mixed.act("move");
    test.tick();
    test.mixed.touchStarted();
    test.mixed.pinch(1, 0);
    test.frame.viewer = poseAt([0, 1.6, 0], [1, 0, -1]);
    test.tick();
    test.trigger("screen");
    expect(test.anchor().position.x).toBeCloseTo(0);
    test.mixed.touchStarted();
    test.trigger("screen");
    expect(test.anchor().position.x).toBeCloseTo(1);
  });

  it("turns the head to the person within its limit and not under reduced motion", async () => {
    const test = await placed();
    test.frame.viewer = poseAt([0.3, 1.6, 0], [0, 1, -1.5]);
    test.tick();
    expect(test.avatar.lookYaw).toBeCloseTo(Math.atan2(0.3, 1.5));
    test.frame.viewer = poseAt([4, 1.6, -1.5], [0, 1, -1.5]);
    test.tick();
    expect(test.avatar.lookYaw).toBe(HEAD_TURN_LIMIT);
    test.state.reduced = true;
    test.tick();
    expect(test.avatar.lookYaw).toBe(0);
  });
});

describe("the look of the room view", () => {
  it("hides the scene, keeps the character lit and draws only a soft shadow", async () => {
    const test = rig({ overlay: true, hitTest: false });
    test.room.setScenery("rain");
    for (let step = 0; step < 60; step += 1) test.room.render(0.05);
    await test.start();
    test.tick();
    const visible: THREE.Light[] = [];
    test.room.scene.traverseVisible((object) => {
      if ((object as THREE.Light).isLight) visible.push(object as THREE.Light);
    });
    expect(visible).toHaveLength(3);
    expect(test.room.scene.fog).toBeNull();
    expect(test.room.scene.children.some((child) => child.name === "scenery")).toBe(false);
    expect(managers.draws).toBeGreaterThan(60);
    test.room.setBackground("cosy");
    expect(test.room.scene.fog).toBeNull();
    let lights = 0;
    test.room.scene.traverseVisible((object) => {
      if ((object as THREE.Light).isLight) lights += 1;
    });
    expect(lights).toBe(3);
  });

  it("eases the light estimate and keeps it within bounds", () => {
    const surroundings = new Surroundings(new THREE.Scene());
    const fill = surroundings.lights.children[0] as THREE.AmbientLight;
    const reading = (level: number) => ({
      primaryLightDirection: { x: 0, y: 1, z: 0 },
      primaryLightIntensity: { x: level, y: level, z: level },
      sphericalHarmonicsCoefficients: [level, level, level],
    });
    surroundings.estimate(reading(1000), 1 / 72);
    expect(fill.intensity).toBeLessThan(AVATAR_FILL.intensity * 1.01);
    for (let step = 0; step < 720; step += 1) surroundings.estimate(reading(1000), 1 / 72);
    expect(fill.intensity).toBeCloseTo(AVATAR_FILL.intensity * MAX_LIGHT_GAIN, 2);
    for (let step = 0; step < 720; step += 1) surroundings.estimate(reading(0), 1 / 72);
    expect(fill.intensity).toBeCloseTo(AVATAR_FILL.intensity * MIN_LIGHT_GAIN, 2);
  });
});

describe("leaving", () => {
  async function inRoom(options: Options = {}) {
    const test = rig({ overlay: true, ...options });
    test.avatar.root.position.set(0.2, 0, 0.1);
    test.avatar.root.rotation.y = 0.5;
    const before = {
      camera: test.room.camera.position.clone(),
      turn: test.room.camera.quaternion.clone(),
      fog: test.room.scene.fog,
      children: test.room.scene.children.length,
    };
    await test.start();
    test.frame.surface = [1, 0, -1];
    test.tick();
    test.trigger();
    test.room.camera.position.set(9, 9, 9);
    test.room.camera.quaternion.set(0, 1, 0, 0);
    expect(test.avatar.inRoom).toBe(true);
    const expectRestored = (): void => {
      expect(test.mixed.active).toBe(false);
      expect(test.avatar.inRoom).toBe(false);
      expect(test.avatar.root.parent).toBe(test.room.scene);
      expect(test.avatar.root.position.toArray()).toEqual([0.2, 0, 0.1]);
      expect(test.avatar.root.rotation.y).toBeCloseTo(0.5);
      expect(test.avatar.lookYaw).toBe(0);
      expect(test.room.scene.fog).toBe(before.fog);
      expect(test.room.scene.children).toHaveLength(before.children);
      expect(test.room.scene.children.every((child) => child.visible)).toBe(true);
      expect(test.room.camera.position.toArray()).toEqual(before.camera.toArray());
      expect(test.room.camera.quaternion.toArray()).toEqual(before.turn.toArray());
      expect(test.manager.enabled).toBe(false);
      expect(test.manager.loop).toBeNull();
      expect(test.deps.changed).toHaveBeenLastCalledWith({ active: false, overlay: false });
      expect(test.deps.left).toHaveBeenCalledTimes(1);
    };
    return { test, expectRestored };
  }

  it("restores the page when the system ends the session or it is lost", async () => {
    const { test, expectRestored } = await inRoom();
    await test.session.end();
    expectRestored();
    expect(test.deps.notify).not.toHaveBeenCalled();
  });

  it("restores the page from the leave button", async () => {
    const { test, expectRestored } = await inRoom();
    test.mixed.act("leave");
    await flush();
    expectRestored();
    expect(test.session.end).toHaveBeenCalledTimes(1);
  });

  it("restores the page before a swapped character is adopted", async () => {
    const { test, expectRestored } = await inRoom();
    test.mixed.characterChanging();
    expect(test.avatar.root.parent).toBe(test.room.scene);
    await flush();
    expectRestored();
    expect(test.deps.notify).toHaveBeenCalledWith(SWAPPED_NOTICE);
  });

  it("restores the page even when ending the session fails", async () => {
    const { test, expectRestored } = await inRoom();
    test.session.end.mockRejectedValueOnce(new Error("gone"));
    test.manager.isPresenting = false;
    test.mixed.leave();
    await flush();
    expectRestored();
  });

  it("restores the page when the page is hidden", async () => {
    const { test, expectRestored } = await inRoom();
    const page = Object.assign(new EventTarget(), { hidden: false });
    const elements = { enter: new EventTarget(), secureNote: new EventTarget(), controls: new EventTarget(), body: new EventTarget() };
    wireRoomView(elements as never, test.mixed, page, new EventTarget());
    page.dispatchEvent(new Event("visibilitychange"));
    expect(test.mixed.active).toBe(true);
    page.hidden = true;
    expect(test.mixed.active).toBe(true);
    page.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expectRestored();
  });

  it("can go back in after leaving", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.mixed.leave();
    await flush();
    test.session.ended = false;
    await test.start();
    expect(test.mixed.active).toBe(true);
  });
});

describe("the headset panel and permission card", () => {
  async function inHeadset(options: Options = {}) {
    const test = rig({ hitTest: false, ...options });
    await test.start();
    test.tick();
    return test;
  }

  it("leaves with a shown reason when a card appears, and a trigger never answers it", async () => {
    const test = await inHeadset();
    test.state.card = true;
    test.mixed.act("move");
    test.trigger();
    test.tick();
    await flush();
    expect(test.mixed.active).toBe(false);
    expect(test.deps.notify).toHaveBeenCalledWith(NEEDS_PAGE_NOTICE);
  });

  it("stays in the room on a phone and does not place while a card is open", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.state.card = true;
    test.frame.surface = [1, 0, -1];
    test.tick();
    test.trigger("screen");
    expect(test.mixed.active).toBe(true);
    expect(ringMesh(test.room).visible).toBe(false);
    expect(test.anchor().visible).toBe(false);
  });

  it("has no panel on a phone with the page on screen", async () => {
    const test = rig({ overlay: true });
    await test.start();
    expect(panelMesh(test.room)).toBeUndefined();
  });

  it("shows notices, captions and job news on the panel", async () => {
    const test = await inHeadset();
    test.state.message = "The brain cannot be reached";
    test.tick();
    expect(test.canvas.written.join(" ")).toContain("The brain cannot be reached");
    test.mixed.say("Build needs approval.");
    test.tick();
    expect(test.canvas.written.join(" ")).toContain("Build needs approval.");
  });

  it("is drawn over the veil of an outfit change, and so are the rays", async () => {
    const test = rig();
    await test.start();
    const cover = new THREE.Group();
    new ChangeCover(cover).show({ turn: 0, veil: 1, glitter: true }, 1.6, 0.1);
    const highestCover = Math.max(...cover.children.map((child) => child.renderOrder));
    const rays = test.room.scene.children.filter((child) => child.renderOrder > PANEL_DRAW_ORDER);
    expect([cover.children.length, rays.length]).toEqual([2, 4]);
    expect(panelMesh(test.room).renderOrder).toBeGreaterThan(highestCover);
  });

  it("shows how to place before the first tap", async () => {
    const test = rig();
    test.state.message = "Hello there";
    await test.start();
    test.tick();
    const text = test.canvas.written.join(" ");
    expect(text).toContain("Point at the floor");
    expect(text).toContain("Hello there");
    expect(text.indexOf("Point")).toBeLessThan(text.indexOf("Hello"));
  });

  it("works its buttons with the trigger without moving the character", async () => {
    const test = await inHeadset();
    const spot = test.anchor().position.clone();
    test.mixed.act("move");
    test.tick();
    press(test, "bigger");
    expect(test.anchor().scale.x).toBeCloseTo(1.1);
    press(test, "stop");
    expect(test.deps.stop).toHaveBeenCalled();
    expect(test.anchor().position.x).toBeCloseTo(spot.x);
    press(test, "leave");
    await flush();
    expect(test.mixed.active).toBe(false);
  });

  it("presses hands-free where the browser can hear and says why where it cannot", async () => {
    const hears = await inHeadset({ mic: "Mic off" });
    press(hears, "mic");
    expect(hears.deps.mic.press).toHaveBeenCalled();
    expect(hears.canvas.written).toContain("Mic off");
    const deaf = await inHeadset({ mic: null });
    press(deaf, "mic");
    deaf.tick();
    expect(deaf.deps.mic.press).not.toHaveBeenCalled();
    expect(deaf.canvas.written.join(" ")).toContain(NO_EARS_NOTICE.split(" ").slice(0, 3).join(" "));
  });

  it("maps panel points to buttons and keeps the last lines of long text", () => {
    for (const button of PANEL_BUTTONS) expect(buttonAt(button.x + 1, button.y + 1)).toBe(button.action);
    expect(buttonAt(5, 5)).toBeNull();
    expect(wrapLines("a b c d e f g h", (line) => line.length <= 1)).toEqual(["d", "e", "f", "g", "h"]);
  });
});

describe("touches over the camera view", () => {
  const touch = (type: string, pointerId: number, clientX: number, clientY: number) => Object.assign(new Event(type), { pointerId, clientX, clientY });
  const onButton = () => Object.defineProperty(new Event("beforexrselect", { cancelable: true }), "target", { value: { closest: () => ({}) } });

  it("turns two fingers into growth and turn", () => {
    const body = new EventTarget();
    const mixed = { active: true, pinch: vi.fn(), touchStarted: vi.fn() };
    wireTwoFingers(body, mixed);
    body.dispatchEvent(touch("pointerdown", 1, 0, 0));
    body.dispatchEvent(touch("pointerdown", 2, 100, 0));
    body.dispatchEvent(touch("pointermove", 2, 200, 0));
    expect(mixed.pinch).toHaveBeenLastCalledWith(2, expect.closeTo(0));
    body.dispatchEvent(touch("pointerup", 2, 200, 0));
    mixed.pinch.mockClear();
    body.dispatchEvent(touch("pointermove", 1, 50, 0));
    expect(mixed.pinch).not.toHaveBeenCalled();
  });

  it("keeps a tap on a control from also placing, and routes the room buttons", () => {
    const elements = { enter: new EventTarget(), secureNote: new EventTarget(), controls: new EventTarget(), body: new EventTarget() };
    const mixed = { active: true, act: vi.fn(), start: vi.fn(), leave: vi.fn(), pinch: vi.fn(), touchStarted: vi.fn() };
    wireRoomView(elements as never, mixed as never, new EventTarget(), new EventTarget());
    const tapped = onButton();
    elements.body.dispatchEvent(tapped);
    expect(tapped.defaultPrevented).toBe(true);
    const open = new Event("beforexrselect", { cancelable: true });
    elements.body.dispatchEvent(open);
    expect(open.defaultPrevented).toBe(false);
    elements.controls.dispatchEvent(Object.defineProperty(new Event("click"), "target", { value: { dataset: { roomAction: "move" } } }));
    expect(mixed.act).toHaveBeenCalledWith("move");
    elements.enter.dispatchEvent(new Event("click"));
    expect(mixed.start).toHaveBeenCalled();
  });
});

describe("two controllers", () => {
  const controller = () => ({ targetRayMode: "tracked-pointer", targetRaySpace: {}, gamepad: { axes: [0, 0, 0, 0] } });
  const pull = (test: ReturnType<typeof rig>, type: string, inputSource: object): void =>
    void test.session.dispatchEvent(Object.assign(new Event(type), { frame: test.frame, inputSource }));
  const lines = (room: Room): THREE.Object3D[] => room.scene.children.filter((child) => (child as THREE.Line).isLine);
  const dots = (room: Room): THREE.Object3D[] => room.scene.children.filter((child) => child.renderOrder === PANEL_DRAW_ORDER + 2);

  async function twoHands() {
    const test = rig();
    const left = controller();
    const right = controller();
    test.session.inputSources = [right, left];
    await test.start();
    test.frame.surfaces.set(left.targetRaySpace, [-1, 0, -2]);
    test.frame.surfaces.set(right.targetRaySpace, [1, 0, -2]);
    test.tick();
    return { test, left, right };
  }

  it("places where the controller whose trigger is pressed aims", async () => {
    const { test, right } = await twoHands();
    pull(test, "selectstart", right);
    test.tick();
    expect(ringMesh(test.room).position.x).toBeCloseTo(1);
    pull(test, "select", right);
    expect(test.anchor().position.x).toBeCloseTo(1);
  });

  it("aims with the pressed controller even with no frame in between", async () => {
    const { test, right } = await twoHands();
    pull(test, "selectstart", right);
    pull(test, "select", right);
    expect(test.anchor().position.x).toBeCloseTo(1);
  });

  it("aims with its own ray while its hit source is still on the way", async () => {
    const test = rig();
    const only = controller();
    test.session.inputSources = [only];
    test.session.requestHitTestSource.mockImplementationOnce(async () => ({ cancel: vi.fn(), space: null }));
    test.session.requestHitTestSource.mockImplementationOnce(() => new Promise<never>(() => undefined));
    await test.start();
    test.frame.surface = [1, 0, -2];
    test.frame.poses.set(only.targetRaySpace, poseAt([0, 1, 0], [-1, 0, -2]));
    test.tick();
    expect(ringMesh(test.room).position.x).toBeCloseTo(-1);
  });

  it("does not hand the aim to a screen tap", async () => {
    const { test, left } = await twoHands();
    pull(test, "selectstart", { targetRayMode: "screen", targetRaySpace: {} });
    test.tick();
    expect(ringMesh(test.room).position.x).toBeCloseTo(-1);
    pull(test, "select", left);
    expect(test.anchor().position.x).toBeCloseTo(-1);
  });

  it("draws a ray from each controller and a dot where it meets the panel", async () => {
    const { test, left, right } = await twoHands();
    pointAtButton(test, "bigger");
    test.frame.surfaces.delete(left.targetRaySpace);
    test.frame.poses.set(right.targetRaySpace, test.frame.pointing!);
    test.frame.poses.set(left.targetRaySpace, poseAt([0.3, 1.2, 0], [0.3, 3, -1]));
    test.frame.pointing = null;
    test.tick();
    expect(lines(test.room).map((line) => line.visible)).toEqual([true, true]);
    const [rightDot, leftDot] = dots(test.room);
    expect(rightDot!.visible).toBe(true);
    expect(rightDot!.position.distanceTo(panelMesh(test.room).position)).toBeLessThan(PANEL_METRES.width / 2);
    expect(rightDot!.position.distanceTo(new THREE.Vector3(0, 1.6, 0))).toBeCloseTo(lines(test.room)[0]!.scale.z);
    expect(leftDot!.visible).toBe(false);
    expect(lines(test.room)[1]!.scale.z).toBe(BEAM_METRES);
  });

  it("puts the dot of the aiming controller where it would place", async () => {
    const { test, left } = await twoHands();
    test.frame.poses.set(left.targetRaySpace, poseAt([0, 1, 0], [-1, 0, -2]));
    test.tick();
    const dot = dots(test.room)[1]!;
    expect(dot.visible).toBe(true);
    expect(dot.position.distanceTo(new THREE.Vector3(-1, 0, -2))).toBeLessThan(0.001);
  });

  it("keeps the same beam objects from frame to frame and removes them on leaving", async () => {
    const { test } = await twoHands();
    const drawn = [...lines(test.room), ...dots(test.room)];
    const shared = drawn.map((object) => [object.position, object.quaternion, object.scale]);
    test.tick();
    expect([...lines(test.room), ...dots(test.room)]).toEqual(drawn);
    drawn.forEach((object, index) => expect(object.position).toBe(shared[index]![0]));
    test.mixed.leave();
    expect(lines(test.room)).toHaveLength(0);
    expect(dots(test.room)).toHaveLength(0);
  });

  it("drops the ray and hit source of a controller that goes away", async () => {
    const { test, left, right } = await twoHands();
    test.session.inputSources = [right];
    test.session.dispatchEvent(new Event("inputsourceschange"));
    test.tick();
    const source = test.session.hitSources.find((hits) => hits.space === left.targetRaySpace)!;
    expect(source.cancel).toHaveBeenCalled();
    expect(lines(test.room).map((line) => line.visible)).toEqual([true, false]);
    expect(ringMesh(test.room).position.x).toBeCloseTo(1);
  });
});

describe("work that arrives late or out of turn", () => {
  const pointer = { targetRayMode: "tracked-pointer", targetRaySpace: {} };

  function held() {
    const waiting: ((source: { cancel: ReturnType<typeof vi.fn> }) => void)[] = [];
    const test = rig();
    test.session.requestHitTestSource.mockImplementation(() => new Promise((resolve) => waiting.push(resolve as never)));
    const deliver = async () => {
      const source = { cancel: vi.fn(), space: null };
      waiting.shift()!(source);
      await flush();
      return source;
    };
    return { test, deliver };
  }

  it("cancels a viewer hit source that arrives after leaving", async () => {
    const { test, deliver } = held();
    await test.start();
    test.mixed.leave();
    expect((await deliver()).cancel).toHaveBeenCalled();
  });

  it("cancels a controller hit source that arrives after the controller went or after leaving", async () => {
    for (const goes of ["controller", "page"]) {
      const { test, deliver } = held();
      test.session.inputSources = [pointer];
      await test.start();
      await deliver();
      if (goes === "controller") {
        test.session.inputSources = [];
        test.session.dispatchEvent(new Event("inputsourceschange"));
      } else test.mixed.leave();
      expect((await deliver()).cancel).toHaveBeenCalled();
    }
  });

  it("does not ask for hit sources once the viewer request resolves after leaving", async () => {
    const test = rig();
    test.session.inputSources = [pointer];
    await test.mixed.start();
    test.mixed.leave();
    await flush();
    expect(test.session.requestHitTestSource.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("ignores frames, taps, buttons, fingers and looks once leaving", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.frame.surface = [1, 0, -1];
    test.tick();
    test.trigger("screen");
    test.mixed.act("move");
    test.frame.surface = [2, 0, -2];
    test.tick();
    const loop = test.manager.loop!;
    const anchor = test.anchor();
    const listened = test.session.end.getMockImplementation()!;
    test.session.end.mockImplementation(async () => undefined);
    test.mixed.leave();
    const before = [anchor.scale.x, anchor.rotation.y, anchor.position.x];
    const reads = vi.spyOn(test.frame, "getViewerPose");
    loop(2000, test.frame);
    test.mixed.act("bigger");
    test.mixed.act("stop");
    test.mixed.pinch(1.3, 1);
    test.avatar.lookYaw = 0.4;
    test.mixed.lookAtPerson(test.avatar as never);
    test.trigger("screen");
    test.session.dispatchEvent(new Event("squeeze"));
    expect(reads).not.toHaveBeenCalled();
    expect(test.deps.stop).not.toHaveBeenCalled();
    expect(test.avatar.lookYaw).toBe(0.4);
    expect([anchor.scale.x, anchor.rotation.y, anchor.position.x]).toEqual(before);
    test.mixed.leave();
    expect(test.session.end).toHaveBeenCalledTimes(1);
    test.session.end.mockImplementation(listened);
  });

  it("removes every listener it added", async () => {
    const test = rig();
    const added = vi.spyOn(test.session, "addEventListener");
    const removed = vi.spyOn(test.session, "removeEventListener");
    const managerAdded = vi.spyOn(test.manager, "addEventListener");
    const managerRemoved = vi.spyOn(test.manager, "removeEventListener");
    await test.start();
    test.mixed.leave();
    await flush();
    for (const type of ["select", "selectstart", "squeeze", "inputsourceschange"]) {
      const listener = added.mock.calls.find((call) => call[0] === type)![1];
      expect(removed).toHaveBeenCalledWith(type, listener);
    }
    expect(managerRemoved).toHaveBeenCalledWith("sessionend", managerAdded.mock.calls.find((call) => call[0] === "sessionend")![1]);
  });

  it("does not start a second session while in the room, or keep news for later", async () => {
    const test = rig({ hitTest: false });
    test.mixed.say("Old news.");
    await test.start();
    await test.mixed.start();
    expect(test.requestSession).toHaveBeenCalledTimes(1);
    test.tick();
    expect(test.canvas.written.join(" ")).not.toContain("Old news");
  });

  it("does not enter when the session ends before the floor is known", async () => {
    const test = rig();
    test.session.requestReferenceSpace = async (type: string) => {
      await test.session.end();
      return { type };
    };
    await test.start();
    expect(test.deps.entering).not.toHaveBeenCalled();
    expect(test.mixed.active).toBe(false);
  });

  it("resets the springs when placing and when putting the character back", async () => {
    const test = rig({ hitTest: false });
    await test.start();
    test.tick();
    expect(test.springs).toHaveBeenCalledTimes(1);
    test.mixed.leave();
    expect(test.springs).toHaveBeenCalledTimes(2);
  });

  it("releases every geometry, material and texture it made", async () => {
    const test = rig();
    test.session.inputSources = [pointer];
    const before = new Set(test.room.scene.children);
    await test.start();
    const spies: ReturnType<typeof vi.spyOn>[] = [];
    for (const child of test.room.scene.children.filter((made) => !before.has(made))) {
      child.traverse((object) => {
        const { geometry, material } = object as THREE.Mesh;
        if (!geometry) return;
        const skin = material as THREE.MeshBasicMaterial;
        spies.push(vi.spyOn(geometry, "dispose"), vi.spyOn(skin, "dispose"));
        if (skin.map) spies.push(vi.spyOn(skin.map, "dispose"));
      });
    }
    test.mixed.leave();
    expect(spies.length).toBeGreaterThan(12);
    for (const spy of spies) expect(spy).toHaveBeenCalled();
  });

  it("does not resize or move the character before it is placed", async () => {
    const test = rig({ overlay: true });
    await test.start();
    test.session.inputSources = [{ gamepad: { axes: [0, 0, 1, -1] } }];
    test.tick(100);
    test.mixed.pinch(1.3, 1);
    test.frame.surface = [1, 0, -1];
    test.session.inputSources = [];
    test.tick();
    test.mixed.touchStarted();
    test.trigger("screen");
    expect(test.anchor().scale.x).toBe(1);
    expect(test.anchor().rotation.y).toBeCloseTo(Math.atan2(-1, 1));
  });

  it("redraws the panel no more often than its limit", () => {
    const drawn = fakeCanvas();
    const panel = new HeadsetPanel(new THREE.Scene(), drawn.canvas);
    const eye = new THREE.Vector3(0, 1.6, 0);
    const ahead = new THREE.Vector3(0, 0, -1);
    const update = (now: number, text: string) => {
      panel.show("", text, "Mic");
      panel.update(now, 0, eye, ahead);
      return drawn.written.join(" ");
    };
    expect(update(1000, "first")).toContain("first");
    expect(update(1000 + REDRAW_EVERY_MS - 1, "second")).not.toContain("second");
    expect(update(1000 + REDRAW_EVERY_MS, "second")).toContain("second");
    const count = drawn.written.length;
    update(5000, "second");
    expect(drawn.written).toHaveLength(count);
  });

  it("hides a beam until it is aimed", () => {
    const beam = new PointerBeam(new THREE.Scene());
    expect([beam.line.visible, beam.dot.visible]).toEqual([false, false]);
  });
});

describe("the page around the room view", () => {
  const elements = () => ({ enter: new EventTarget(), secureNote: new EventTarget(), controls: new EventTarget(), body: new EventTarget() });

  it("shows the reason at once, so a question asked next is not answered before it", async () => {
    const test = rig();
    await test.start();
    test.mixed.leave("Because.");
    expect(test.deps.notify).toHaveBeenCalledWith("Because.");
    await flush();
    expect(test.deps.notify).toHaveBeenCalledTimes(1);
  });

  it("does not enter when the page is hidden while starting", async () => {
    const test = rig();
    const page = Object.assign(new EventTarget(), { hidden: false });
    wireRoomView(elements() as never, test.mixed, page, new EventTarget());
    const started = test.mixed.start();
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    await started;
    await flush();
    expect(test.deps.entering).not.toHaveBeenCalled();
    expect(test.session.end).toHaveBeenCalled();
    expect(test.mixed.active).toBe(false);
  });

  it("leaves on pagehide", async () => {
    const test = rig();
    const view = new EventTarget();
    wireRoomView(elements() as never, test.mixed, new EventTarget(), view);
    await test.start();
    view.dispatchEvent(new Event("pagehide"));
    await flush();
    expect(test.mixed.active).toBe(false);
    expect(test.session.end).toHaveBeenCalled();
  });

  const inside = (selector: string) => ({ closest: (list: string) => (list.split(", ").includes(selector) ? {} : null) });

  it("treats the outfit card as a control, and a finger on a control as no gesture", () => {
    const body = new EventTarget();
    const mixed = { active: true, act: vi.fn(), start: vi.fn(), leave: vi.fn(), pinch: vi.fn(), touchStarted: vi.fn() };
    wireRoomView({ ...elements(), body } as never, mixed as never, new EventTarget(), new EventTarget());
    const onCard = Object.defineProperty(new Event("beforexrselect", { cancelable: true }), "target", { value: inside("#outfit-ask") });
    body.dispatchEvent(onCard);
    expect(onCard.defaultPrevented).toBe(true);
    const finger = (type: string, pointerId: number, clientX: number, target: unknown) =>
      Object.defineProperty(Object.assign(new Event(type), { pointerId, clientX, clientY: 0 }), "target", { value: target });
    body.dispatchEvent(finger("pointerdown", 1, 0, inside("#outfit-ask")));
    body.dispatchEvent(finger("pointerdown", 2, 100, inside("button")));
    body.dispatchEvent(finger("pointermove", 2, 200, null));
    expect(mixed.touchStarted).not.toHaveBeenCalled();
    expect(mixed.pinch).not.toHaveBeenCalled();
    body.dispatchEvent(finger("pointerdown", 3, 0, null));
    expect(mixed.touchStarted).toHaveBeenCalledTimes(1);
  });

  it("moves focus into the room controls and back out", () => {
    const page = { activeElement: null as unknown, body: {} };
    const button = () => {
      const made = { focus: vi.fn(() => void (page.activeElement = made)) };
      return made;
    };
    const parts = { enter: button(), first: button(), fallback: button(), controls: { contains: (node: unknown) => node === parts.first } };
    keepFocus(page, parts, { active: true, overlay: true });
    expect(page.activeElement).toBe(parts.first);
    keepFocus(page, parts, { active: false, overlay: false });
    expect(page.activeElement).toBe(parts.enter);
    page.activeElement = page.body;
    parts.enter.focus.mockImplementationOnce(() => undefined);
    keepFocus(page, parts, { active: false, overlay: false });
    expect(page.activeElement).toBe(parts.fallback);
    const elsewhere = {};
    page.activeElement = elsewhere;
    keepFocus(page, parts, { active: false, overlay: false });
    expect(page.activeElement).toBe(elsewhere);
    keepFocus(page, parts, { active: true, overlay: false });
    expect(page.activeElement).toBe(elsewhere);
  });
});
