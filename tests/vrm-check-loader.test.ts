import { describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { modelFileProblem } from "../src/addons/modelguard";
import { installProgressEvent } from "./helpers/addon-rig";
import { buildTestFigureVrm, changedModel, checkModel, madeFiles, type Finding, type Json } from "./helpers/made-models";

installProgressEvent();
vi.stubGlobal("self", globalThis);
vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => {} }));
vi.spyOn(console, "warn").mockImplementation(() => {});

const figureBytes = buildTestFigureVrm();

async function opensIn(avatar: Avatar, bytes: Uint8Array): Promise<boolean> {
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

function asOldVrm(json: Json): void {
  addOldPart(json);
  turnRound(json);
  delete json.extensions.VRMC_vrm;
  json.extensionsUsed = ["VRM"];
}

function oldBones(json: Json): unknown[] {
  asOldVrm(json);
  return json.extensions.VRM.humanoid.humanBones;
}

function turnRound(json: Json): void {
  json.nodes.push({ name: "Turned", rotation: [0, 1, 0, 0], children: json.scenes[0].nodes });
  json.scenes[0].nodes = [json.nodes.length - 1];
}

async function judged(change: (json: Json) => void): Promise<{ opens: boolean; findings: Finding[]; problems: string }> {
  const bytes = changedModel(figureBytes, change);
  const { findings } = checkModel("mine.vrm", bytes, { figureBytes });
  return { opens: await opensIn(new Avatar({ reducedMotion: false }), bytes), findings, problems: findings.filter((finding) => finding.level === "problem").map((finding) => finding.text).join("\n") };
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
    ["a part whose name is no text", (json) => (json.nodes[0].name = 5), /name of part number 1 is not text/],
    ["a mesh whose name is no text", (json) => (json.meshes[0].name = { first: "Body" }), /name of mesh number 1 is not text/],
    ["a scene whose name is no text", (json) => json.scenes.push({ name: [], nodes: [] }), /name of scene number 2 is not text/],
    ["a file without a glTF version", (json) => delete json.asset.version, /does not say which glTF version it is made for/],
    ["a file without the part that holds the glTF version", (json) => delete json.asset, /does not say which glTF version it is made for/],
    ["an old glTF version", (json) => (json.asset.version = "1.0"), /glTF version "1\.0", and the app reads only 2\.0 and newer/],
    ["a way of drawing the app does not know", (json) => (json.meshes[0].primitives[0].mode = 9), /drawn in a way the app does not know \(mode 9\)/],
    ["first person settings that are no list", (json) => (vrmOf(json).firstPerson = { meshAnnotations: 5 }), /first person view \(meshAnnotations\) are not a full list/],
    ["first person settings with an empty place", (json) => (vrmOf(json).firstPerson = { meshAnnotations: [null] }), /first person view \(meshAnnotations\) are not a full list/],
    [
      "old first person settings that are no list",
      (json) => {
        asOldVrm(json);
        json.extensions.VRM.firstPerson = { meshAnnotations: 5 };
      },
      /first person view \(meshAnnotations\) are not a full list/,
    ],
    ["an old bone that points to nothing", (json) => oldBones(json).push({ bone: "leftToes", node: 9999 }), /bone leftToes points to nothing/],
    ["a second entry of an old bone that points to nothing", (json) => oldBones(json).push({ bone: "hips", node: 9999 }), /bone hips points to nothing/],
    ["an empty place in the list of old bones", (json) => oldBones(json).unshift(null), /bone number 1 points to nothing/],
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
    ["an empty name", (json) => (json.nodes[0].name = null)],
    ["a mesh nobody uses with a name that is no text", (json) => json.meshes.push({ ...json.meshes[0], name: 5 })],
    ["the glTF version as a list", (json) => (json.asset.version = [2])],
    ["lines instead of surfaces beside the body", (json) => json.meshes[0].primitives.push({ ...json.meshes[0].primitives[0], mode: 1 })],
    ["no first person settings", (json) => (vrmOf(json).firstPerson = { meshAnnotations: null })],
    [
      "broken old first person settings beside a new part",
      (json) => {
        addOldPart(json);
        json.extensions.VRM.firstPerson = { meshAnnotations: 5 };
      },
    ],
    ["old bones that are left out", (json) => oldBones(json).push({ bone: "leftToes", node: -1 }, { bone: "rightToes" }, { node: 9999 })],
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

describe("the check and the app's own loader agree on movements", () => {
  const wave = madeFiles().find(({ name }) => name.endsWith("wave.vrma"))!.bytes;

  async function judgedMovement(change: (json: Json) => void): Promise<{ opens: boolean; problems: string[] }> {
    const bytes = changedModel(wave, change);
    const avatar = new Avatar({ reducedMotion: false });
    expect(await opensIn(avatar, figureBytes)).toBe(true);
    const opens = await avatar.loadUserClip("mine", new Blob([bytes.slice()])).then(() => true, () => false);
    return { opens, problems: checkModel("mine.vrma", bytes).findings.map(({ text }) => text) };
  }
  const movementOf = (json: Json): Json => json.extensions.VRMC_vrm_animation;

  it.each<[string, (json: Json) => void]>([
    ["as it is made", () => {}],
    ["of the draft version", (json) => (movementOf(json).specVersion = "1.0-draft")],
    ["without a version", (json) => delete movementOf(json).specVersion],
  ])("by opening one %s", async (_name, change) => {
    expect(await judgedMovement(change)).toEqual({ opens: true, problems: [] });
  });

  it.each<[string, (json: Json) => void, RegExp]>([
    ["of a version the app does not know", (json) => (movementOf(json).specVersion = "2.0"), /version \(specVersion\) as "2\.0", and the app reads only 1\.0/],
    ["that is not listed as used", (json) => (json.extensionsUsed = []), /list of used extras \(extensionsUsed\) leaves out its VRM movement/],
    ["for an old glTF version", (json) => (json.asset.version = "1.0"), /reads only 2\.0 and newer/],
  ])("by refusing one %s", async (_name, change, words) => {
    expect(await judgedMovement(change)).toEqual({ opens: false, problems: [expect.stringMatching(words)] });
  });
});
