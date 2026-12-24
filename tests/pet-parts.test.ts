import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { PetBody } from "../src/pet/body";
import { isPetView, PET_BRIDGE_NAME, petBridge, type ChatCommand, type MovedChat, type PetBridge, type PetSettings } from "../src/pet/bridge";
import { connectChat, SHOW_WAIT_MS, untilShown } from "../src/pet/chatlink";
import { PetReporter, solidBoxes } from "../src/pet/reporter";
import { setupPetSettings, type PetSettingsParts } from "../src/pet/settings";
import { MAX_HEADING } from "../src/walk";
import { FakeElement, FakeTarget, installFakeDom } from "./helpers/fake-dom";
import { adoptFake, fakeVrm } from "./helpers/fake-vrm";

const CHAT: MovedChat = { messages: [{ role: "user", content: "hello" }], listens: true, isMuted: false, model: "arty", key: null, draft: "", isDraftCut: false };
const BRIDGE_NAMES = ["isChatHere", "ready", "answer", "report", "read", "change", "onChat", "onLook", "onSettings"];

function fullBridge(): PetBridge {
  return Object.fromEntries(BRIDGE_NAMES.map((name) => [name, () => undefined])) as unknown as PetBridge;
}

describe("the pet's bridge", () => {
  it("is used only when the desktop app offers all of it", () => {
    const bridge = fullBridge();
    expect(petBridge({ [PET_BRIDGE_NAME]: bridge })).toBe(bridge);
    expect(petBridge({})).toBeNull();
    for (const name of BRIDGE_NAMES) expect(petBridge({ [PET_BRIDGE_NAME]: { ...bridge, [name]: undefined } })).toBeNull();
  });

  it("makes no page a pet outside the desktop app", () => {
    expect(isPetView(fullBridge(), "?view=pet")).toBe(true);
    expect(isPetView(fullBridge(), "")).toBe(false);
    expect(isPetView(null, "?view=pet")).toBe(false);
  });
});

describe("moving the chat", () => {
  function link(home: Partial<Parameters<typeof connectChat>[1]> = {}) {
    const answers: unknown[] = [];
    let send: (command: ChatCommand) => void = () => undefined;
    const kept = { take: () => CHAT, give: vi.fn(async () => undefined), carryOn: vi.fn(), ...home };
    connectChat({ answer: async (id, result) => void answers.push([id, result]), onChat: (listener) => void (send = listener) }, kept);
    const ask = async (command: ChatCommand): Promise<void> => {
      send(command);
      await new Promise((resolve) => setTimeout(resolve));
    };
    return { ask, answers, kept };
  }

  it("answers each request under its own number", async () => {
    const { ask, answers, kept } = link();
    await ask({ kind: "take", id: 4 });
    await ask({ kind: "give", id: 5, chat: CHAT, isShown: true });
    expect(answers).toEqual([[4, { chat: CHAT }], [5, {}]]);
    expect(kept.give).toHaveBeenCalledWith(CHAT, true);
  });

  it("says why a chat could not be taken up", async () => {
    const { ask, answers } = link({ give: async () => Promise.reject(new Error("no microphone")) });
    await ask({ kind: "give", id: 1, chat: CHAT, isShown: true });
    expect(answers).toEqual([[1, { problem: "no microphone" }]]);
  });

  it("carries on without an answer", async () => {
    const { ask, answers, kept } = link();
    await ask({ kind: "carry-on" });
    expect(kept.carryOn).toHaveBeenCalledOnce();
    expect(answers).toEqual([]);
  });

  it("does not take a change that leaves the window hidden for being shown", async () => {
    vi.useFakeTimers();
    const page = Object.assign(new FakeTarget(), { hidden: true });
    let shown: boolean | null = null;
    void untilShown(page as unknown as Document).then((answer) => (shown = answer));
    page.dispatch("visibilitychange");
    await vi.advanceTimersByTimeAsync(SHOW_WAIT_MS - 1);
    expect(shown).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toBe(false);
    vi.useRealTimers();
  });

  it("waits for a window that is just being shown, but not for ever", async () => {
    vi.useFakeTimers();
    const page = Object.assign(new FakeTarget(), { hidden: true });
    const waiting = untilShown(page as unknown as Document);
    page.dispatch("visibilitychange");
    page.hidden = false;
    page.dispatch("visibilitychange");
    expect(await waiting).toBe(true);
    page.hidden = true;
    const inVain = untilShown(page as unknown as Document);
    await vi.advanceTimersByTimeAsync(SHOW_WAIT_MS);
    expect(await inVain).toBe(false);
    vi.useRealTimers();
  });
});

