import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Avatar } from "../src/avatar";
import { setupStream, type StreamElements } from "../src/mirror/controls";
import { FakeElement, installFakeDom } from "./helpers/fake-dom";
import { fakeRelay } from "./helpers/fake-relay";

const model = new Blob(["model"]);
const vrm = { humanoid: { getNormalizedBoneNode: () => null }, expressionManager: null };
const avatar = { vrm, hasModel: true, modelSource: model, visibilityRules: null, attachedLooks: () => [], isWaving: () => false } as unknown as Avatar;

let dom: ReturnType<typeof installFakeDom>;
let relay: ReturnType<typeof fakeRelay>;

beforeEach(() => {
  vi.useFakeTimers();
  dom = installFakeDom();
  relay = fakeRelay();
  vi.stubGlobal("fetch", relay.fetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function rig(shown: () => Avatar | null = () => avatar, holdsPicture = () => false) {
  const elements = { toggle: new FakeElement("button"), pause: new FakeElement("button"), panel: new FakeElement("section") };
  const notify = vi.fn();
  const controls = setupStream(elements as unknown as StreamElements, { avatar: shown, lights: () => undefined, hidesFacing: () => false, holdsPicture, advanceUnseen: vi.fn(), notify });
  const inPanel = (test: (made: FakeElement) => boolean) => elements.panel.descendants().find(test)!;
  const power = inPanel((made) => made.textContent.startsWith("Switch stream output"));
  const status = inPanel((made) => made.getAttribute("role") === "status");
  const captions = inPanel((made) => made.type === "checkbox");
  const run = async (milliseconds: number): Promise<void> => {
    for (let elapsed = 0; elapsed < milliseconds; elapsed += 50) {
      await vi.advanceTimersByTimeAsync(50);
      controls.tick();
    }
  };
  const switchOn = async (): Promise<void> => {
    power.click();
    await run(300);
  };
  return { controls, elements, notify, power, status, captions, run, switchOn };
}

const uploads = (): number => relay.requests.filter((request) => request.startsWith("PUT")).length;
const lastScene = () => relay.frames.at(-1)!.scene;

describe("the pose on the stream page", () => {
  it("stands still while the picture is held back and then takes the newest one", async () => {
    let held = false;
    let waving = false;
    const posing = { ...avatar, isWaving: () => waving } as unknown as Avatar;
    const { switchOn, run } = rig(() => posing, () => held);
    await switchOn();
    expect(lastScene()).toMatchObject({ visible: true, waving: false });
    held = true;
    waving = true;
    await run(300);
    expect(lastScene()).toMatchObject({ waving: false });
    held = false;
    await run(300);
    expect(lastScene()).toMatchObject({ waving: true });
  });
});

describe("the stream panel", () => {
  it("switches on without crypto.randomUUID, with an id that differs every time", async () => {
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    vi.stubGlobal("crypto", { getRandomValues });
    const { power, status, switchOn } = rig();
    await switchOn();
    expect(status.textContent).toBe("Live. The output view shows the character.");
    power.click();
    await switchOn();
    const ids = [...new Set(relay.publishers)];
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(id).toMatch(/^[a-f0-9]{32}$/);
  });

  it("says why it could not start and can be tried again", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: () => {
        throw new Error("no random numbers here");
      },
    });
    const { status, elements, switchOn } = rig();
    await switchOn();
    expect(status.textContent).toBe("Stream output could not start: no random numbers here. You can try again.");
    expect(elements.pause.hidden).toBe(true);
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes });
    await switchOn();
    expect(status.textContent).toBe("Live. The output view shows the character.");
  });

  it("does not say Live while the character cannot be copied, and keeps trying with longer pauses", async () => {
    relay.missing = ["pending"];
    relay.uploadStatus = 500;
    const { status, run, switchOn } = rig();
    await switchOn();
    const modelId = (): string => (relay.frames.find((frame) => frame.scene.visible)!.scene as unknown as { model: string }).model;
    relay.missing = [modelId()];
    await run(200);
    expect(uploads()).toBe(1);
    expect(status.textContent).toBe("The character could not be copied to the output view: HTTP 500. Trying again.");
    await run(1000);
    expect(uploads()).toBe(2);
    await run(1500);
    expect(uploads()).toBe(2);
    await run(1000);
    expect(uploads()).toBe(3);
    relay.uploadStatus = 200;
    await run(4500);
    expect(uploads()).toBe(4);
    expect(status.textContent).toBe("Live. The output view shows the character.");
  });

  it("says it is copying until the relay has the character", async () => {
    const { status, run, switchOn } = rig();
    await switchOn();
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (init?.method === "PUT" ? new Promise<Response>(() => undefined) : relay.fetch(url, init)));
    relay.missing = [(lastScene() as unknown as { model: string }).model];
    await run(200);
    expect(status.textContent).toBe("Copying the character to the output view.");
  });

  it("hides the picture at once and brings it back", async () => {
    const { elements, status, run, switchOn } = rig();
    await switchOn();
    expect(lastScene().visible).toBe(true);
    elements.pause.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(lastScene().visible).toBe(false);
    expect(elements.pause.textContent).toBe("Show stream");
    await run(1000);
    expect(lastScene().visible).toBe(false);
    expect(status.textContent).toBe("Hidden. The output view shows nothing.");
    elements.pause.click();
    await run(600);
    expect(lastScene().visible).toBe(true);
  });

  it("sends captions only while the captions switch is on", async () => {
    const { controls, captions, run, switchOn } = rig();
    await switchOn();
    controls.replyStarted();
    controls.spoke("Hello there");
    await run(100);
    expect(lastScene().caption).toBe("Hello there");
    captions.checked = false;
    captions.dispatch("change");
    await run(100);
    expect(lastScene().caption).toBe("");
  });

  it("releases the relay when the page ends, even if the last picture is never answered", async () => {
    const { switchOn, elements } = rig();
    await switchOn();
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      const answered = relay.fetch(url, init);
      return url.endsWith("frame") ? new Promise<Response>(() => undefined) : answered;
    });
    dom.window.dispatch("pagehide");
    expect(relay.released()).toBe(1);
    expect(relay.requests.at(-2)).toBe("POST frame");
    expect(elements.pause.hidden).toBe(true);
  });

  it("rides out a short break, says it is reconnecting, and gives up after a long one", async () => {
    const { status, elements, notify, run, switchOn } = rig();
    await switchOn();
    relay.down = true;
    await run(1000);
    expect(status.textContent).toBe("Reconnecting to the local server. The output view is blank until it answers.");
    await run(9000);
    relay.down = false;
    await run(1000);
    expect(status.textContent).toBe("Live. The output view shows the character.");
    expect(notify).not.toHaveBeenCalled();
    relay.down = true;
    await run(17000);
    expect(status.textContent).toBe("Stream output was switched off: the local server stopped answering.");
    expect(elements.pause.hidden).toBe(true);
  });

  it("blanks the view and says so as soon as the character is put away", async () => {
    let shown: Avatar | null = avatar;
    const { controls, status, switchOn } = rig(() => shown);
    await switchOn();
    shown = null;
    controls.characterHidden();
    await vi.advanceTimersByTimeAsync(0);
    expect(lastScene().visible).toBe(false);
    expect(status.textContent).toBe("Nothing to show, so the output view is blank: load a character and turn portrait mode off.");
  });
});
