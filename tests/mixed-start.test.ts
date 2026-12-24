import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MixedReality, type MixedDeps } from "../src/mixed/session";
import { Room } from "../src/room";
import { fakeGl } from "./helpers/fake-gl";
import { fakeCanvas } from "./helpers/fake-xr";

interface Gate {
  promise: Promise<void>;
  open(): void;
  fail(message: string): void;
}

function gate(): Gate {
  let open = (): void => undefined;
  let fail = (_message: string): void => undefined;
  const promise = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = (message) => reject(new Error(message));
  });
  return { promise, open, fail };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const pageFrames = new Set<number>();
let lastHandle = 0;
const view = { innerWidth: 400, innerHeight: 800, devicePixelRatio: 2, visualViewport: null };

beforeEach(() => {
  pageFrames.clear();
  view.innerWidth = 400;
  vi.stubGlobal("window", view);
  vi.stubGlobal("self", {
    requestAnimationFrame: () => {
      pageFrames.add(++lastHandle);
      return lastHandle;
    },
    cancelAnimationFrame: (handle: number) => void pageFrames.delete(handle),
  });
  vi.stubGlobal(
    "XRWebGLLayer",
    class {
      readonly framebufferWidth = 2000;
      readonly framebufferHeight = 1000;
      readonly ignoreDepthValues = false;
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

class StubSession extends EventTarget {
  inputSources: object[] = [];
  enabledFeatures = ["local-floor"];
  supportedFrameRates = new Float32Array([72, 90]);
  domOverlayState: { type: string } | undefined;
  ended = false;
  xrSpace: Gate | null = null;
  private asked = 0;
  updateTargetFrameRate = vi.fn(async () => undefined);
  requestAnimationFrame = () => 1;
  cancelAnimationFrame = () => undefined;
  updateRenderState = () => undefined;

  requestReferenceSpace = async (type: string): Promise<object> => {
    this.asked += 1;
    if (this.asked > 1) await this.xrSpace?.promise;
    return { type };
  };

  end = async (): Promise<void> => {
    if (this.ended) throw new Error("ended");
    this.ended = true;
    await Promise.resolve();
    this.dispatchEvent(new Event("end"));
  };
}

function rig() {
  let compatible: Gate | null = null;
  const gl = fakeGl(() => compatible?.promise ?? Promise.resolve());
  const canvas = { width: 0, height: 0, style: {}, addEventListener: () => undefined, removeEventListener: () => undefined, getContext: () => gl };
  const room = new Room(canvas as unknown as HTMLCanvasElement, false, "starry");
  room.renderer.render = () => undefined;
  const avatar = { root: new THREE.Group(), lookYaw: 0, vrm: null, verticalExtent: () => ({ bottom: 0, top: 1.7 }) };
  avatar.root.position.set(0.2, 0, 0.1);
  room.scene.add(avatar.root);
  const next: { session: StubSession; refusal: string | null } = { session: new StubSession(), refusal: null };
  const panelCanvas = fakeCanvas();
  const deps = {
    xr: () =>
      ({
        requestSession: async () => {
          if (next.refusal) throw new Error(next.refusal);
          return next.session;
        },
      }) as unknown as XRSystem,
    stage: () => ({ room, avatar: avatar as never }),
    overlayRoot: () => ({}) as Element,
    cannotStart: () => null,
    unlockAudio: vi.fn(),
    notify: vi.fn(),
    message: () => "",
    cardOpen: () => false,
    reducedMotion: () => false,
    mic: { label: () => null, press: vi.fn() },
    stop: vi.fn(),
    createCanvas: vi.fn(() => panelCanvas.canvas),
    entering: vi.fn(),
    frame: vi.fn(),
    left: vi.fn(),
    changed: vi.fn<MixedDeps["changed"]>(),
  } satisfies MixedDeps;
  const mixed = new MixedReality(deps);
  const children = room.scene.children.length;
  const expectPageBack = (): void => {
    const xr = room.renderer.xr;
    expect(mixed.active).toBe(false);
    room.render(0);
    expect([canvas.width, canvas.height, room.renderer.getPixelRatio()]).toEqual([600, 1200, 1.5]);
    expect(xr.isPresenting).toBe(false);
    expect(xr.enabled).toBe(false);
    expect(pageFrames.size).toBe(0);
    expect(room.scene.children).toHaveLength(children);
    expect(room.scene.children.every((child) => child.visible)).toBe(true);
    expect(avatar.root.parent).toBe(room.scene);
    expect(avatar.root.position.toArray()).toEqual([0.2, 0, 0.1]);
    expect(deps.left).toHaveBeenCalledTimes(deps.entering.mock.calls.length);
    if (deps.changed.mock.calls.length > 0) expect(deps.changed).toHaveBeenLastCalledWith({ active: false, overlay: false });
    view.innerWidth = 500;
    room.resize();
    room.render(0);
    expect(canvas.width).toBe(750);
    view.innerWidth = 400;
    room.resize();
    room.render(0);
  };
  const expectAnotherStart = async (): Promise<void> => {
    compatible = null;
    next.refusal = null;
    next.session = new StubSession();
    await mixed.start();
    expect(mixed.active).toBe(true);
    await next.session.end();
    await settle();
    expectPageBack();
  };
  const holdCompatible = (): Gate => (compatible = gate());
  return { room, canvas, mixed, deps, next, avatar, expectPageBack, expectAnotherStart, holdCompatible };
}

describe("a start that does not finish, with the real three.js XR manager", () => {
  it("uses the real manager and resizes the canvas to the headset while presenting", async () => {
    const test = rig();
    expect(test.room.renderer.xr).toBeDefined();
    expect(test.room.renderer.xr.constructor.name).toBe("WebXRManager");
    test.room.render(0);
    expect([test.canvas.width, test.canvas.height]).toEqual([600, 1200]);
    await test.mixed.start();
    expect(test.room.renderer.xr.isPresenting).toBe(true);
    expect([test.canvas.width, test.canvas.height]).toEqual([2000, 1000]);
    const { aspect } = test.room.camera;
    view.innerWidth = 500;
    test.room.resize();
    expect(test.canvas.width).toBe(2000);
    expect(test.room.camera.aspect).toBe(aspect);
    view.innerWidth = 400;
    test.mixed.leave();
    await settle();
    test.expectPageBack();
    await test.expectAnotherStart();
  });

  it("undoes a refused session", async () => {
    const test = rig();
    test.next.refusal = "permission denied";
    await test.mixed.start();
    expect(test.deps.notify).toHaveBeenCalledTimes(1);
    test.expectPageBack();
    await test.expectAnotherStart();
  });

  it("undoes a rejected makeXRCompatible", async () => {
    const test = rig();
    const compatible = test.holdCompatible();
    const started = test.mixed.start();
    await settle();
    compatible.fail("not compatible");
    await started;
    await settle();
    expect(test.deps.notify).toHaveBeenCalledWith("Your room could not be opened: not compatible");
    test.expectPageBack();
    await test.expectAnotherStart();
  });

  it("undoes a session that ends during makeXRCompatible", async () => {
    const test = rig();
    const compatible = test.holdCompatible();
    const started = test.mixed.start();
    await settle();
    await test.next.session.end();
    compatible.open();
    await started;
    await settle();
    expect(test.deps.notify).not.toHaveBeenCalled();
    test.expectPageBack();
    await test.expectAnotherStart();
  });

  it.each(["resolves", "rejects"])("undoes a session that ends while its space is requested and that request %s", async (outcome) => {
    const test = rig();
    const space = gate();
    test.next.session.xrSpace = space;
    const started = test.mixed.start();
    await settle();
    await test.next.session.end();
    if (outcome === "resolves") space.open();
    else space.fail("ended");
    await started;
    await settle();
    expect(test.deps.entering).not.toHaveBeenCalled();
    test.expectPageBack();
    await test.expectAnotherStart();
  });

  it("undoes a start the page gave up on while the space was requested", async () => {
    const test = rig();
    const space = gate();
    test.next.session.xrSpace = space;
    const started = test.mixed.start();
    await settle();
    test.mixed.leave();
    space.open();
    await started;
    await settle();
    expect(test.next.session.ended).toBe(true);
    expect(test.deps.entering).not.toHaveBeenCalled();
    test.expectPageBack();
    await test.expectAnotherStart();
  });

  const breakages: [string, (test: ReturnType<typeof rig>) => void][] = [
    ["stopping the page loops", (test) => test.deps.entering.mockImplementationOnce(() => { throw new Error("broke"); })],
    ["building the headset panel", (test) => test.deps.createCanvas.mockImplementationOnce(() => { throw new Error("broke"); })],
    ["asking for a frame rate", (test) => test.next.session.updateTargetFrameRate.mockImplementationOnce(() => { throw new Error("broke"); })],
    ["telling the page", (test) => test.deps.changed.mockImplementationOnce(() => { throw new Error("broke"); })],
  ];

  it.each(breakages)("undoes a failure while %s", async (_step, breakIt) => {
    const test = rig();
    breakIt(test);
    await test.mixed.start();
    await settle();
    expect(test.deps.notify).toHaveBeenCalledWith("Your room could not be opened: broke");
    test.expectPageBack();
    await test.expectAnotherStart();
  });

  it("restores the canvas when ending the session fails", async () => {
    const test = rig();
    await test.mixed.start();
    test.next.session.end = async () => Promise.reject(new Error("gone"));
    test.mixed.leave();
    await settle();
    test.expectPageBack();
  });
});
