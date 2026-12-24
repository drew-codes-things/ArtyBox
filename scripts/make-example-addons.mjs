import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { ACCESSORIES, accessoryFile, buildAccessoryGlb } from "./accessories.mjs";
import { BufferBuilder, FLOAT, packGlb } from "./glb-pack.mjs";

const OUTPUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "examples", "addons");
const ARM_DOWN_ANGLE = 1.3;
const ARM_FORWARD_TILT = -0.08;
const ELBOW_SOFTNESS = 0.25;
const WAVE_UPPER_ARM_Z = -0.55;
const WAVE_UPPER_ARM_FORWARD = 0.2;
const WAVE_FOREARM_UPRIGHT = -Math.PI / 2;
const WAVE_SWING = 0.35;
const WAVE_SWINGS = 2;
const WAVE_SECONDS = 2.2;
const WAVE_SAMPLES = 45;

function plateau(progress) {
  return Math.min(1, 2.2 * Math.sin(Math.PI * progress));
}

function mix(from, to, amount) {
  return { x: from.x + (to.x - from.x) * amount, y: from.y + (to.y - from.y) * amount, z: from.z + (to.z - from.z) * amount };
}

function wavePose(progress) {
  const raised = plateau(progress);
  const swing = Math.sin(progress * Math.PI * 2 * WAVE_SWINGS) * WAVE_SWING;
  return {
    upper: mix({ x: ARM_FORWARD_TILT, y: 0, z: ARM_DOWN_ANGLE }, { x: WAVE_UPPER_ARM_FORWARD, y: 0, z: WAVE_UPPER_ARM_Z }, raised),
    lower: mix({ x: 0, y: ELBOW_SOFTNESS, z: 0 }, { x: 0, y: 0, z: WAVE_FOREARM_UPRIGHT - WAVE_UPPER_ARM_Z + swing }, raised),
  };
}

function quaternionOf(angles) {
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(angles.x, angles.y, angles.z, "XYZ"));
  return [quaternion.x, quaternion.y, quaternion.z, quaternion.w];
}

export function buildWaveVrma() {
  const builder = new BufferBuilder();
  const times = new Float32Array(WAVE_SAMPLES);
  const rightUpper = new Float32Array(WAVE_SAMPLES * 4);
  const rightLower = new Float32Array(WAVE_SAMPLES * 4);
  const leftUpper = new Float32Array(WAVE_SAMPLES * 4);
  for (let sample = 0; sample < WAVE_SAMPLES; sample += 1) {
    const progress = sample / (WAVE_SAMPLES - 1);
    const pose = wavePose(progress);
    times[sample] = progress * WAVE_SECONDS;
    rightUpper.set(quaternionOf(pose.upper), sample * 4);
    rightLower.set(quaternionOf(pose.lower), sample * 4);
    leftUpper.set(quaternionOf({ x: ARM_FORWARD_TILT, y: 0, z: -ARM_DOWN_ANGLE }), sample * 4);
  }
  const timeAccessor = builder.accessor(builder.add(times), FLOAT, WAVE_SAMPLES, "SCALAR", { min: [0], max: [WAVE_SECONDS] });
  const outputs = [rightUpper, rightLower, leftUpper].map((values) => builder.accessor(builder.add(values), FLOAT, WAVE_SAMPLES, "VEC4"));
  const binary = builder.binary();
  const bones = ["hips", "rightUpperArm", "rightLowerArm", "leftUpperArm"];
  const channelNodes = [1, 2, 3];
  return packGlb(
    {
      asset: { version: "2.0", generator: "artybox make-example-addons" },
      extensionsUsed: ["VRMC_vrm_animation"],
      extensions: {
        VRMC_vrm_animation: {
          specVersion: "1.0",
          humanoid: { humanBones: Object.fromEntries(bones.map((bone, index) => [bone, { node: index }])) },
        },
      },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [
        { name: "hips", children: [1, 3] },
        { name: "rightUpperArm", children: [2] },
        { name: "rightLowerArm" },
        { name: "leftUpperArm" },
      ],
      animations: [
        {
          name: "wave",
          samplers: outputs.map((output) => ({ input: timeAccessor, output, interpolation: "LINEAR" })),
          channels: channelNodes.map((node, index) => ({ sampler: index, target: { node, path: "rotation" } })),
        },
      ],
      buffers: [{ byteLength: binary.length }],
      bufferViews: builder.views,
      accessors: builder.accessors,
    },
    binary,
  );
}

function write(relativePath, bytes) {
  const target = join(OUTPUT_DIR, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
  console.log(`wrote ${relativePath} (${bytes.length} bytes)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const accessory of ACCESSORIES) write(accessoryFile(accessory), buildAccessoryGlb(accessory.id));
  write("Animations/wave.vrma", buildWaveVrma());
}
