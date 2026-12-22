import { describe, expect, it } from "vitest";
import { ANGLE_LIMITS, MOVE_LIMITS, parseMove } from "../src/moves/format";

const NOD = { seconds: 0.5, head: { nod: 10 } };

function one(step: unknown): unknown {
  return { steps: [step] };
}

describe("a move from outside", () => {
  it.each([
    ["nothing", undefined],
    ["text", "nod"],
    ["a list", [NOD]],
    ["no steps", { steps: [] }],
    ["steps that are not a list", { steps: { 0: NOD } }],
    ["too many steps", { steps: Array.from({ length: MOVE_LIMITS.maxSteps + 1 }, () => NOD) }],
    ["too long", { steps: [{ ...NOD, seconds: 6 }, { seconds: 4.5 }] }],
    ["an unknown field", { steps: [NOD], run: "alert(1)" }],
    ["an unknown joint", one({ ...NOD, tail: { wag: 1 } })],
    ["an unknown axis", one({ seconds: 1, head: { nod: 1, spin: 9 } })],
    ["a joint with no angles", one({ seconds: 1, head: {} })],
    ["text for an angle", one({ seconds: 1, head: { nod: "30" } })],
    ["an angle that is not a number", one({ seconds: 1, head: { nod: Number.NaN } })],
    ["an infinite angle", one({ seconds: 1, torso: { lean: Number.POSITIVE_INFINITY } })],
    ["no time", one({ head: { nod: 1 } })],
    ["text for a time", one({ seconds: "1", head: { nod: 1 } })],
    ["text for an amount", one({ seconds: 1, knees: "1" })],
    ["a null part", one({ seconds: 1, shoulders: null })],
    ["an unknown hand target", one({ seconds: 1, rightHand: "throat" })],
    ["a target that is an object key", one({ seconds: 1, rightHand: "toString" })],
    ["one side named twice", one({ seconds: 1, rightHand: "chin", rightArm: { raise: 10 } })],
    ["only waiting", one({ seconds: 1 })],
    ["a prototype field", JSON.parse('{"steps":[{"seconds":1,"knees":1,"__proto__":{"x":1}}]}')],
    ["a class instance", one(new (class { seconds = 1; knees = 1 })())],
  ])("is refused whole for %s", (_what, raw) => {
    expect(parseMove(raw)).toBeNull();
  });

  it.each([
    "<b>bow</b>",
    "https://example.test/bow",
    "www.example.test",
    "bow; alert(1)",
    "a\nb",
    "",
    " bow",
    "x".repeat(MOVE_LIMITS.maxNameCharacters + 1),
  ])("is refused for the name %j", (name) => {
    expect(parseMove({ name, steps: [NOD] })).toBeNull();
  });

  it("keeps a plain name in any language", () => {
    for (const name of ["Grand-père's bow 2", "Grand-pe\u0300re’s bow", "नमस्ते"]) expect(parseMove({ name, steps: [NOD] })?.name, name).toBe(name);
  });

  it("is refused when it is larger than the size limit", () => {
    const steps = Array.from({ length: MOVE_LIMITS.maxSteps }, () => ({ seconds: 0.1, knees: Number.MIN_VALUE, sway: -Number.MIN_VALUE, torso: { lean: 1.2345678901234567, turn: 1.2345678901234567, side: 1.2345678901234567 }, head: { turn: 1.2345678901234567, nod: 1.2345678901234567, tilt: 1.2345678901234567 }, leftArm: { raise: 1.2345678901234567, forward: 1.2345678901234567, elbow: 1.2345678901234567 }, rightArm: { raise: 1.2345678901234567, forward: 1.2345678901234567, elbow: 1.2345678901234567 } }));
    expect(JSON.stringify({ steps }).length).toBeGreaterThan(MOVE_LIMITS.maxCharacters);
    expect(parseMove({ steps })).toBeNull();
    expect(parseMove({ steps: steps.slice(0, 3) })).not.toBeNull();
  });

  it("holds angles and amounts to what a body can do", () => {
    const move = parseMove({
      steps: [{ seconds: 0.001, head: { turn: 720, nod: -720 }, torso: { lean: 1e9 }, leftArm: { raise: -90, forward: 400, elbow: 400 }, knees: 9, sway: -9, shoulders: -1 }],
    });
    expect(move?.steps[0]).toEqual({
      seconds: MOVE_LIMITS.minStepSeconds,
      head: { turn: ANGLE_LIMITS.head.turn[1], nod: ANGLE_LIMITS.head.nod[0], tilt: 0 },
      torso: { lean: ANGLE_LIMITS.torso.lean[1], turn: 0, side: 0 },
      leftArm: { raise: ANGLE_LIMITS.arm.raise[0], forward: ANGLE_LIMITS.arm.forward[1], elbow: ANGLE_LIMITS.arm.elbow[1] },
      knees: 1,
      sway: -1,
      shoulders: 0,
    });
  });
});
