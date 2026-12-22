import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import { inFrame, isMirroredFrame, relaxedArm } from "../../src/wave";
import { installProgressEvent, placeholderVrm } from "./addon-rig";

const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

export function asVrm0(bytes: Uint8Array): Uint8Array {
  const source = Buffer.from(bytes);
  const jsonLength = source.readUInt32LE(HEADER_BYTES);
  const jsonStart = HEADER_BYTES + CHUNK_HEADER_BYTES;
  const json = JSON.parse(source.toString("utf8", jsonStart, jsonStart + jsonLength));
  const binary = Buffer.from(source.subarray(jsonStart + jsonLength + CHUNK_HEADER_BYTES));
  for (const node of json.nodes) {
    if (node.translation) node.translation = [-node.translation[0], node.translation[1], -node.translation[2]];
  }
  const turned = new Set<number>(json.meshes.flatMap((mesh: { primitives: { attributes: Record<string, number> }[] }) => mesh.primitives.flatMap((primitive) => [primitive.attributes.POSITION, primitive.attributes.NORMAL])));
  for (const index of turned) {
    const accessor = json.accessors[index];
    const view = json.bufferViews[accessor.bufferView];
    for (let vertex = 0; vertex < accessor.count; vertex += 1) {
      const at = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + vertex * (view.byteStride ?? 12);
      binary.writeFloatLE(-binary.readFloatLE(at), at);
      binary.writeFloatLE(-binary.readFloatLE(at + 8), at + 8);
    }
    if (accessor.min) {
      const [min, max] = [accessor.min, accessor.max];
      accessor.min = [-max[0], min[1], -max[2]];
      accessor.max = [-min[0], max[1], -min[2]];
    }
  }
  const bones = json.extensions.VRMC_vrm.humanoid.humanBones as Record<string, { node: number }>;
  json.extensionsUsed = ["VRM"];
  json.extensions = {
    VRM: {
      specVersion: "0.0",
      meta: { title: "VRM 0 placeholder" },
      humanoid: { humanBones: Object.entries(bones).map(([bone, { node }]) => ({ bone, node })) },
      blendShapeMaster: { blendShapeGroups: [] },
      secondaryAnimation: { boneGroups: [], colliderGroups: [] },
      materialProperties: [],
    },
  };
  const text = Buffer.from(JSON.stringify(json), "utf8");
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.from(source.subarray(0, jsonStart));
  head.writeUInt32LE(padded.length, HEADER_BYTES);
  const binaryHead = source.subarray(jsonStart + jsonLength, jsonStart + jsonLength + CHUNK_HEADER_BYTES);
  const out = Buffer.concat([head, padded, binaryHead, binary]);
  out.writeUInt32LE(out.length, 8);
  return new Uint8Array(out);
}

export function relax(vrm: VRM): void {
  const mirrored = isMirroredFrame(vrm.humanoid.getNormalizedBoneNode("rightLowerArm")!.position.x);
  for (const side of ["left", "right"] as const) {
    const arm = relaxedArm(side);
    for (const [bone, angles] of [[`${side}UpperArm`, arm.upper], [`${side}LowerArm`, arm.lower]] as const) {
      const local = inFrame(angles, mirrored);
      vrm.humanoid.getNormalizedBoneNode(bone)!.rotation.set(local.x, local.y, local.z);
    }
  }
}

export async function loadPlaceholder(version: 0 | 1): Promise<VRM> {
  installProgressEvent();
  const made = await placeholderVrm();
  const bytes = version === 0 ? asVrm0(made) : made;
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const gltf = await new Promise<{ userData: Record<string, unknown> }>((resolve, reject) => loader.parse(copy, "", resolve, reject));
  const vrm = gltf.userData.vrm as VRM;
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.updateMatrixWorld(true);
  return vrm;
}
