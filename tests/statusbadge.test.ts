import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { ActivityTracker } from "../src/activity";
import { StatusBadge } from "../src/statusbadge";

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

function rig(options: { stored?: string; parts?: { status: boolean; rect: ReturnType<typeof box>; text?: ReturnType<typeof box> }[] } = {}) {
  const writes: boolean[] = [];
  let hidden = true;
  const made: { name: string; attributes: Record<string, string> }[] = [];
  const node = {
    get hidden() {
      return hidden;
    },
    set hidden(value: boolean) {
      writes.push(value);
      hidden = value;
    },
    dataset: {} as Record<string, string>,
    style: { transform: "" },
    offsetWidth: 36,
    append: () => undefined,
    ownerDocument: {
      createElementNS: (_: string, name: string) => {
        const element = { name, attributes: {} as Record<string, string>, setAttribute: vi.fn((key: string, value: string) => void (element.attributes[key] = value)), append: () => undefined };
        made.push(element);
        return element;
      },
    },
  };
  const parts = (options.parts ?? []).map((part) => ({
    classList: { contains: () => part.status },
    getBoundingClientRect: () => part.rect,
    ownerDocument: { createRange: () => ({ selectNodeContents: () => undefined, getBoundingClientRect: () => part.text }) },
  }));
  const setting = Object.assign(new EventTarget(), { checked: false });
  const store = new Map<string, string>(options.stored === undefined ? [] : [["artybox.status-badge", options.stored]]);
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
  const tracker = new ActivityTracker();
  const badge = new StatusBadge(
    node as unknown as HTMLElement,
    { querySelectorAll: () => parts } as unknown as HTMLElement,
    tracker,
    setting as unknown as HTMLInputElement,
    storage as unknown as Storage,
  );
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
  camera.position.set(0, 1.4, 3);
  camera.updateMatrixWorld(true);
  const head = { point: new THREE.Vector3(0, 1.3, 0) as THREE.Vector3 | null };
  const avatar = { bonePoint: () => head.point?.clone() ?? null, bodyScale: () => 1 };
  const canvas = { getBoundingClientRect: () => box(0, 0, 800, 800) };
  const frame = (now = 0) => badge.frame(now, avatar as never, camera, canvas as unknown as HTMLCanvasElement);
  const toggle = (checked: boolean) => {
    setting.checked = checked;
    setting.dispatchEvent(new Event("change"));
  };
  const path = () => made.find((element) => element.name === "path")!;
  const spot = () => /translate\((-?\d+)px, (-?\d+)px\)/.exec(node.style.transform)!.slice(1).map(Number);
  return { badge, node, writes, tracker, setting, store, head, frame, toggle, path, spot };
}

describe("status badge", () => {
  it("leaves an idle badge untouched on every frame", () => {
    const { writes, frame } = rig();
    frame(0);
    frame(16);
    frame(32);
    expect(writes).toEqual([]);
  });

  it("writes only when it appears, changes or goes", () => {
    const { node, writes, tracker, frame, path } = rig();
    const turn = tracker.begin(0);
    frame(0);
    frame(16);
    expect(writes).toEqual([false]);
    expect(node.dataset.activity).toBe("thinking");
    expect(path().attributes.d).toBeDefined();
    const drawn = path().attributes.d;
    tracker.observe(turn, { type: "tool", name: "web_search" }, 1000);
    frame(1000);
    frame(1016);
    expect(node.dataset.activity).toBe("searching");
    expect(path().attributes.d).not.toBe(drawn);
    expect(vi.mocked((path() as unknown as { setAttribute: () => void }).setAttribute)).toHaveBeenCalledTimes(2);
    tracker.clear();
    frame(2000);
    frame(2016);
    expect(writes).toEqual([false, true]);
  });

  it("hides when the head is not on screen", () => {
    const { node, tracker, head, frame } = rig();
    tracker.begin(0);
    frame(0);
    head.point = null;
    frame(16);
    expect(node.hidden).toBe(true);
  });

  it("starts switched off when stored so, and stays hidden", () => {
    const { node, setting, tracker, frame } = rig({ stored: "0" });
    tracker.begin(0);
    frame(0);
    expect([setting.checked, node.hidden]).toEqual([false, true]);
  });

  it("hides at once when switched off, remembers the choice and comes back", () => {
    const { node, store, tracker, frame, toggle } = rig();
    tracker.begin(0);
    frame(0);
    toggle(false);
    expect([node.hidden, store.get("artybox.status-badge")]).toEqual([true, "0"]);
    toggle(true);
    expect(store.get("artybox.status-badge")).toBe("1");
    frame(16);
    expect(node.hidden).toBe(false);
    toggle(true);
    expect(node.hidden).toBe(false);
  });

  it("stays below header parts that cover its column, measuring the status by its text", () => {
    const place = (parts: NonNullable<Parameters<typeof rig>[0]>["parts"]) => {
      const { tracker, frame, spot } = rig({ parts });
      tracker.begin(0);
      frame(0);
      return spot();
    };
    const free = place([]);
    const across = (bottom: number) => box(0, 0, 800, bottom);
    const [, under] = place([{ status: false, rect: across(free[1] + 40) }]);
    expect(under).toBeGreaterThanOrEqual(free[1] + 40);
    expect(place([{ status: false, rect: box(0, 0, 5, 700) }])).toEqual(free);
    expect(place([{ status: false, rect: box(700, 0, 800, 700) }])).toEqual(free);
    expect(place([{ status: false, rect: box(400, 0, 400, 700) }])).toEqual(free);
    expect(place([{ status: true, rect: across(700), text: box(0, 0, 5, 20) }])).toEqual(free);
  });

  it("goes beside a head that reaches the top when no header part is in the way", () => {
    const { tracker, head, frame, spot } = rig();
    head.point = new THREE.Vector3(0, 2.25, 0);
    tracker.begin(0);
    frame(0);
    const [x, y] = spot();
    expect(y).toBeGreaterThanOrEqual(4);
    expect(Math.abs(x + 18 - 400)).toBeGreaterThan(18);
  });

  it("can be hidden from outside", () => {
    const { badge, node, tracker, frame } = rig();
    tracker.begin(0);
    frame(0);
    badge.hide();
    expect(node.hidden).toBe(true);
  });

  it("is a new look when it comes back with the same icon after it was hidden", () => {
    const { badge, tracker } = rig();
    tracker.begin(0);
    const before = badge.wantedLook(0);
    badge.hide();
    expect(badge.wantedLook(16)).not.toBe(before);
  });

  it("is a new look when it appears, changes or comes back, and hides without waiting", () => {
    const { badge, node, tracker, frame } = rig();
    const idle = badge.wantedLook(0);
    const turn = tracker.begin(0);
    const thinking = badge.wantedLook(0);
    expect(thinking).not.toBe(idle);
    expect(badge.wantedLook(16)).toBe(thinking);
    frame(16);
    tracker.observe(turn, { type: "tool", name: "web_search" }, 1000);
    const searching = badge.wantedLook(1000);
    expect(searching).not.toBe(thinking);
    frame(1000);
    tracker.clear();
    expect(badge.wantedLook(1016)).toBe(searching);
    expect(node.hidden).toBe(true);
    tracker.begin(1032);
    expect(badge.wantedLook(1032)).not.toBe(searching);
  });
});
