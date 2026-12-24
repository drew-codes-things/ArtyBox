import { describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { modelFileProblem } from "../src/addons/modelguard";
import { installProgressEvent } from "./helpers/addon-rig";
import { buildTestFigureVrm, changedModel, checkModel, type Finding, type Json } from "./helpers/made-models";

installProgressEvent();
vi.stubGlobal("self", globalThis);
vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => {} }));
vi.spyOn(console, "warn").mockImplementation(() => {});

const figureBytes = buildTestFigureVrm();

async function appOpens(bytes: Uint8Array): Promise<boolean> {
  const avatar = new Avatar({ reducedMotion: false });
  const internals = avatar as unknown as { loadCheckedBlob(blob: Blob): Promise<unknown>; loader: { parseAsync(data: ArrayBuffer, path: string): Promise<unknown> } };
  internals.loadCheckedBlob = async (blob) => {
    const data = await blob.arrayBuffer();
    const refusal = modelFileProblem(new Uint8Array(data));
    if (refusal) throw new Error(refusal);
    return internals.loader.parseAsync(data, "");
  };
  return avatar.loadFromFile(new File([bytes.slice()], "figure.vrm")).catch(() => false);
}

function vrmOf(json: Json): Json {
  return json.extensions.VRMC_vrm;
}

function addOldPart(json: Json): void {
  json.extensionsUsed.push("VRM");
  json.extensions.VRM = {
    meta: { title: "Old", author: "ArtyBox", licenseName: "CC0", allowedUserName: "Everyone" },
    humanoid: { humanBones: Object.entries(vrmOf(json).humanoid.humanBones as Json).map(([bone, entry]) => ({ bone, node: entry.node })) },
  };
}

function turnRound(json: Json): void {
  json.nodes.push({ name: "Turned", rotation: [0, 1, 0, 0], children: json.scenes[0].nodes });
  json.scenes[0].nodes = [json.nodes.length - 1];
}

async function judged(change: (json: Json) => void): Promise<{ opens: boolean; findings: Finding[]; problems: string }> {
  const bytes = changedModel(figureBytes, change);
  const { findings } = checkModel("mine.vrm", bytes, { figureBytes });
  return { opens: await appOpens(bytes), findings, problems: findings.filter((finding) => finding.level === "problem").map((finding) => finding.text).join("\n") };
}

describe("the check and the app's own loader agree", () => {
  it("on the test figure and on the beta of VRM 1.0", async () => {
    for (const change of [() => {}, (json: Json) => (vrmOf(json).specVersion = "1.0-beta")]) expect(await judged(change)).toEqual({ opens: true, findings: [], problems: "" });
  });

  const refused: [string, (json: Json) => void, RegExp][] = [
    ["a VRM version the app does not know", (json) => (vrmOf(json).specVersion = "2.0"), /version \(specVersion\) as "2\.0", and the app reads only 1\.0/],
    ["a missing VRM version", (json) => delete vrmOf(json).specVersion, /does not give its version/],
    ["a VRM part that is not listed as used", (json) => (json.extensionsUsed = []), /list of used extras \(extensionsUsed\) leaves out/],
    ["a file without a list of used extras", (json) => delete json.extensionsUsed, /list of used extras \(extensionsUsed\) leaves out/],
    ["a licence address without its last slash", (json) => (vrmOf(json).meta.licenseUrl = "https://vrm.dev/licenses/1.0"), /does not point to the VRM licence.*letter for letter/],
    ["an empty material a part uses", (json) => (json.materials[0] = null), /Material number 1 is empty, but a part uses it/],
    ["an empty surface", (json) => (json.meshes[0].primitives = [null]), /has an empty place in its list of surfaces/],
    ["a mesh without surfaces", (json) => delete json.meshes[0].primitives, /has no list of surfaces/],
    ["a bone that points to nothing", (json) => (vrmOf(json).humanoid.humanBones.leftToes = { node: { toString: 1 } }), /bone leftToes points to nothing/],
  ];
  for (const [name, change, words] of refused) {
    it(`on ${name}`, async () => {
      const { opens, problems } = await judged(change);
      expect(opens).toBe(false);
      expect(problems).toMatch(words);
      expect(problems.split("\n")).toHaveLength(1);
    });
  }

  const opened: [string, (json: Json) => void][] = [
    ["a place with a number too many", (json) => (json.nodes[0].translation = [0, 0, 0, 0])],
    ["a turn with a zero written as text", (json) => (json.nodes[0].rotation = ["0", 0, 0, 1])],
    ["a matrix with a number written as text", (json) => (json.nodes[0].matrix = ["1", 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])],
  ];
  for (const [name, change] of opened) {
    it(`by opening ${name}`, async () => {
      const { opens, problems } = await judged(change);
      expect({ opens, problems }).toEqual({ opens: true, problems: "" });
    });
  }

  it("names a turn the app would read as another number", async () => {
    const { problems } = await judged((json) => (json.nodes[0].rotation = ["1", 0, 0, 0]));
    expect(problems).toMatch(/size of the part "hips" is not given as numbers/);
  });

  it("on an empty material nobody uses", async () => {
    const { opens, problems } = await judged((json) => json.materials.push(null));
    expect({ opens, problems }).toEqual({ opens: true, problems: "" });
  });

  it("names both faults of the VRM part at once", async () => {
    const { problems } = await judged((json) => {
      delete vrmOf(json).specVersion;
      json.extensionsUsed = [];
    });
    expect(problems.split("\n")).toHaveLength(2);
  });

  it("on a file with both VRM versions, by reading the new part", async () => {
    const spoiltOldPart = await judged((json) => {
      addOldPart(json);
      json.extensions.VRM.humanoid.humanBones = [{ bone: "hips", node: 0 }];
      json.extensions.VRM.meta = {};
    });
    expect(spoiltOldPart).toEqual({ opens: true, findings: [], problems: "" });
    const spoiltNewPart = await judged((json) => {
      addOldPart(json);
      delete vrmOf(json).humanoid.humanBones.leftHand;
    });
    expect(spoiltNewPart.opens).toBe(false);
    expect(spoiltNewPart.problems).toMatch(/no left hand bone/);
  });

  it("on a file whose new part cannot be read, by reading the old part", async () => {
    const { opens, findings } = await judged((json) => {
      addOldPart(json);
      turnRound(json);
      vrmOf(json).specVersion = "2.0";
    });
    expect(opens).toBe(true);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ level: "note", area: "structure" });
    expect(findings[0]!.text).toMatch(/"2\.0".*uses the older VRM part of the file instead/);
  });
});
