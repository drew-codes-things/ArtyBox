import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDON_LIMITS } from "../src/addons/format";
import { LARGE_MODEL_LIMITS, STANDARD_MODEL_LIMITS, modelFileProblem, type ModelLimits } from "../src/addons/modelguard";
import { ALLOWED_EXTENSIONS } from "../src/addons/modelschema";
import { DESKTOP_VRM_BYTES, MAX_VRM_BYTES } from "../src/vrmfile";
import { DEFAULT_CHARACTER, WorkFolder, asOldVrm, figureWith, python, runPython, runTool, vrm1 } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import type { Json } from "./helpers/made-models";

giveRoomOnABusyMachine();
const folder = new WorkFolder();
afterAll(() => folder.remove());

const bind = { morphTargetBinds: [{ node: 0, index: 0, weight: 1 }] };

describe.skipIf(!python)("the Blender check", () => {
  let report = "";

  beforeAll(() => {
    const run = runTool("check.py", DEFAULT_CHARACTER);
    expect(run).toMatchObject({ errors: "", status: 0 });
    report = run.text;
  });

  function reportOn(change: (json: Json) => void): { text: string; status: number | null } {
    const run = runTool("check.py", folder.put("changed.vrm", figureWith(change)));
    expect(run.errors).toBe("");
    return run;
  }

  it("says what the default character holds", () => {
    for (const line of ["default.vrm: VRM 1.0", "Size: 10.3 MB", "Faces: 36,470", "Textures: 19, 5.9 MB", "Body_00: 2048 x 2048 pixels, 638 KB", "Materials: 13", "Bones missing: none", "Face shapes missing: none", "Lip shapes missing: none", "Blink: yes", "Spring bones: 22 chains, 79 joints, 13 colliders"]) {
      expect(report).toContain(`${line}\n`);
    }
  });

  it("says which licence the file gives and what ArtyBox will do", () => {
    expect(report).toContain("authors: pixiv Inc.\n");
    expect(report).toContain("modification: allowModificationRedistribution\n");
    expect(report).toContain("In short: it allows changed copies.\n");
    expect(report).toContain("Nothing was found that keeps ArtyBox from opening this file.");
  });

  it("says how many shapes and materials are not used", () => {
    expect(report).toContain("Shapes no expression uses: 43\n");
    expect(reportOn((json) => json.materials.push({ name: "Spare" })).text).toMatch(/Materials: \d+, 1 not used by any part\n/);
  });

  it("names a missing bone, and ArtyBox does not open such a file", () => {
    const { text, status } = reportOn((json) => delete vrm1(json).humanoid.humanBones.leftHand);
    expect(text).toContain("Bones missing: left hand\n");
    expect(text).toContain("ArtyBox will not open this file:\n");
    expect(status).toBe(1);
  });

  it("names missing face and lip shapes and what happens without them", () => {
    const { text } = reportOn((json) => (vrm1(json).expressions = { preset: { happy: bind, aa: bind, ih: { morphTargetBinds: [] }, blink: bind } }));
    expect(text).toContain("Face shapes missing: angry, sad, relaxed, surprised\n");
    expect(text).toContain("Lip shapes missing: ih, ou, ee, oh\n");
    expect(text).toContain("For a missing lip shape ArtyBox uses the nearest one.");
    expect(text).not.toContain("does not blink");
    expect(reportOn(() => {}).text).toContain("The mouth does not move while the character speaks.");
  });

  it("reads the older VRM with its own names", () => {
    const { text, status } = reportOn((json) => {
      asOldVrm(json, { title: "Old one", author: "Robin", licenseName: "CC_BY_ND" });
      const old = json.extensions.VRM;
      old.blendShapeMaster = { blendShapeGroups: [["Joy", "joy"], ["O", "o"], ["Surprised", "unknown"]].map(([name, presetName]) => ({ name, presetName, binds: [{ mesh: 0, index: 0, weight: 100 }] })) };
      old.secondaryAnimation = { boneGroups: [{ bones: [json.nodes.findIndex((node: Json) => node.name === "head")] }], colliderGroups: [{ node: 0, colliders: [{}, {}] }] };
    });
    expect(text).toContain("changed.vrm: VRM 0.x\n");
    expect(text).toContain("Bones missing: none\n");
    expect(text).toContain("Face shapes missing: angry, sad, relaxed\n");
    expect(text).toContain("Lip shapes missing: aa, ih, ou, ee\n");
    expect(text).toMatch(/Spring bones: 1 chain, \d+ joints, 2 colliders\n/);
    expect(text).toContain("licenseName: CC_BY_ND\n");
    expect(text).toContain("it forbids changed copies");
    expect(status).toBe(0);
  });

  it("refuses an extra feature that ArtyBox refuses too", () => {
    const change = (json: Json): void => void json.extensionsUsed.push("EXT_made_up");
    expect(modelFileProblem(figureWith(change))).toMatch(/EXT_made_up/);
    expect(reportOn(change)).toMatchObject({ status: 1, text: expect.stringContaining("It uses the extra feature EXT_made_up, which ArtyBox does not read.") });
  });

  it("says when only the desktop app takes the file", () => {
    const change = (json: Json): void => {
      for (let index = 0; index < 257; index += 1) json.materials.push({ name: `Spare ${index}` });
    };
    expect(modelFileProblem(figureWith(change))).toMatch(/materials list/);
    expect(modelFileProblem(figureWith(change), LARGE_MODEL_LIMITS)).toBeNull();
    expect(reportOn(change)).toMatchObject({ status: 0, text: expect.stringContaining("Only the desktop app opens this file.") });
  });

  it("uses the same limits as ArtyBox", () => {
    const run = runPython("import json, glbfile, outfit, vrmreport\nprint(json.dumps([vrmreport.LIMITS, sorted(glbfile.KNOWN_EXTENSIONS), vrmreport.LARGEST_TEXTURE_SIDE, outfit.LARGEST_ITEM_BYTES]))");
    expect(run.errors).toBe("");
    const [limits, extensions, side, itemBytes] = JSON.parse(run.text) as [Record<string, number[]>, string[], number, number];
    const both = (pick: (limits: Readonly<ModelLimits>) => number): number[] => [pick(STANDARD_MODEL_LIMITS), pick(LARGE_MODEL_LIMITS)];
    expect(limits).toEqual({
      "file bytes": [MAX_VRM_BYTES, DESKTOP_VRM_BYTES],
      "description bytes": both((limit) => limit.maxJsonBytes),
      "texture pixels": both((limit) => limit.maxTexturePixels),
      materials: both((limit) => limit.arrayCaps.materials!),
      nodes: both((limit) => limit.maxNodes),
      "nodes with a mesh": both((limit) => limit.maxMeshNodes),
      "face shapes in one mesh": both((limit) => limit.arrayCaps.targets!),
      expressions: both((limit) => limit.maxExpressions),
      "spring bone joints": both((limit) => limit.maxSpringJoints),
      "spring bone colliders": both((limit) => limit.maxSpringColliders),
    });
    expect(extensions).toEqual([...ALLOWED_EXTENSIONS].sort());
    expect(side).toBe(STANDARD_MODEL_LIMITS.maxTextureSide);
    expect(itemBytes).toBe(ADDON_LIMITS.maxItemBytes);
  });

  it("changes nothing", () => {
    const before = readFileSync(DEFAULT_CHARACTER);
    runTool("check.py", DEFAULT_CHARACTER);
    expect(readFileSync(DEFAULT_CHARACTER).equals(before)).toBe(true);
  });

  it("explains itself when it is called wrongly", () => {
    expect(runTool("check.py")).toMatchObject({ errors: "", status: 2, text: expect.stringContaining("usage: blender --background --python check.py -- ") });
    expect(runTool("check.py", "--help")).toMatchObject({ errors: "", status: 0 });
  });
});
