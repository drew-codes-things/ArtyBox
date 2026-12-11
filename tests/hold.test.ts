import { describe, expect, it } from "vitest";
import { HoldTracker, abandonHold } from "../src/hold";
import { PushToTalk } from "../src/recognition";

describe("HoldTracker", () => {
  it("starts on the first press and ends on its release", () => {
    const hold = new HoldTracker();
    expect(hold.press(1)).toBe("start");
    expect(hold.holding).toBe(true);
    expect(hold.release(1)).toBe("end");
    expect(hold.holding).toBe(false);
  });

  it("ignores a second finger or a key pressed while one is already holding", () => {
    const hold = new HoldTracker();
    hold.press(1);
    expect(hold.press(2)).toBe("none");
    expect(hold.press("key")).toBe("none");
    expect(hold.release(2)).toBe("none");
    expect(hold.holding).toBe(true);
    expect(hold.release(1)).toBe("end");
  });

  it("ends only once however many release events arrive", () => {
    const hold = new HoldTracker();
    hold.press(1);
    expect(hold.release(1)).toBe("end");
    expect(hold.release(1)).toBe("none");
  });

  it("a release with nothing held does nothing", () => {
    expect(new HoldTracker().release("key")).toBe("none");
  });

  it("cancel ends a hold from any source, for lost capture or page hide, and is safe when idle", () => {
    const hold = new HoldTracker();
    expect(hold.cancel()).toBe("none");
    hold.press(7);
    expect(hold.cancel()).toBe("end");
    expect(hold.press(8)).toBe("start");
  });

  it("works for the keyboard as a source", () => {
    const hold = new HoldTracker();
    expect(hold.press("key")).toBe("start");
    expect(hold.release("key")).toBe("end");
  });
});

describe("abandonHold", () => {
  function listening() {
    const heard: string[] = [];
    const ended: string[] = [];
    let onend: (() => void) | null = null;
    class FakeRecognition {
      lang = "";
      interimResults = false;
      continuous = false;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      get onend(): (() => void) | null {
        return onend;
      }
      set onend(handler: (() => void) | null) {
        onend = handler;
      }
      start(): void {}
      stop(): void {
        onend?.();
      }
      abort(): void {}
    }
    const talk = new PushToTalk(FakeRecognition as never, { onTranscript: (text) => heard.push(text), onEnd: (text) => ended.push(text), onError: () => undefined }, "en-GB");
    return { talk, ended, hear: (text: string) => (talk as unknown as { heard: string }).heard = text };
  }

  it("aborts a hold that the browser cancelled, so what was heard is not sent", () => {
    const hold = new HoldTracker();
    const { talk, ended, hear } = listening();
    hold.press(1);
    talk.start();
    hear("delete everything");
    expect(abandonHold(hold, talk)).toBe(true);
    expect(hold.holding).toBe(false);
    expect(ended).toEqual([]);
  });

  it("does nothing when nothing is held", () => {
    const { talk, ended } = listening();
    expect(abandonHold(new HoldTracker(), talk)).toBe(false);
    expect(ended).toEqual([]);
  });

  it("still sends what was heard when the finger is lifted normally", () => {
    const hold = new HoldTracker();
    const { talk, ended, hear } = listening();
    hold.press(1);
    talk.start();
    hear("hello");
    if (hold.release(1) === "end") talk.stop();
    expect(ended).toEqual(["hello"]);
  });
});
