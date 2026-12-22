import * as THREE from "three";
import { vi } from "vitest";

export function poseAt(eye: THREE.Vector3Tuple, target: THREE.Vector3Tuple) {
  const from = new THREE.Vector3(...eye);
  const matrix = new THREE.Matrix4().lookAt(from, new THREE.Vector3(...target), new THREE.Vector3(0, 1, 0));
  matrix.setPosition(from);
  return { transform: { matrix: new Float32Array(matrix.elements) } };
}

export class FakeSession extends EventTarget {
  enabledFeatures: string[];
  inputSources: object[] = [];
  supportedFrameRates = new Float32Array([72, 90]);
  domOverlayState: { type: string } | undefined;
  ended = false;
  floor = true;
  hitSources: { cancel: ReturnType<typeof vi.fn>; space: unknown }[] = [];
  readonly updateTargetFrameRate = vi.fn(async () => undefined);
  readonly requestHitTestSource = vi.fn(async (options?: { space: unknown }) => {
    const source = { cancel: vi.fn(), space: options?.space };
    this.hitSources.push(source);
    return source;
  });

  constructor(options: { overlay?: boolean; hitTest?: boolean } = {}) {
    super();
    this.enabledFeatures = options.hitTest === false ? ["local-floor"] : ["local-floor", "hit-test"];
    this.domOverlayState = options.overlay ? { type: "screen" } : undefined;
  }

  requestReferenceSpace = async (type: string): Promise<object> => {
    if (type === "local-floor" && !this.floor) throw new Error("no floor");
    return { type };
  };

  end = vi.fn(async () => {
    if (this.ended) throw new Error("ended");
    this.ended = true;
    this.dispatchEvent(new Event("end"));
  });
}

export class FakeManager extends EventTarget {
  enabled = false;
  isPresenting = false;
  spaceType = "";
  loop: ((time: number, frame?: object) => void) | null = null;

  setReferenceSpaceType(type: string): void {
    this.spaceType = type;
  }

  async setSession(session: FakeSession): Promise<void> {
    this.isPresenting = true;
    session.addEventListener("end", () => {
      this.isPresenting = false;
      this.dispatchEvent(new Event("sessionend"));
    });
  }

  getReferenceSpace(): object {
    return {};
  }

  setAnimationLoop(loop: ((time: number, frame?: object) => void) | null): void {
    this.loop = loop;
  }
}

export class FakeFrame {
  viewer = poseAt([0, 1.6, 0], [0, 0.6, -2]);
  pointing: ReturnType<typeof poseAt> | null = null;
  surface: THREE.Vector3Tuple | null = null;
  normalUp = true;
  readonly poses = new Map<unknown, ReturnType<typeof poseAt>>();
  readonly surfaces = new Map<unknown, THREE.Vector3Tuple>();

  getViewerPose(): object {
    return this.viewer;
  }

  getPose(space?: unknown): object {
    return this.poses.get(space) ?? this.pointing ?? this.viewer;
  }

  getHitTestResults(source?: { space: unknown }): object[] {
    const surface = this.surfaces.get(source?.space) ?? this.surface;
    if (!surface) return [];
    const matrix = new THREE.Matrix4();
    if (!this.normalUp) matrix.makeRotationX(Math.PI / 2);
    matrix.setPosition(...surface);
    return [{ getPose: () => ({ transform: { matrix: new Float32Array(matrix.elements) } }) }];
  }
}

export function fakeCanvas() {
  const written: string[] = [];
  const pen = {
    clearRect: () => undefined,
    fillRect: () => undefined,
    fillText: (text: string) => void written.push(text),
    measureText: (text: string) => ({ width: text.length * 16 }),
  };
  return { written, canvas: { width: 0, height: 0, getContext: () => pen } as unknown as HTMLCanvasElement };
}

export function selectEvent(frame: FakeFrame, targetRayMode = "tracked-pointer"): Event {
  return Object.assign(new Event("select"), { frame, inputSource: { targetRayMode, targetRaySpace: {} } });
}
