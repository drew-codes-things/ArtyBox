import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { STANDARD_MODEL_LIMITS, modelFileProblem } from "../src/addons/modelguard";
import { vrmCostProblem } from "../src/addons/vrmcost";
import { packTestGlb, triangleJson } from "./helpers/glb";
import {
  ACCESSORIES,
  buildAccessoryGlb,
  buildTestFigureVrm,
  changedModel,
  checkModel,
  decodePng,
  drawPicture,
  encodePng,
  imageBytes,
  madeFiles,
  readAccessor,
  readGlb,
  reportLines,
  type Drawable,
  type Finding,
  type Json,
} from "./helpers/made-models";

const figureBytes = buildTestFigureVrm();
const hat = buildAccessoryGlb("top-hat");
const ON_HEAD = ACCESSORIES.find((accessory) => accessory.id === "top-hat")!.attach;
const NOT_A_FAULT = 0;

function check(bytes: Uint8Array, options: { part?: string } = {}): Finding[] {
  return checkModel("mine.vrm", bytes, { figureBytes, ...options }).findings;
}

function broken(change: (json: Json, binary: Uint8Array) => void): Finding[] {
  return check(changedModel(figureBytes, change));
}

function textsOf(findings: Finding[], area: string, level = "problem"): string {
  return findings.filter((finding) => finding.area === area && finding.level === level).map((finding) => finding.text).join("\n");
}

function vrmOf(json: Json): Json {
  return json.extensions.VRMC_vrm;
}

function nodeNamed(json: Json, name: string): Json {
  return json.nodes.find((node: Json) => node.name === name);
}

function asOldVrm(json: Json): void {
  const { humanoid } = vrmOf(json);
  json.extensionsUsed = ["VRM"];
  json.extensions = {
    VRM: {
      meta: { title: "Old", author: "ArtyBox", licenseName: "CC0", allowedUserName: "Everyone" },
      humanoid: { humanBones: Object.entries(humanoid.humanBones as Json).map(([bone, entry]) => ({ bone, node: entry.node })) },
    },
  };
}

function turnRound(json: Json): void {
  json.nodes.push({ name: "Turned", rotation: [0, 1, 0, 0], children: json.scenes[0].nodes });
  json.scenes[0].nodes = [json.nodes.length - 1];
}

describe("every file the scripts make", () => {
  const files = madeFiles();

  it("covers characters, items and movements", () => {
    const names = files.map((file) => file.name);
    expect(names).toEqual(expect.arrayContaining(["avatars/placeholder.vrm", "Avatars/test-figure.vrm", ...ACCESSORIES.map(({ id }) => `Items/${id}.glb`), "Animations/wave.vrma", "animations/clap.vrma"]));
  });

  for (const file of files) {
    it(`${file.name} passes every check without even a note`, () => {
      const { findings, pictures } = checkModel(file.name, file.bytes, { ...file, figureBytes });
      expect(findings).toEqual([]);
      const views = file.name.endsWith(".vrma") ? [] : file.name.endsWith("placeholder.vrm") ? ["front", "side"] : ["front", "side", "item-front", "item-side"];
      expect(Object.keys(pictures)).toEqual(views);
      for (const picture of Object.values(pictures)) expect(new Set(picture.pixels).size).toBeGreaterThan(10);
    });

    it(`${file.name} passes the guard and the cost check directly`, () => {
      expect(modelFileProblem(file.bytes)).toBeNull();
      expect(vrmCostProblem(readGlb(file.bytes).json, STANDARD_MODEL_LIMITS)).toBeNull();
    });
  }
});

describe("the bundled character by someone else", () => {
  it("passes too, so the checks are not fitted to our own files", () => {
    expect(check(new Uint8Array(readFileSync(join(import.meta.dirname, "..", "public", "avatars", "default.vrm"))))).toEqual([]);
  });
});