describe("the pet's body", () => {
  function figure() {
    const { vrm } = fakeVrm();
    const legs = new Map(["leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg"].map((name) => [name, new THREE.Object3D()]));
    const find = vrm.humanoid.getNormalizedBoneNode;
    vrm.humanoid.getNormalizedBoneNode = (name: string) => legs.get(name) ?? find(name);
    const avatar = Object.assign(new Avatar({ reducedMotion: false }), { vrm: vrm as never });
    return { avatar, bend: (name: string) => legs.get(name)!.rotation.x };
  }
  const run = (body: PetBody, avatar: Avatar, seconds: number): void => {
    for (let elapsed = 0; elapsed < seconds; elapsed += 0.05) body.tick(avatar, 0.05);
  };

  it("steps and turns the way the window goes, then stands straight again", () => {
    const { avatar, bend } = figure();
    const body = new PetBody();
    body.look = { activity: "walk", direction: 1, opacity: 1 };
    run(body, avatar, 3.2);
    expect(avatar.root.rotation.y).toBeCloseTo(MAX_HEADING, 2);
    expect(bend("leftUpperLeg")).not.toBe(0);
    expect(bend("leftUpperLeg")).toBeCloseTo(-bend("rightUpperLeg"));
    body.look = { activity: "walk", direction: -1, opacity: 1 };
    run(body, avatar, 3);
    expect(avatar.root.rotation.y).toBeCloseTo(-MAX_HEADING, 2);
    body.look = { activity: "stand", direction: 0, opacity: 1 };
    run(body, avatar, 3);
    expect(avatar.root.rotation.y).toBe(0);
    expect(bend("leftUpperLeg")).toBeCloseTo(0);
  });

  it("naps only while told to", () => {
    const { avatar } = figure();
    const body = new PetBody();
    body.look = { activity: "nap", direction: 0, opacity: 1 };
    run(body, avatar, 0.1);
    expect(avatar.isNapping).toBe(true);
    body.look = { activity: "stand", direction: 0, opacity: 1 };
    run(body, avatar, 0.1);
    expect(avatar.isNapping).toBe(false);
  });

  it("sleeps with closed eyes and a lowered head, and lifts it on waking", () => {
    const avatar = new Avatar({ reducedMotion: true });
    const { bone, weights } = adoptFake(avatar);
    const live = (seconds: number): void => {
      for (let elapsed = 0; elapsed < seconds; elapsed += 0.05) avatar.update(0.05);
    };
    live(2);
    const awake = bone("head").rotation.x;
    avatar.isNapping = true;
    live(8);
    expect(weights.get("blink")).toBe(1);
    expect(bone("head").rotation.x).toBeGreaterThan(awake + 0.3);
    avatar.isNapping = false;
    live(3);
    expect(weights.get("blink")).toBeLessThan(1);
    expect(bone("head").rotation.x).toBeCloseTo(awake, 1);
  });
});

