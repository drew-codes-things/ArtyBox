import { describe, expect, it } from "vitest";
import { EMOTIONS } from "../src/cues/protocol";
import { FACE_BLEND_S, ModelFaces, NEUTRAL_FACE, SPEAKING_FACE_SHARE, easeFace, type FaceSource } from "../src/expression";

const VRM1_NAMES = ["happy", "angry", "sad", "relaxed", "surprised"];
const VRM0_NAMES = ["happy", "angry", "sad", "relaxed"];

function model(names: string[], bareNames: string[] = []): FaceSource {
  const entry = (name: string, binds: unknown[]) => [name, { binds, overrideMouth: "block" }] as const;
  return { expressionMap: Object.fromEntries([...names.map((name) => entry(name, [{}])), ...bareNames.map((name) => entry(name, []))]) };
}

function face(names: string[], emotion: (typeof EMOTIONS)[number], strength = 1) {
  return new ModelFaces(model(names)).faceFor({ emotion, strength }, false);
}

describe("face expressions", () => {
  it("maps each emotion to one gentle expression", () => {
    expect(face(VRM1_NAMES, "neutral")).toEqual(NEUTRAL_FACE);
    expect(Object.keys(face(VRM1_NAMES, "happy"))).toEqual(["happy"]);
    expect(face(VRM1_NAMES, "sad").sad).toBeLessThan(1);
    expect(face(VRM1_NAMES, "sad", 0.5).sad).toBeCloseTo(face(VRM1_NAMES, "sad").sad / 2);
  });

  it.each([
    ["VRM 1", VRM1_NAMES],
    ["VRM 0", VRM0_NAMES],
  ])("shows every feeling on a %s character with the standard faces", (_kind, names) => {
    for (const emotion of EMOTIONS.filter((name) => name !== "neutral")) {
      const weights = Object.entries(face(names, emotion));
      expect(weights, emotion).toHaveLength(1);
      expect(names).toContain(weights[0][0]);
      expect(weights[0][1]).toBeGreaterThan(0);
    }
  });

  it("falls back to the nearest face the character has, never to one of the other mood", () => {
    expect(Object.keys(face(VRM0_NAMES, "surprised"))).toEqual(["happy"]);
    expect(Object.keys(face(["relaxed"], "laughing"))).toEqual(["relaxed"]);
    expect(Object.keys(face(["happy", "sad"], "annoyed"))).toEqual(["sad"]);
    expect(face(["happy", "relaxed"], "sad")).toEqual(NEUTRAL_FACE);
    expect(face([], "happy")).toEqual(NEUTRAL_FACE);
    expect(new ModelFaces(null).faceFor({ emotion: "happy", strength: 1 }, false)).toEqual(NEUTRAL_FACE);
  });

  it("prefers a face of the same name in any case, and skips one that moves nothing", () => {
    expect(Object.keys(face([...VRM0_NAMES, "Surprised"], "surprised"))).toEqual(["Surprised"]);
    expect(Object.keys(face([...VRM1_NAMES, "Worried"], "worried"))).toEqual(["Worried"]);
    const faces = new ModelFaces(model(["relaxed"], ["happy"]));
    expect(Object.keys(faces.faceFor({ emotion: "happy", strength: 1 }, false))).toEqual(["relaxed"]);
  });

  it("stays small while speaking and never blocks the mouth shapes", () => {
    const source = model([...VRM1_NAMES, "blink"]);
    const faces = new ModelFaces(source);
    const laughing = { emotion: "laughing", strength: 1 } as const;
    expect(faces.faceFor(laughing, true).happy).toBeCloseTo(faces.faceFor(laughing, false).happy * SPEAKING_FACE_SHARE);
    expect(source.expressionMap.happy.overrideMouth).toBe("none");
    expect(source.expressionMap.blink.overrideMouth).toBe("block");
  });

  it("eases towards the new expression instead of jumping", () => {
    const happy = face(VRM1_NAMES, "happy");
    const halfway = easeFace(NEUTRAL_FACE, happy, 0.1);
    expect(halfway.happy).toBeGreaterThan(0);
    expect(halfway.happy).toBeLessThan(happy.happy);
    expect(easeFace(NEUTRAL_FACE, happy, 10).happy).toBe(happy.happy);
    const sad = face(VRM1_NAMES, "sad");
    expect(easeFace(sad, NEUTRAL_FACE, -1)).toEqual(sad);
  });

  it("blends in about the promised time at any frame rate, and lets go of a face that is gone", () => {
    const happy = face(VRM1_NAMES, "happy");
    for (const rate of [15, 60, 144]) {
      let weights = NEUTRAL_FACE;
      for (let frame = 0; frame < Math.round(FACE_BLEND_S * rate); frame += 1) weights = easeFace(weights, happy, 1 / rate);
      expect(weights.happy / happy.happy).toBeGreaterThan(0.9);
      expect(weights.happy / happy.happy).toBeLessThan(1);
    }
    const faded = easeFace(happy, NEUTRAL_FACE, 10);
    expect(faded).toEqual({ happy: 0 });
    expect(easeFace(faded, NEUTRAL_FACE, 0.1)).toEqual({});
  });
});