describe("structure", () => {
  it("names a file that is no model, and one cut short", () => {
    expect(textsOf(check(new TextEncoder().encode("just some words in a file, not a model")), "structure")).toMatch(/not a 3D model file/);
    expect(textsOf(check(figureBytes.slice(0, 5000)), "structure")).toMatch(/cut short or damaged/);
  });

  it("names a wrong ending and a plain model without VRM parts", () => {
    expect(checkModel("mine.fbx", hat, { figureBytes }).findings[0]!.text).toMatch(/must end in \.vrm/);
    expect(textsOf(check(hat), "structure")).toMatch(/plain 3D model, not a VRM character/);
  });

  it("names an extra feature the app does not read, with the app's own words", () => {
    const findings = broken((json) => json.extensionsUsed.push("KHR_draco_mesh_compression"));
    expect(textsOf(findings, "structure")).toMatch(/extra feature/);
    expect(findings[0]!.detail).toMatch(/KHR_draco_mesh_compression/);
  });

  it("survives fields of the wrong kind", () => {
    const wrecks: ((json: Json) => void)[] = [
      (json) => (json.nodes = [null, 5]),
      (json) => (json.extensions.VRMC_vrm = { meta: 5, humanoid: { humanBones: [1] } }),
      (json) => (json.extensions = { VRM: { meta: null, humanoid: { humanBones: [null, { bone: {}, node: "x" }] } } }),
      (json) => (json.materials = "none"),
      (json) => (json.meshes[0].primitives[0].attributes = null),
      (json) => (json.nodes[0].children = [0]),
    ];
    for (const wreck of wrecks) expect(broken(wreck).filter((finding) => finding.level === "problem").length).toBeGreaterThan(NOT_A_FAULT);
  });
});