describe("the pet's report", () => {
  it("names only the parts that can be seen", () => {
    const part = (width: number) => ({ getBoundingClientRect: () => ({ x: 1, y: 2, width, height: 3, top: 2 }) }) as unknown as HTMLElement;
    expect(solidBoxes([part(5), part(0)])).toEqual([{ x: 1, y: 2, width: 5, height: 3 }]);
  });

  it("is sent only when something changed", () => {
    const report = vi.fn(async () => undefined);
    const now = { isTalking: false, isMotionReduced: false, isDraftSent: false, solid: [] };
    const reporter = new PetReporter({ report }, () => ({ ...now }));
    reporter.tell();
    reporter.tell();
    expect(report).toHaveBeenCalledTimes(1);
    now.isTalking = true;
    reporter.tell();
    expect(report).toHaveBeenLastCalledWith({ ...now });
  });
});

describe("the pet's settings", () => {
  beforeEach(() => void installFakeDom());
  const OFF: PetSettings = { switches: { isOpen: false, walks: false, naps: false, letsClicksThrough: false, fades: false }, size: "normal", limits: [], unavailable: [], problem: "" };

  async function panel(settings: PetSettings = OFF) {
    const part = () => new FakeElement();
    const parts = { toggle: part(), panel: part(), choices: part(), switches: { isOpen: part(), walks: part(), naps: part(), letsClicksThrough: part(), fades: part() }, size: part(), limits: part(), problem: part(), away: part(), awayChoices: part(), comeBack: part() };
    Object.assign(parts.toggle, { hidden: true });
    Object.assign(parts.panel, { hidden: true });
    Object.assign(parts.away, { hidden: true });
    let push: (settings: PetSettings) => void = () => undefined;
    const change = vi.fn(async () => settings);
    const made = await setupPetSettings({ read: async () => settings, change, onSettings: (listener) => void (push = listener) }, parts as unknown as PetSettingsParts);
    return { parts, change, made, push: (next: PetSettings) => push(next) };
  }

  it("offers a button and a switch of its own for each habit", async () => {
    const { parts, change } = await panel();
    expect(parts.toggle.hidden).toBe(false);
    parts.toggle.click();
    expect([parts.panel.hidden, parts.toggle.getAttribute("aria-expanded")]).toEqual([false, "true"]);
    for (const [name, input] of Object.entries(parts.switches)) {
      expect(input.checked).toBe(false);
      input.checked = true;
      input.dispatch("change");
      expect(change).toHaveBeenLastCalledWith(name, true);
    }
    parts.size.value = "large";
    parts.size.dispatch("change");
    expect(change).toHaveBeenLastCalledWith("size", "large");
  });

  it("follows changes made in the tray and shows what went wrong", async () => {
    const { parts, push } = await panel();
    expect(parts.problem.hidden).toBe(true);
    push({ ...OFF, switches: { ...OFF.switches, isOpen: true, naps: true }, problem: "The pet could not open." });
    expect([parts.switches.isOpen.checked, parts.switches.naps.checked, parts.switches.walks.checked]).toEqual([true, true, false]);
    expect([parts.problem.hidden, parts.problem.textContent]).toEqual([false, "The pet could not open."]);
  });

  it("switches off what the desktop does not allow and says why", async () => {
    const { parts } = await panel({ ...OFF, unavailable: ["walks", "fades"], limits: ["On Wayland the pet cannot walk."] });
    expect([parts.switches.walks.disabled, parts.switches.fades.disabled, parts.switches.naps.disabled]).toEqual([true, true, false]);
    expect(parts.limits.textContent).toBe("On Wayland the pet cannot walk.");
  });

  it("keeps the choices at hand while the chat is with the pet, with a way back", async () => {
    const { parts, change, made } = await panel();
    made.showAway(true);
    expect(parts.away.hidden).toBe(false);
    expect(parts.awayChoices.children).toEqual([parts.choices]);
    parts.comeBack.click();
    expect(change).toHaveBeenLastCalledWith("isOpen", false);
    made.showAway(false);
    expect(parts.away.hidden).toBe(true);
    expect(parts.panel.children).toEqual([parts.choices]);
  });
});
