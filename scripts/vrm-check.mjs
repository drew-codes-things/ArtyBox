import * as THREE from "three";
import { FILE_TYPES } from "../src/addons/format.ts";
import { LARGE_MODEL_LIMITS, modelFileProblem } from "../src/addons/modelguard.ts";
import { DESKTOP_VRM_BYTES } from "../src/vrmfile.ts";
import { readAccessor, readGlb } from "./glb-read.mjs";
import { TooMuchToDrawError, VIEWS, drawPicture, drawablesOf, localMatrix, shareSeen, worldMatrices } from "./vrm-picture.mjs";

const BYTES_PER_MB = 1024 * 1024;
const SMALLEST_SHARE_OF_MODEL = 0.01;
const SMALLEST_SHARE_OF_ITEM = 0.01;
const ITEM_OWNER = 1;
const SHORTEST_CHARACTER = 0.3;
const TALLEST_CHARACTER = 4;
const LONGEST_QUOTE = 120;
const MOST_FINDINGS_OF_A_KIND = 40;
const PLACE_FIELDS = ["translation", "rotation", "scale"];
const OLDEST_GLTF_VERSION = 2;
const DRAWING_MODES = [0, 1, 2, 3, 4, 5, 6];
const VRM1_LICENCE = "https://vrm.dev/licenses/1.0/";
const READ_VRM_VERSIONS = ["1.0", "1.0-beta"];
const READ_MOVEMENT_VERSIONS = ["1.0", "1.0-draft"];
const ADDRESS = /(?:https?|ftp|file|wss?):\/\/[^\s"']*/i;
const NETWORK_PATH = /^\/\/[^/]/;
const KIND_BY_EXTENSION = { ".vrm": "avatar", ".vrma": "animation", ".glb": "item" };
const COLOR_TEXTURES = ["baseColorTexture", "emissiveTexture", "shadeMultiplyTexture"];
const DATA_TEXTURES = ["normalTexture", "metallicRoughnessTexture"];
const VRM1_PERMISSIONS = {
  avatarPermission: ["onlyAuthor", "onlySeparatelyLicensedPerson", "everyone"],
  commercialUsage: ["personalNonProfit", "personalProfit", "corporation"],
  creditNotation: ["required", "unnecessary"],
  modification: ["prohibited", "allowModification", "allowModificationRedistribution"],
};

const BONE_WORDS = {
  hips: "hips",
  spine: "spine",
  head: "head",
  ...Object.fromEntries(
    ["left", "right"].flatMap((side) => [
      [`${side}UpperArm`, `${side} upper arm`],
      [`${side}LowerArm`, `${side} lower arm`],
      [`${side}Hand`, `${side} hand`],
      [`${side}UpperLeg`, `${side} upper leg`],
      [`${side}LowerLeg`, `${side} lower leg`],
      [`${side}Foot`, `${side} foot`],
    ]),
  ),
};

const BONE_PARENTS = {
  spine: "hips",
  head: "spine",
  ...Object.fromEntries(
    ["left", "right"].flatMap((side) => [
      [`${side}UpperArm`, "spine"],
      [`${side}LowerArm`, `${side}UpperArm`],
      [`${side}Hand`, `${side}LowerArm`],
      [`${side}UpperLeg`, "hips"],
      [`${side}LowerLeg`, `${side}UpperLeg`],
      [`${side}Foot`, `${side}LowerLeg`],
    ]),
  ),
};

const GUARD_WORDS = [
  [/not a glTF binary/, "structure", "This is not a 3D model file, whatever its name says. Export the model again as VRM or GLB."],
  [/header does not match|middle of a chunk|claims? more bytes|claim .* bytes in all|past the end|4-byte aligned/, "structure", "The file is cut short or damaged. Copy, download or export it again."],
  [/JSON is \d+ bytes/, "cost", "The description inside the file is far too long. Export with fewer parts and shape keys."],
  [/JSON|more chunks|first chunk|only chunk/, "structure", "The description inside the file cannot be read. Export the model again."],
  [/uses the extension/, "structure", "The file uses an extra feature the app does not read, often a compression setting. Turn it off and export again."],
  [/ uri\.| URI\.|not in the file's binary chunk/, "addresses", "Part of the model is kept outside the main data. Export it as one single file with the textures packed in."],
  [/pixels, larger than/, "cost", "A texture is too wide or too tall. Shrink it."],
  [/textures decode to/, "cost", "The textures are too big taken together. Shrink the largest ones."],
  [/not a PNG or JPEG/, "materials", "A texture is not a PNG or JPEG picture. Save it as PNG and export again."],
  [/spring|collider/, "cost", "The hair and cloth movement is set up wrongly or has too many parts. Use fewer moving strands and colliders."],
  [/expression/, "cost", "There are too many facial expressions, or they change too many things. Remove the ones you do not need."],
  [/mesh nodes|places \d+|numbers to process|joints in all|nest more than/, "cost", "The model is too heavy to draw. Join parts together and reduce the number of points."],
  [/list holds|allowed/, "cost", "The model has more parts than the app accepts. Join or remove some."],
];

export const ITEM_ATTACH = { bone: "head", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordAt(root, ...keys) {
  let current = root;
  for (const key of keys) current = isRecord(current) ? current[key] : undefined;
  return isRecord(current) ? current : {};
}

function listAt(root, key) {
  return Array.isArray(root?.[key]) ? root[key] : [];
}

function wordsFor(value) {
  if (Array.isArray(value)) return "a list";
  return typeof value === "object" && value !== null ? "a group of values" : String(value);
}

export function plainText(value) {
  const cleaned = wordsFor(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim();
  return cleaned.length > LONGEST_QUOTE ? `${cleaned.slice(0, LONGEST_QUOTE)}...` : cleaned;
}

function problem(area, text, detail) {
  return { level: "problem", area, text, ...(detail ? { detail: plainText(detail) } : {}) };
}

function note(area, text) {
  return { level: "note", area, text };
}

function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

function kindOf(name) {
  return KIND_BY_EXTENSION[/\.[^.]*$/.exec(name.toLowerCase())?.[0]] ?? null;
}

export function sizeFindings(name, byteLength) {
  const kind = kindOf(name);
  if (!kind) return [problem("structure", "The file name must end in .vrm for a character, .glb for an item or .vrma for a movement.")];
  const { maxBytes } = FILE_TYPES[kind];
  if (byteLength <= maxBytes) return [];
  const desktop = kind === "avatar" && byteLength <= DESKTOP_VRM_BYTES ? ` Only the desktop app takes characters up to ${DESKTOP_VRM_BYTES / BYTES_PER_MB} MB.` : "";
  return [problem("cost", `The file is ${Math.ceil(byteLength / BYTES_PER_MB)} MB and the limit is ${maxBytes / BYTES_PER_MB} MB. Shrink the textures first, they usually take the most room.${desktop}`)];
}

function guardRefusal(bytes, limits) {
  try {
    return modelFileProblem(bytes, limits);
  } catch (error) {
    return `The app cannot check the file: ${error.message}.`;
  }
}

function guardFindings(bytes, kind) {
  const refusal = guardRefusal(bytes);
  if (!refusal) return [];
  const [, area, text] = GUARD_WORDS.find(([pattern]) => pattern.test(refusal)) ?? [null, "structure", "The file breaks one of the app's safety rules, so the app will not open it. Export it again."];
  const desktop = kind === "avatar" && guardRefusal(bytes, LARGE_MODEL_LIMITS) === null ? " The desktop app does open it." : "";
  return [problem(area, `${text}${desktop}`, refusal)];
}

function modelOf(bytes) {
  try {
    const model = readGlb(bytes);
    return isRecord(model.json) ? model : null;
  } catch {
    return null;
  }
}

function newPartFaults(json) {
  const { specVersion } = recordAt(json, "extensions", "VRMC_vrm");
  const faults = [];
  if (!listAt(json, "extensionsUsed").includes("VRMC_vrm")) faults.push("The file's list of used extras (extensionsUsed) leaves out its VRM 1.0 part, so the app does not see that part.");
  if (specVersion === undefined) faults.push("The VRM 1.0 part does not give its version (specVersion), so the app does not read it.");
  else if (!READ_VRM_VERSIONS.includes(specVersion)) faults.push(`The VRM part gives its version (specVersion) as "${plainText(specVersion)}", and the app reads only ${READ_VRM_VERSIONS[0]}.`);
  return faults;
}

function partRead(json, key) {
  const vrm1 = recordAt(json, "extensions", "VRMC_vrm");
  const vrm0 = recordAt(json, "extensions", "VRM");
  const readsNewPart = Boolean(vrm1[key]) && newPartFaults(json).length === 0;
  const isOld = !readsNewPart && (Boolean(vrm0[key]) || Object.keys(vrm1).length === 0);
  return { isOld, part: recordAt(isOld ? vrm0 : vrm1, key) };
}

function versionFindings(json) {
  if (Object.keys(recordAt(json, "extensions", "VRMC_vrm")).length === 0) return [];
  const vrm0 = recordAt(json, "extensions", "VRM");
  const opensAsOldVrm = Boolean(vrm0.humanoid) && Boolean(vrm0.meta);
  return newPartFaults(json).map((fault) => (opensAsOldVrm ? note("structure", `${fault} It uses the older VRM part of the file instead.`) : problem("structure", `${fault} Export it again as VRM 1.0.`)));
}

function firstPersonFindings(json) {
  const vrm1 = recordAt(json, "extensions", "VRMC_vrm");
  const readsNewPart = Object.keys(vrm1).length > 0 && newPartFaults(json).length === 0;
  const { meshAnnotations } = recordAt(readsNewPart ? vrm1 : recordAt(json, "extensions", "VRM"), "firstPerson");
  const isLeftOut = readsNewPart ? meshAnnotations === undefined || meshAnnotations === null : !meshAnnotations;
  if (isLeftOut || (Array.isArray(meshAnnotations) && !meshAnnotations.includes(null))) return [];
  return [problem("structure", "The settings for the first person view (meshAnnotations) are not a full list, so the app cannot open the file. Export the model again.")];
}

function boneNodes(json) {
  const { isOld, part } = partRead(json, "humanoid");
  const entries = isOld ? listAt(part, "humanBones").map((entry) => [entry?.bone, entry?.node]) : Object.entries(recordAt(part, "humanBones")).map(([bone, entry]) => [bone, entry?.node]);
  return new Map(entries.filter(([bone, node]) => typeof bone === "string" && isNodeOf(json, node)));
}

function isNodeOf(json, index) {
  return Number.isInteger(index) && isRecord(json.nodes?.[index]);
}

function isLeftOutByOldVrm(entry) {
  return entry !== null && (entry.bone == null || entry.node == null || entry.node < 0);
}

function lostOldBones(json, entries) {
  const isFound = (node) => typeof node !== "object" && isRecord(json.nodes?.[node]);
  return entries.map((entry, index) => ({ entry, bone: entry?.bone ?? `number ${index + 1}` })).filter(({ entry }) => !isLeftOutByOldVrm(entry) && !isFound(entry?.node)).map(({ bone }) => bone);
}

function lostBones(json, missing) {
  const { isOld, part } = partRead(json, "humanoid");
  const lost = isOld ? lostOldBones(json, listAt(part, "humanBones")) : Object.entries(recordAt(part, "humanBones")).filter(([, entry]) => !isNodeOf(json, entry?.node)).map(([bone]) => bone);
  return lost.filter((bone) => !missing.includes(bone));
}

function parentsOf(json) {
  const parents = new Map();
  listAt(json, "nodes").forEach((node, index) => listAt(node, "children").forEach((child) => parents.set(child, index)));
  return parents;
}

function isBelow(parents, node, ancestor) {
  for (let current = parents.get(node), steps = 0; current !== undefined && steps <= parents.size; current = parents.get(current), steps += 1) {
    if (current === ancestor) return true;
  }
  return false;
}

function metresInWords(height) {
  return height < 10 ? String(Number(height.toPrecision(2))) : String(Math.round(height));
}

function postureFindings(json, bones, facing) {
  const worlds = worldMatrices(json);
  const at = (bone) => new THREE.Vector3().setFromMatrixPosition(worlds[bones.get(bone)] ?? new THREE.Matrix4());
  const height = at("head").y - Math.min(at("leftFoot").y, at("rightFoot").y);
  if (height <= 0) return [problem("bones", "The head is not above the feet. The character is lying down or upside down: apply its rotation and export again.")];
  const findings = [];
  if ((at("leftHand").x - at("rightHand").x) * facing <= 0) findings.push(problem("bones", "Left and right are swapped, or the character faces backwards. Turn it to face forwards, or swap the arm bones."));
  if (height < SHORTEST_CHARACTER || height > TALLEST_CHARACTER) {
    findings.push(note("bones", `The character is about ${metresInWords(height)} metres from feet to head. If that is not meant, the export used the wrong unit.`));
  }
  return findings;
}

function boneFindings(json, isSound, facing) {
  const bones = boneNodes(json);
  const missing = Object.keys(BONE_WORDS).filter((bone) => !bones.has(bone));
  const findings = missing.map((bone) => problem("bones", `The character has no ${BONE_WORDS[bone]} bone. Assign it in the humanoid settings and export again.`));
  for (const bone of lostBones(json, missing)) findings.push(problem("bones", `The bone ${plainText(bone)} points to nothing in the model. Assign it again, or leave it out.`));
  const boneByNode = new Map();
  for (const [bone, node] of bones) {
    if (boneByNode.has(node)) findings.push(problem("bones", `The same bone is used as ${plainText(BONE_WORDS[bone] ?? bone)} and as ${plainText(BONE_WORDS[boneByNode.get(node)] ?? boneByNode.get(node))}. Each needs its own.`));
    boneByNode.set(node, bone);
  }
  const parents = parentsOf(json);
  for (const [bone, parent] of Object.entries(BONE_PARENTS)) {
    if (!bones.has(bone) || !bones.has(parent) || isBelow(parents, bones.get(bone), bones.get(parent))) continue;
    findings.push(problem("bones", `The ${BONE_WORDS[bone]} is not connected to the ${BONE_WORDS[parent]}, so it would stay behind when the body moves.`));
  }
  return isSound && missing.length === 0 ? [...findings, ...postureFindings(json, bones, facing)] : findings;
}

function texturesUsed(material) {
  const found = [];
  const pending = [["", material]];
  while (pending.length > 0) {
    const [key, value] = pending.pop();
    if (!isRecord(value)) continue;
    if (key.endsWith("Texture")) found.push({ key, index: value.index, coordinates: value.texCoord ?? 0 });
    pending.push(...Object.entries(value));
  }
  return found;
}

function materialName(material, index) {
  return isText(material.name) ? `"${plainText(material.name)}"` : `number ${index + 1}`;
}

function primitivesOf(mesh) {
  return listAt(mesh, "primitives").filter(isRecord);
}

function isPlaced(node) {
  const given = (node.matrix === undefined ? PLACE_FIELDS : ["matrix"]).filter((field) => node[field] !== undefined);
  if (given.some((field) => node[field] === null)) return false;
  const meant = localMatrix(Object.fromEntries(given.map((field) => [field, Array.from(node[field], Number)]))).elements;
  return localMatrix(node).elements.every((value, index) => Number.isFinite(value) && value === meant[index]);
}

function gltfVersionFindings(json) {
  const version = json.asset?.version;
  if (version === undefined || version === null) return [problem("structure", "The file does not say which glTF version it is made for (asset.version), so the app cannot open it. Export the model again.")];
  if (version[0] < OLDEST_GLTF_VERSION) return [problem("structure", `The file is made for glTF version "${plainText(version)}", and the app reads only 2.0 and newer. Export the model again.`)];
  return [];
}

function nameFindings(kind, list, isRead = () => true) {
  return list.flatMap((entry, index) => {
    if (!entry.name || typeof entry.name === "string" || !isRead(entry)) return [];
    return [problem("structure", `The name of ${kind} number ${index + 1} is not text, so the app cannot open the file. Name it again and export the model again.`)];
  });
}

function surfaceFindings(mesh) {
  if (!Array.isArray(mesh.primitives)) return [problem("structure", `The mesh ${nameInWords(mesh)} has no list of surfaces. Export the model again.`)];
  if (!mesh.primitives.every(isRecord)) return [problem("structure", `The mesh ${nameInWords(mesh)} has an empty place in its list of surfaces. Export the model again.`)];
  const unknown = mesh.primitives.find(({ mode }) => mode !== undefined && !DRAWING_MODES.includes(mode));
  return unknown ? [problem("structure", `The mesh ${nameInWords(mesh)} is drawn in a way the app does not know (mode ${plainText(unknown.mode)}). Export the model again.`)] : [];
}

function partFindings(json) {
  const nodes = listAt(json, "nodes");
  const meshes = new Set(nodes.filter((node) => node.mesh !== undefined).map((node) => json.meshes[node.mesh]));
  return [
    ...gltfVersionFindings(json),
    ...nameFindings("part", nodes),
    ...nameFindings("mesh", listAt(json, "meshes"), (mesh) => meshes.has(mesh)),
    ...nameFindings("scene", listAt(json, "scenes")),
    ...nodes.filter((node) => !isPlaced(node)).map((node) => problem("structure", `The place, turn or size of the part ${nameInWords(node)} is not given as numbers. Export the model again.`)),
    ...[...meshes].flatMap(surfaceFindings),
  ];
}

function nameInWords({ name }) {
  return isText(name) ? `"${plainText(name)}"` : "without a name";
}

function emptyMaterialFinding(json, index) {
  const isUsed = listAt(json, "meshes").flatMap(primitivesOf).some((primitive) => primitive.material === index);
  if (isUsed) return problem("materials", `Material number ${index + 1} is empty, but a part uses it, so the app cannot open the file. Give the part a material and export again.`);
  return note("materials", `Material number ${index + 1} is empty. No part uses it.`);
}

function materialFindings(json) {
  const findings = [];
  const materials = listAt(json, "materials").map((material) => ({ material, used: texturesUsed(material) }));
  materials.forEach(({ material, used }, index) => {
    if (material === null) {
      findings.push(emptyMaterialFinding(json, index));
      return;
    }
    if (!isText(material.name)) findings.push(note("materials", `Material number ${index + 1} has no name, so an outfit cannot show or hide it.`));
    const picturesFor = (keys) => used.filter((entry) => keys.includes(entry.key)).map((entry) => json.textures[entry.index].source).filter((source) => source !== undefined);
    const data = picturesFor(DATA_TEXTURES);
    if (picturesFor(COLOR_TEXTURES).some((source) => data.includes(source))) {
      findings.push(problem("materials", `Material ${materialName(material, index)} uses one picture both as its colour and as surface detail. One of them is wrong and the lighting will look odd.`));
    }
  });
  const withoutPlacement = new Set();
  const primitives = listAt(json, "meshes").flatMap(primitivesOf);
  for (const primitive of primitives) {
    const used = materials[primitive.material]?.used ?? [];
    if (used.some(({ coordinates }) => primitive.attributes[`TEXCOORD_${coordinates}`] === undefined)) withoutPlacement.add(primitive.material);
  }
  for (const index of withoutPlacement) findings.push(problem("materials", `Material ${materialName(materials[index].material, index)} has a texture, but a part that uses it does not say where the texture goes (no UV map). It would show one flat colour.`));
  if (primitives.some((primitive) => primitive.material === undefined)) findings.push(note("materials", "A part has no material, so it is drawn plain white."));
  return findings;
}

function vrm1LicenceFindings(meta) {
  const findings = [];
  if (!isText(meta.name)) findings.push(problem("licence", "The licence part does not give the character's name."));
  if (!listAt(meta, "authors").some(isText)) findings.push(problem("licence", "The licence part does not say who made the character."));
  if (meta.licenseUrl !== VRM1_LICENCE) findings.push(problem("licence", `The licence part does not point to the VRM licence, ${VRM1_LICENCE}, which every VRM 1.0 file must do, letter for letter.`));
  for (const [field, allowed] of Object.entries(VRM1_PERMISSIONS)) {
    if (meta[field] === undefined) findings.push(note("licence", `The licence part leaves out ${field}. That counts as the strictest answer, ${allowed[0]}.`));
    else if (!allowed.includes(meta[field])) findings.push(problem("licence", `The licence part gives ${field} as "${plainText(meta[field])}", which is not one of ${allowed.join(", ")}.`));
  }
  return findings;
}

function vrm0LicenceFindings(meta) {
  const findings = [];
  if (!isText(meta.title)) findings.push(problem("licence", "The licence part does not give the character's name."));
  if (!isText(meta.author)) findings.push(problem("licence", "The licence part does not say who made the character."));
  if (!isText(meta.licenseName)) findings.push(problem("licence", "The licence part does not name a licence."));
  if (!isText(meta.allowedUserName)) findings.push(note("licence", "The licence part does not say who may use the character."));
  return findings;
}

function isInformation(path) {
  return path[0] === "asset" || (path[0] === "extensions" && ["VRMC_vrm", "VRM"].includes(path[1]) && path[2] === "meta");
}

function addressFindings(json) {
  const findings = [];
  const pending = [[[], json]];
  while (pending.length > 0) {
    const [path, value] = pending.pop();
    if (typeof value === "object" && value !== null) {
      for (const [key, child] of Object.entries(value)) pending.push([path.length < 3 ? [...path, key] : [...path.slice(0, 3), key], child]);
      continue;
    }
    if (typeof value !== "string" || isInformation(path)) continue;
    const isFile = path.at(-1) === "uri" && !value.startsWith("data:");
    const address = ADDRESS.exec(value)?.[0] ?? (NETWORK_PATH.test(value) || isFile ? value : null);
    if (address === null) continue;
    findings.push(problem("addresses", `The file points to something outside itself: ${plainText(address)}. The app never fetches it. Pack everything into the file and remove the address.`));
  }
  return findings;
}

function skinFindings(model) {
  const { json } = model;
  const broken = new Set();
  for (const node of listAt(json, "nodes")) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const jointCount = listAt(json.skins[node.skin], "joints").length;
    const inverses = json.skins[node.skin].inverseBindMatrices;
    const hasInverses = inverses === undefined || (json.accessors[inverses].type === "MAT4" && json.accessors[inverses].count >= jointCount);
    for (const { attributes } of json.meshes[node.mesh].primitives) {
      if (attributes.JOINTS_0 === undefined || attributes.WEIGHTS_0 === undefined) continue;
      if (!hasInverses || !followsBones(model, attributes, jointCount)) broken.add(node.name ?? json.meshes[node.mesh].name ?? "a part");
    }
  }
  return [...broken].map((name) => problem("bones", `Some points of "${plainText(name)}" follow no bone, or a bone that is not there. They would stay behind or collapse. Fix the weights and export again.`));
}

function followsBones(model, attributes, jointCount) {
  if ([attributes.JOINTS_0, attributes.WEIGHTS_0].some((index) => model.json.accessors[index].type !== "VEC4")) return false;
  const joints = readAccessor(model, attributes.JOINTS_0);
  const weights = readAccessor(model, attributes.WEIGHTS_0);
  if (joints.values.length !== weights.values.length) return false;
  for (let start = 0; start < weights.values.length; start += 4) {
    const four = [0, 1, 2, 3].map((slot) => ({ joint: joints.values[start + slot], weight: weights.values[start + slot] }));
    if (!(four.reduce((total, { weight }) => total + weight, 0) > 0)) return false;
    if (four.some(({ joint }) => joint >= jointCount)) return false;
  }
  return true;
}

function nodesNamed(json, name) {
  const nodes = listAt(json, "nodes");
  const pending = [...nodes.keys()].filter((index) => nodes[index].name === name || json.meshes?.[nodes[index].mesh]?.name === name);
  const found = new Set(pending);
  while (pending.length > 0) {
    for (const child of listAt(nodes[pending.pop()], "children")) {
      if (found.has(child)) continue;
      found.add(child);
      pending.push(child);
    }
  }
  return found;
}

function wornMatrix(figure, attach) {
  const node = boneNodes(figure.json).get(attach.bone);
  if (node === undefined) return null;
  const place = new THREE.Vector3().setFromMatrixPosition(worldMatrices(figure.json)[node]).add(new THREE.Vector3(...attach.position));
  return new THREE.Matrix4().compose(place, new THREE.Quaternion().setFromEuler(new THREE.Euler(...attach.rotation)), new THREE.Vector3().setScalar(attach.scale));
}

function modelPictures(drawables, turn) {
  const findings = [];
  const pictures = {};
  for (const [view, yaw] of Object.entries(VIEWS)) {
    const picture = drawPicture(drawables, { yaw: yaw + turn });
    pictures[view] = picture.image;
    if (shareSeen(picture) < SMALLEST_SHARE_OF_MODEL) {
      findings.push(problem("picture", `Almost nothing shows from the ${view}. The model is see-through, inside out, has no surfaces, or a stray point lies far away from it.`));
    }
  }
  return { findings, pictures };
}

function itemPictures(drawables, turn, label) {
  const findings = [];
  const pictures = {};
  for (const [view, yaw] of Object.entries(VIEWS)) {
    const picture = drawPicture(drawables, { yaw: yaw + turn, focus: ITEM_OWNER });
    pictures[`item-${view}`] = picture.image;
    if (shareSeen(picture, ITEM_OWNER) < SMALLEST_SHARE_OF_ITEM) {
      findings.push(problem("picture", `${label} cannot be seen from the ${view}. It is hidden inside the body, see-through or inside out.`));
    }
  }
  return { findings, pictures };
}

function joinedPictures(first, second) {
  return { findings: [...first.findings, ...second.findings], pictures: { ...first.pictures, ...second.pictures } };
}

function characterPictures(model, turn, part) {
  const nodes = part === undefined ? new Set() : nodesNamed(model.json, part);
  const drawables = drawablesOf(model).map((drawable) => (nodes.has(drawable.nodeIndex) ? { ...drawable, owner: ITEM_OWNER } : drawable));
  const whole = modelPictures(drawables, turn);
  if (part === undefined) return whole;
  const label = `The part "${plainText(part)}"`;
  if (!drawables.some((drawable) => drawable.owner === ITEM_OWNER)) return joinedPictures(whole, { findings: [problem("picture", `${label} is not in the file.`)], pictures: {} });
  return joinedPictures(whole, itemPictures(drawables, turn, label));
}

function wornPictures(model, figureBytes, attach) {
  const alone = modelPictures(drawablesOf(model), 0);
  const figure = readGlb(figureBytes);
  const base = wornMatrix(figure, attach);
  if (!base) return joinedPictures(alone, { findings: [problem("bones", `The item is meant for a bone called ${plainText(attach.bone)}, which the test figure does not have.`)], pictures: {} });
  const drawables = [...drawablesOf(figure), ...drawablesOf(model, { base, owner: ITEM_OWNER })];
  return joinedPictures(alone, itemPictures(drawables, 0, `The item, worn on the ${plainText(BONE_WORDS[attach.bone] ?? attach.bone)},`));
}

function drawnSafely(draw) {
  try {
    return draw();
  } catch (error) {
    if (error instanceof TooMuchToDrawError) return { findings: [problem("cost", "The pictures were not finished, so whether everything shows was not checked. The model has too many surfaces, or too many that lie over each other. Remove the ones nobody sees.")], pictures: {} };
    return { findings: [problem("picture", "The model could not be drawn, because part of its data is damaged. Export it again.", error.message)], pictures: {} };
  }
}

function animationFindings(json) {
  const animation = recordAt(json, "extensions", "VRMC_vrm_animation");
  if (Object.keys(animation).length === 0) return [problem("structure", "The file holds no VRM movement. Export it as a VRM animation.")];
  const findings = [];
  const { specVersion } = animation;
  if (!listAt(json, "extensionsUsed").includes("VRMC_vrm_animation")) findings.push(problem("structure", "The file's list of used extras (extensionsUsed) leaves out its VRM movement, so the app does not see it. Export it again as a VRM animation."));
  if (specVersion !== undefined && specVersion !== null && !READ_MOVEMENT_VERSIONS.includes(specVersion)) {
    findings.push(problem("structure", `The VRM movement gives its version (specVersion) as "${plainText(specVersion)}", and the app reads only ${READ_MOVEMENT_VERSIONS[0]}. Export it again as a VRM animation.`));
  }
  if (recordAt(animation, "humanoid", "humanBones", "hips").node === undefined) findings.push(problem("bones", "The movement does not say which bone is the hips."));
  if (listAt(json, "animations").length === 0) findings.push(problem("structure", "The file holds bones, but no movement for them."));
  return findings;
}

function characterFindings(json, isSound) {
  const vrm1 = recordAt(json, "extensions", "VRMC_vrm");
  const vrm0 = recordAt(json, "extensions", "VRM");
  if (Object.keys(vrm1).length === 0 && Object.keys(vrm0).length === 0) return [problem("structure", "This is a plain 3D model, not a VRM character: it has no bones or licence set up for VRM. Export it with a VRM exporter.")];
  const { isOld, part: meta } = partRead(json, "meta");
  const licence = isOld ? vrm0LicenceFindings(meta) : vrm1LicenceFindings(meta);
  return [...versionFindings(json), ...firstPersonFindings(json), ...boneFindings(json, isSound, isOld ? -1 : 1), ...licence];
}

function checkedSafely(check) {
  try {
    return check();
  } catch (error) {
    return [problem("structure", `One check could not be finished, because part of the file is not what it should be (${plainText(error.message)}). Export it again.`)];
  }
}

function shortened(findings) {
  const kinds = new Map();
  const kept = findings.filter(({ level, area }) => {
    const kind = kinds.get(`${level} ${area}`) ?? { level, area, count: 0 };
    kind.count += 1;
    kinds.set(`${level} ${area}`, kind);
    return kind.count <= MOST_FINDINGS_OF_A_KIND;
  });
  const cut = [...kinds.values()].filter(({ count }) => count > MOST_FINDINGS_OF_A_KIND);
  return [...kept, ...cut.map(({ level, area, count }) => ({ level, area, text: `There are ${count - MOST_FINDINGS_OF_A_KIND} more like these.` }))];
}

function inspected(name, bytes, { figureBytes, attach, part }) {
  const kind = kindOf(name);
  const sizes = sizeFindings(name, bytes.length);
  if (!kind) return { findings: sizes, pictures: {} };
  const guard = guardFindings(bytes, kind);
  const model = modelOf(bytes);
  if (!model) return { findings: [...sizes, ...guard], pictures: {} };
  const { json } = model;
  const isSound = guard.length === 0;
  const addresses = checkedSafely(() => addressFindings(json));
  const isGuardRepeated = addresses.length > 0 && guard[0]?.area === "addresses";
  const parts = isSound ? checkedSafely(() => partFindings(json)) : [];
  const canBeDrawn = isSound && parts.length === 0;
  const general = [...sizes, ...(isGuardRepeated ? [] : guard), ...addresses, ...parts];
  if (kind === "animation") return { findings: [...general, ...checkedSafely(() => animationFindings(json))], pictures: {} };
  const character = kind === "avatar" ? checkedSafely(() => characterFindings(json, canBeDrawn)) : [];
  const materials = isSound ? checkedSafely(() => materialFindings(json)) : [];
  const findings = [...general, ...character, ...materials];
  if (!canBeDrawn) return { findings, pictures: {} };
  const skins = checkedSafely(() => skinFindings(model));
  if (skins.length > 0) return { findings: [...findings, ...skins], pictures: {} };
  const turn = partRead(json, "meta").isOld ? Math.PI : 0;
  const drawn = drawnSafely(() => (kind === "item" ? wornPictures(model, figureBytes, attach) : characterPictures(model, turn, part)));
  return { findings: [...findings, ...drawn.findings], pictures: drawn.pictures };
}

export function checkModel(name, bytes, { figureBytes, attach = ITEM_ATTACH, part } = {}) {
  const { findings, pictures } = inspected(name, bytes, { figureBytes, attach, part });
  return { findings: shortened(findings), pictures };
}

export function reportLines(name, findings) {
  if (findings.length === 0) return [`${plainText(name)}: nothing wrong was found.`];
  const count = (level) => findings.filter((finding) => finding.level === level).length;
  const counted = (total, word) => `${total} ${word}${total === 1 ? "" : "s"}`;
  const lines = [`${plainText(name)}: ${counted(count("problem"), "problem")}, ${counted(count("note"), "note")}`];
  for (const level of ["problem", "note"]) {
    for (const finding of findings.filter((entry) => entry.level === level)) {
      lines.push(`  ${level === "problem" ? "Problem" : "Note"} (${finding.area}): ${finding.text}`);
      if (finding.detail) lines.push(`    The app's own words: ${finding.detail}`);
    }
  }
  return lines;
}
