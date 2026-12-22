import { describe, expect, it } from "vitest";
import { touchRig } from "./helpers/touch-rig";

describe("tapping the character", () => {
  it("reacts where it was tapped and announces it", () => {
    const { avatar, tap, head, body, announcer, announcements } = touchRig();
    tap(head);
    expect(avatar.react).toHaveBeenLastCalledWith("head", null);
    expect(announcer.textContent).toBe("The character smiles at the head pat.");
    tap(body);
    expect(avatar.react).toHaveBeenLastCalledWith("body", null);
    expect(announcements.slice(-2)).toEqual(["", "The character gives a surprised little hop."]);
  });

  it("does nothing for the background, a drag, a cancelled press or with no stage", () => {
    const { avatar, state, fire, tap, head, nothing } = touchRig();
    tap(nothing);
    fire("pointerdown", head);
    fire("pointermove", { x: head.x + 100, y: head.y });
    fire("pointerup", head);
    fire("pointerdown", head);
    fire("pointercancel", head);
    fire("pointerup", head);
    state.stage = false;
    tap(head);
    expect(avatar.react).not.toHaveBeenCalled();
  });

  it("does nothing while touching is not allowed", () => {
    const { avatar, state, tap, press, head, announcements } = touchRig();
    state.allowed = false;
    tap(head);
    press(0);
    expect(avatar.react).not.toHaveBeenCalled();
    expect(announcements).toEqual([]);
  });
});

describe("the touch buttons", () => {
  it("touch the right arm and the other areas without a side", () => {
    const { avatar, press } = touchRig();
    press(0);
    press(1);
    press(2);
    expect(avatar.react.mock.calls).toEqual([["head", null], ["arm", "right"], ["body", null]]);
  });

  it("say so instead of staying silent when the character is busy or missing", () => {
    const { avatar, press, announcer } = touchRig();
    avatar.react.mockReturnValue(null);
    press(0);
    expect(announcer.textContent).toBe("The character is busy. Try again in a moment.");
    avatar.hasModel = false;
    press(0);
    expect(announcer.textContent).toBe("There is no character to touch yet.");
  });

  it.each([
    ["all", 1, "The character lifts an arm in surprise."],
    ["body", 1, "The character lifts an arm."],
    ["face", 1, "The character looks surprised at the tap on the arm."],
    ["body", 0, "The character tilts its head at the pat."],
    ["face", 0, "The character smiles at the head pat."],
    ["body", 2, "The character gives a little hop."],
    ["face", 2, "The character looks surprised at the poke."],
  ])("announces only what %s shows for button %s", (shown, button, message) => {
    const { avatar, press, announcer } = touchRig();
    avatar.react.mockReturnValue(shown);
    press(button);
    expect(announcer.textContent).toBe(message);
  });
});