describe("data of the wrong kind", () => {
  const hollow = { toString: 1 };

  function problemsOf(findings: Finding[]): string[] {
    return findings.filter((finding) => finding.level === "problem").map((finding) => finding.text);
  }

  it("quotes a permission that is no text", () => {
    const texts = [hollow, [1], 5, null].map((value) => problemsOf(broken((json) => (vrmOf(json).meta.avatarPermission = value))));
    expect(texts.map((found) => found.length)).toEqual([1, 1, 1, 1]);
    expect(texts.map(([text]) => /avatarPermission as "(.*?)"/.exec(text!)![1])).toEqual(["a group of values", "a list", "5", "null"]);
  });

  it("names a licence address that is no text", () => {
    expect(problemsOf(broken((json) => (vrmOf(json).meta.licenseUrl = hollow)))).toEqual([expect.stringMatching(/does not point to the VRM licence/)]);
  });

  it("notes an empty material nobody uses, and refuses one that is used", () => {
    const unused = broken((json) => json.materials.push(null));
    expect(unused).toEqual([{ level: "note", area: "materials", text: expect.stringMatching(/Material number \d+ is empty\. No part uses it/) }]);
    expect(problemsOf(broken((json) => (json.materials[0] = null)))).toEqual([expect.stringMatching(/Material number 1 is empty, but a part uses it/)]);
  });

  it("names a mesh with an empty surface or without any list, and still checks the rest", () => {
    const spoilt = (primitives: unknown) =>
      problemsOf(broken((json) => {
        json.meshes.find((mesh: Json) => mesh.name === "Jacket").primitives = primitives;
        delete vrmOf(json).meta.name;
      }));
    expect(spoilt([null])).toEqual([expect.stringMatching(/mesh "Jacket" has an empty place/), expect.stringMatching(/character's name/)]);
    expect(spoilt(undefined)).toEqual([expect.stringMatching(/mesh "Jacket" has no list of surfaces/), expect.stringMatching(/character's name/)]);
  });

  it("names a place that is not made of numbers", () => {
    for (const translation of [5, null, [0, 1], [0, "1", 0]]) {
      expect(problemsOf(broken((json) => (nodeNamed(json, "Jacket").translation = translation)))).toEqual([expect.stringMatching(/size of the part "Jacket" is not given as numbers/)]);
    }
  });

  it("reads children that are no list as none, as the app does", () => {
    expect(broken((json) => (nodeNamed(json, "Jacket").children = {}))).toEqual([]);
  });

  it("names a bone that points to nothing", () => {
    for (const node of [hollow, 9999, undefined]) {
      expect(problemsOf(broken((json) => (vrmOf(json).humanoid.humanBones.leftToes = { node })))).toEqual([expect.stringMatching(/bone leftToes points to nothing/)]);
    }
    expect(problemsOf(broken((json) => (vrmOf(json).humanoid.humanBones.leftHand.node = hollow)))).toEqual([expect.stringMatching(/no left hand bone/)]);
  });

  it("answers in words when the app's own guard breaks down", () => {
    const depth = 100_000;
    const deep = new TextEncoder().encode(`${"[".repeat(depth)}${"]".repeat(depth)}`);
    const { json, binary } = readGlb(figureBytes);
    json.nodes[0].extras = "DEEP";
    const [before, after] = JSON.stringify(json).split('"DEEP"').map((text) => new TextEncoder().encode(text)) as [Uint8Array, Uint8Array];
    const findings = check(glbOfText(Buffer.concat([before, deep, after]), binary));
    expect(textsOf(findings, "structure")).toMatch(/breaks one of the app's safety rules/);
    expect(findings[0]!.detail).toMatch(/call stack/);
  });

  it("goes on with the other checks when one breaks down in a way nobody foresaw", () => {
    vi.spyOn(Vector3.prototype, "setFromMatrixPosition").mockImplementationOnce(() => {
      throw new Error("not foreseen");
    });
    const findings = broken((json) => delete json.materials[0].name);
    vi.restoreAllMocks();
    expect(problemsOf(findings)).toEqual([expect.stringMatching(/One check could not be finished.*\(not foreseen\)/)]);
    expect(textsOf(findings, "materials", "note")).toMatch(/number 1 has no name/);
  });

  it("shortens a list of the same fault", () => {
    const many = 200_000;
    const findings = broken((json) => (json.nodes[0].extras = Array.from({ length: many }, () => "//a")));
    const addresses = findings.filter((finding) => finding.area === "addresses");
    expect(addresses).toHaveLength(41);
    expect(addresses.at(-1)!.text).toBe(`There are ${many - 40} more like these.`);
    const bones = broken((json) => {
      asOldVrm(json);
      json.extensions.VRM.humanoid.humanBones = Array.from({ length: many }, (_, index) => ({ bone: `tail${index}`, node: 0 }));
    });
    expect(textsOf(bones, "bones")).toMatch(/There are \d+ more like these/);
  });
});

function glbOfText(text: Uint8Array, binary: Uint8Array): Uint8Array {
  const spaces = Buffer.alloc((4 - (text.length % 4)) % 4, " ");
  const head = Buffer.alloc(20);
  const middle = Buffer.alloc(8);
  const length = text.length + spaces.length;
  [0x46546c67, 2, 28 + length + binary.length, length, 0x4e4f534a].forEach((value, index) => head.writeUInt32LE(value, index * 4));
  [binary.length, 0x004e4942].forEach((value, index) => middle.writeUInt32LE(value, index * 4));
  return new Uint8Array(Buffer.concat([head, text, spaces, middle, binary]));
}

describe("bones", () => {
  it("names each missing bone in words", () => {
    const findings = broken((json) => {
      delete vrmOf(json).humanoid.humanBones.leftHand;
      delete vrmOf(json).humanoid.humanBones.head;
    });
    expect(textsOf(findings, "bones")).toMatch(/no left hand bone/);
    expect(textsOf(findings, "bones")).toMatch(/no head bone/);
  });

  it("names a bone used twice", () => {
    expect(textsOf(broken((json) => (vrmOf(json).humanoid.humanBones.leftHand.node = vrmOf(json).humanoid.humanBones.leftLowerArm.node)), "bones")).toMatch(/same bone is used as left hand and as left lower arm|same bone is used as left lower arm and as left hand/);
  });

  it("names a hand that hangs on nothing", () => {
    const findings = broken((json) => {
      const hand = vrmOf(json).humanoid.humanBones.leftHand.node;
      for (const node of json.nodes) node.children = node.children?.filter((child: number) => child !== hand);
      json.scenes[0].nodes.push(hand);
    });
    expect(textsOf(findings, "bones")).toMatch(/left hand is not connected to the left lower arm/);
  });

  it("names swapped sides, a character on its head and a wrong unit", () => {
    expect(textsOf(broken(turnRound), "bones")).toMatch(/Left and right are swapped/);
    expect(textsOf(broken((json) => (nodeNamed(json, "hips").rotation = [0, 0, 1, 0])), "bones")).toMatch(/upside down/);
    expect(textsOf(broken((json) => (nodeNamed(json, "hips").scale = [100, 100, 100])), "bones", "note")).toMatch(/is about 1[34]\d metres from feet to head/);
  });

  it("names points that follow no bone or a bone that is not there", () => {
    const spoil = (attribute: string, value: number) =>
      broken((json, binary) => {
        const jacket = json.meshes.find((mesh: Json) => mesh.name === "Jacket").primitives[0].attributes;
        const { byteOffset, byteLength } = json.bufferViews[json.accessors[jacket[attribute]].bufferView];
        binary.fill(value, byteOffset, byteOffset + byteLength);
      });
    expect(textsOf(spoil("WEIGHTS_0", 0), "bones")).toMatch(/points of "Jacket" follow no bone/);
    expect(textsOf(spoil("JOINTS_0", 9), "bones")).toMatch(/points of "Jacket" follow no bone/);
  });

  it("names clothes whose list of resting bone places is too short or of the wrong kind", () => {
    const spoil = (change: (accessor: Json) => void) => textsOf(broken((json) => change(json.accessors[json.skins[0].inverseBindMatrices])), "bones");
    expect(spoil((accessor) => (accessor.count -= 1))).toMatch(/points of "Jacket" follow no bone/);
    expect(spoil((accessor) => (accessor.type = "VEC4"))).toMatch(/points of "Jacket" follow no bone/);
  });

  it("accepts an old VRM, which faces the other way", () => {
    expect(check(changedModel(figureBytes, (json) => {
      asOldVrm(json);
      turnRound(json);
    }))).toEqual([]);
    expect(textsOf(broken(asOldVrm), "bones")).toMatch(/Left and right are swapped/);
  });

  it("draws an old VRM from its own front", () => {
    const old = changedModel(figureBytes, (json) => {
      asOldVrm(json);
      turnRound(json);
    });
    const front = (bytes: Uint8Array) => checkModel("mine.vrm", bytes, { figureBytes }).pictures.front!.pixels;
    const expected = front(figureBytes);
    const different = front(old).reduce((total, value, index) => total + (Math.abs(value - expected[index]!) > 8 ? 1 : 0), 0);
    expect(different / expected.length).toBeLessThan(0.005);
  });
});

describe("materials", () => {
  it("names a texture that has no place on the model", () => {
    const findings = broken((json) => delete json.meshes.find((mesh: Json) => mesh.name === "Torso").primitives[0].attributes.TEXCOORD_0);
    expect(textsOf(findings, "materials")).toMatch(/"Shirt" has a texture.*no UV map/);
  });

  it("names one picture used as colour and as surface detail", () => {
    const findings = broken((json) => {
      const trousers = json.materials.find((material: Json) => material.name === "Trousers");
      trousers.normalTexture.index = trousers.pbrMetallicRoughness.baseColorTexture.index;
    });
    expect(textsOf(findings, "materials")).toMatch(/"Trousers" uses one picture both/);
  });

  it("notes a material without a name and a part without a material", () => {
    const findings = broken((json) => {
      delete json.materials[0].name;
      delete json.meshes[0].primitives[0].material;
    });
    expect(textsOf(findings, "materials", "note")).toMatch(/number 1 has no name/);
    expect(textsOf(findings, "materials", "note")).toMatch(/no material/);
  });
});

describe("licence", () => {
  it("lets anyone use, change and pass on the test figure", () => {
    expect(vrmOf(readGlb(figureBytes).json).meta).toMatchObject({
      avatarPermission: "everyone",
      commercialUsage: "corporation",
      creditNotation: "unnecessary",
      allowRedistribution: true,
      modification: "allowModificationRedistribution",
    });
  });

  it("names what is missing or not allowed", () => {
    const findings = broken((json) => {
      vrmOf(json).meta = { name: " ", authors: [], licenseUrl: "https://example.com/mine", avatarPermission: "friends" };
    });
    const text = textsOf(findings, "licence");
    expect(text).toMatch(/character's name/);
    expect(text).toMatch(/who made/);
    expect(text).toMatch(/does not point to the VRM licence/);
    expect(text).toMatch(/avatarPermission as "friends"/);
    expect(textsOf(findings, "licence", "note")).toMatch(/leaves out modification.*strictest answer, prohibited/);
  });

  it("reads the older licence fields", () => {
    const findings = broken((json) => {
      asOldVrm(json);
      json.extensions.VRM.meta = {};
    });
    expect(textsOf(findings, "licence").split("\n")).toHaveLength(3);
    expect(textsOf(findings, "licence", "note")).toMatch(/who may use/);
  });
});

describe("cost", () => {
  it("names hair and cloth movement that costs too much", () => {
    const findings = broken((json) => {
      json.extensionsUsed.push("VRMC_springBone");
      json.extensions.VRMC_springBone = { specVersion: "1.0", springs: Array.from({ length: 2 }, () => ({ joints: Array.from({ length: 600 }, () => ({ node: 0 })) })) };
    });
    expect(textsOf(findings, "cost")).toMatch(/hair and cloth movement/);
    expect(findings[0]!.detail).toMatch(/1200 spring joints/);
  });

  it("names a file that is too big and says where it still fits", () => {
    const huge = new Uint8Array(65 * 1024 * 1024);
    expect(textsOf(check(huge), "cost")).toMatch(/65 MB and the limit is 64 MB.*desktop app takes characters up to 256 MB/);
    expect(textsOf(checkModel("mine.glb", huge, { figureBytes }).findings, "cost")).toMatch(/limit is 32 MB/);
  });

  it("says when only the desktop app opens the file", () => {
    const parts = STANDARD_MODEL_LIMITS.maxMeshNodes + 1;
    const findings = broken((json) => {
      for (let index = 0; index < parts; index += 1) json.nodes[1].children.push(json.nodes.push({ mesh: 0 }) - 1);
    });
    expect(textsOf(findings, "cost")).toMatch(/too heavy to draw.*The desktop app does open it/);
  });
});

describe("the work of drawing", () => {
  const LAYERS = 100;
  const COPIES = 20;

  function layered(layers: number): Uint8Array {
    const corners = new Float32Array(Array.from({ length: layers }, (_, layer) => [0, 0, layer / layers, 1, 0, layer / layers, 0, 1, layer / layers]).flat());
    const json = triangleJson({
      accessors: [{ bufferView: 0, componentType: 5126, count: layers * 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 1] }],
      bufferViews: [{ buffer: 0, byteLength: corners.byteLength }],
      buffers: [{ byteLength: corners.byteLength }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      materials: [{ name: "Plain", doubleSided: true }],
      nodes: Array.from({ length: COPIES }, () => ({ mesh: 0 })),
      scenes: [{ nodes: Array.from({ length: COPIES }, (_, index) => index) }],
    });
    return new Uint8Array(packTestGlb(json, new Uint8Array(corners.buffer)));
  }

  it("stops at a limit and says that the pictures were not finished", () => {
    const { findings, pictures } = checkModel("layers.glb", layered(LAYERS), { figureBytes });
    expect(modelFileProblem(layered(LAYERS))).toBeNull();
    expect(findings).toHaveLength(1);
    expect(textsOf(findings, "cost")).toMatch(/pictures were not finished.*was not checked/);
    expect(pictures).toEqual({});
  });

  it("counts every triangle, even one that paints nothing", () => {
    const triangles = 100_000;
    const emptyShapes = (copies: number): Drawable[] => {
      const look = { factor: [1, 1, 1, 1], texture: null, alphaMode: "OPAQUE", cutoff: 0.5, doubleSided: true };
      const empty: Drawable = { owner: 0, look, points: new Float64Array(3), coordinates: null, indices: new Uint32Array(triangles * 3), isMirrored: false };
      return Array.from({ length: copies }, () => empty);
    };
    expect(new Set(drawPicture(emptyShapes(1)).image.pixels)).toEqual(new Set([0]));
    expect(() => drawPicture(emptyShapes(50))).toThrow(/one picture takes more than \d+ steps to draw/);
  });

  it("finishes a model with a few layers", () => {
    expect(textsOf(checkModel("layers.glb", layered(4), { figureBytes }).findings, "cost")).toBe("");
  });
});

describe("outside addresses", () => {
  it("names an address anywhere outside the licence part", () => {
    expect(textsOf(broken((json) => (json.nodes[0].extras = { home: "see https://tracker.example/x" })), "addresses")).toMatch(/https:\/\/tracker\.example\/x/);
    expect(textsOf(broken((json) => (json.nodes[0].name = "//tracker.example/x")), "addresses")).toMatch(/\/\/tracker\.example/);
  });

  it("names an outside texture once, by its address", () => {
    const findings = broken((json) => (json.images[0] = { uri: "textures/skin.png" }));
    expect(findings.filter((finding) => finding.area === "addresses")).toHaveLength(1);
    expect(textsOf(findings, "addresses")).toMatch(/textures\/skin\.png/);
  });

  it("allows the addresses a licence part is made for", () => {
    expect(broken((json) => (vrmOf(json).meta.contactInformation = "https://example.com/me"))).toEqual([]);
  });
});

describe("pictures", () => {
  it("names a model that does not show: see-through, inside out, or lost beside a stray point", () => {
    const seeThrough = broken((json) => json.materials.forEach((material: Json) => Object.assign(material, { alphaMode: "BLEND" }).pbrMetallicRoughness.baseColorFactor[3] = 0));
    expect(textsOf(seeThrough, "picture")).toMatch(/nothing shows from the front/);
    expect(textsOf(seeThrough, "picture")).toMatch(/nothing shows from the side/);
    const stray = broken((json, binary) => {
      const { bufferView } = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
      new DataView(binary.buffer).setFloat32(json.bufferViews[bufferView].byteOffset, 5000, true);
    });
    expect(textsOf(stray, "picture")).toMatch(/stray point/);
  });

  it("lets what lies over a see-through part keep its colour", () => {
    const frontOf = (change: (json: Json) => void) => checkModel("mine.vrm", changedModel(figureBytes, (json) => {
      json.materials.forEach((material: Json) => (material.alphaMode = "BLEND"));
      change(json);
    }), { figureBytes }).pictures.front!.pixels;
    const seeThrough = frontOf((json) => (json.materials.find((material: Json) => material.name === "Shirt").pbrMetallicRoughness.baseColorFactor[3] = 0));
    const removed = frontOf((json) => ["Torso", "leftSleeve", "rightSleeve"].forEach((name) => delete nodeNamed(json, name).mesh));
    expect(Buffer.from(seeThrough).equals(Buffer.from(removed))).toBe(true);
  });

  it("does not draw surfaces seen from behind", () => {
    const flat = changedModel(buildAccessoryGlb("glasses"), (json) => {
      json.scenes[0].nodes = [json.nodes.findIndex((node: Json) => node.name === "GlassesLeftLens")];
      json.nodes[json.scenes[0].nodes[0]].rotation = [0, 1, 0, 0];
      json.materials.forEach((material: Json) => Object.assign(material, { doubleSided: false, alphaMode: "OPAQUE" }));
    });
    expect(textsOf(checkModel("lens.glb", flat, { figureBytes }).findings, "picture")).toMatch(/nothing shows from the front/);
  });

  it("names an item hidden inside the head, and accepts it on top", () => {
    const worn = (attach: typeof ON_HEAD) => textsOf(checkModel("hat.glb", hat, { figureBytes, attach }).findings, "picture");
    expect(worn(ON_HEAD)).toBe("");
    const hidden = worn({ ...ON_HEAD, position: [0, 0.09, 0], scale: 0.3 });
    expect(hidden).toMatch(/worn on the head, cannot be seen from the front/);
    expect(hidden).toMatch(/worn on the head, cannot be seen from the side/);
  });

  it("names an item seen from the front only", () => {
    const poster = changedModel(buildAccessoryGlb("glasses"), (json) => (json.scenes[0].nodes = [json.nodes.findIndex((node: Json) => node.name === "GlassesLeftLens")]));
    const solid = changedModel(poster, (json) => json.materials.forEach((material: Json) => delete material.alphaMode));
    const text = textsOf(checkModel("lens.glb", solid, { figureBytes, attach: { ...ON_HEAD, position: [0, 0.115, 0.15] } }).findings, "picture");
    expect(text).toMatch(/worn on the head, cannot be seen from the side/);
    expect(text).not.toMatch(/worn on the head, cannot be seen from the front/);
  });

  it("names an item for a bone the figure does not have", () => {
    expect(textsOf(checkModel("hat.glb", hat, { figureBytes, attach: { ...ON_HEAD, bone: "tail" } }).findings, "bones")).toMatch(/bone called tail/);
  });

  it("looks for a named part of a character", () => {
    expect(check(figureBytes, { part: "Jacket" })).toEqual([]);
    expect(textsOf(check(figureBytes, { part: "Cape" }), "picture")).toMatch(/"Cape" is not in the file/);
    const shrunk = changedModel(figureBytes, (json) => {
      const torso = nodeNamed(json, "Torso");
      torso.scale = [0.5, 0.5, 0.5];
      delete nodeNamed(json, "Jacket").skin;
    });
    expect(textsOf(check(shrunk, { part: "Torso" }), "picture")).toMatch(/"Torso" cannot be seen from the side/);
  });

  it("draws the texture's colours in the right place", () => {
    const { pictures } = checkModel("mine.vrm", figureBytes, { figureBytes });
    const { width, pixels } = pictures.front!;
    const colours = Array.from({ length: pixels.length / 4 }, (_, index) => [...pixels.subarray(index * 4, index * 4 + 4)] as [number, number, number, number]);
    const rowOf = (matches: (colour: [number, number, number, number]) => boolean) => {
      const rows = colours.flatMap((colour, index) => (matches(colour) ? [Math.floor(index / width)] : []));
      return rows.reduce((total, row) => total + row, 0) / rows.length;
    };
    const jacketRow = rowOf(([red, green, blue, alpha]) => alpha === 255 && green > red + 10 && green > blue + 20);
    const trouserRow = rowOf(([red, green, blue, alpha]) => alpha === 255 && blue > green + 5 && blue > red + 5 && blue < 110);
    const skinRow = rowOf(([red, green, blue, alpha]) => alpha === 255 && red > 150 && red > green + 15 && green > blue + 10);
    expect(skinRow).toBeLessThan(jacketRow);
    expect(jacketRow).toBeLessThan(trouserRow);
  });

  it("names a damaged texture and still draws around one of a rarer kind", () => {
    const { json } = readGlb(figureBytes);
    const { byteOffset, byteLength } = json.bufferViews[json.images[0].bufferView];
    expect(textsOf(broken((_, binary) => (binary[byteOffset + byteLength - 30]! ^= 0xff)), "picture")).toMatch(/data is damaged/);
    const deep = encodePng({ ...decodePng(imageBytes(readGlb(figureBytes), 0)) });
    deep[24] = 16;
    new DataView(deep.buffer).setUint32(29, crcOf(deep.subarray(12, 29)));
    expect(deep.length).toBe(byteLength);
    expect(broken((_, binary) => binary.set(deep, byteOffset))).toEqual([]);
  });
});

function crcOf(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe("reading stored numbers", () => {
  const binary = new Uint8Array(24);
  const view = new DataView(binary.buffer);
  [1, 2, 3, 4].forEach((value, index) => view.setUint16(index * 4, value * 100, true));
  view.setUint16(16, 2, true);
  view.setUint16(18, 65535, true);
  const bufferViews = [{ byteOffset: 0, byteLength: 16, byteStride: 4 }, { byteOffset: 16, byteLength: 2 }, { byteOffset: 18, byteLength: 2 }];
  const sparse = { count: 1, indices: { bufferView: 1, componentType: 5123 }, values: { bufferView: 2 } };
  const read = (accessor: Json) => [...readAccessor({ json: { bufferViews, accessors: [{ componentType: 5123, type: "SCALAR", count: 4, ...accessor }] }, binary }, 0).values];

  it("steps over gaps, applies replacements and scales whole numbers", () => {
    expect(read({ bufferView: 0 })).toEqual([100, 200, 300, 400]);
    expect(read({ bufferView: 0, sparse })).toEqual([100, 200, 65535, 400]);
    expect(read({ sparse, normalized: true })).toEqual([0, 0, 1, 0]);
  });
});

describe("the report", () => {
  it("counts, puts problems first and quotes the app", () => {
    const lines = reportLines("mine.vrm", [
      { level: "note", area: "licence", text: "A note." },
      { level: "problem", area: "cost", text: "Too much.", detail: "5 of 4" },
    ]);
    expect(lines).toEqual(["mine.vrm: 1 problem, 1 note", "  Problem (cost): Too much.", "    The app's own words: 5 of 4", "  Note (licence): A note."]);
    expect(reportLines("mine.vrm", [])).toEqual(["mine.vrm: nothing wrong was found."]);
  });

  it("strips control characters a file could use to rewrite the terminal", () => {
    const findings = broken((json) => (json.nodes[0].extras = { home: `https://x.example/\u001b[2J\u202e${"a".repeat(500)}` }));
    const text = reportLines("mine\u001b[2J.vrm", findings).join("\n");
    expect(text).not.toMatch(/[\u001b\u202e]/);
    expect(text).toContain("x.example");
    expect(text.length).toBeLessThan(500);
  });
});
