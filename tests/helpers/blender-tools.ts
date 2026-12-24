import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packTestGlb } from "./glb";
import { buildTestFigureVrm, changedModel, readGlb, type Json } from "./made-models";

const ROOT = join(import.meta.dirname, "..", "..");
const LONGEST_RUN_MS = 100_000;
export const TOOLS = join(ROOT, "tools", "blender");
export const DEFAULT_CHARACTER = join(ROOT, "public", "avatars", "default.vrm");
export const TOOL_NAMES = ["check.py", "lighter.py", "outfit.py"] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolRun {
  text: string;
  errors: string;
  status: number | null;
}

const works = (command: string): boolean => spawnSync(command, ["--version"], { timeout: LONGEST_RUN_MS }).status === 0;

export const python = ["python3", "python"].find(works);
export const hasBlender = works("blender");

function finished(command: string, args: string[]): ToolRun {
  const run = spawnSync(command, args, { encoding: "utf8", timeout: LONGEST_RUN_MS });
  return { text: run.stdout, errors: run.stderr, status: run.status };
}

export function runTool(tool: ToolName, ...args: string[]): ToolRun {
  return finished(python!, ["-B", join(TOOLS, tool), ...args]);
}

export function runPython(code: string, ...args: string[]): ToolRun {
  return finished(python!, ["-B", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(TOOLS)})\n${code}`, ...args]);
}

export function runBlender(script: string, ...args: string[]): ToolRun {
  return finished("blender", ["--background", "--factory-startup", "--python", script, "--", ...args]);
}

export function runBlenderAfter(code: string, script: string, ...args: string[]): ToolRun {
  return finished("blender", ["--background", "--factory-startup", "--python-expr", code, "--python", script, "--", ...args]);
}

function withSmallDisk(place: string, kilobytes: number, command: string[]): ToolRun {
  return finished("unshare", ["--map-root-user", "--mount", "sh", "-c", `mount -t tmpfs -o size=${kilobytes}k none "$1" && export TMPDIR="$1" && shift && exec "$@"`, "sh", place, ...command]);
}

export const canMountSmallDisk = process.platform === "linux" && withSmallDisk("/mnt", 20, ["true"]).status === 0;

export function runBlenderWithSmallDisk(place: string, kilobytes: number, script: string, ...args: string[]): ToolRun {
  return withSmallDisk(place, kilobytes, ["blender", "--background", "--factory-startup", "--python", script, "--", ...args]);
}

export class WorkFolder {
  readonly path = mkdtempSync(join(tmpdir(), "artybox-blender-"));

  at(name: string): string {
    return join(this.path, name);
  }

  put(name: string, bytes: Uint8Array | string): string {
    writeFileSync(this.at(name), bytes);
    return this.at(name);
  }

  bytes(name: string): Uint8Array {
    return new Uint8Array(readFileSync(this.at(name)));
  }

  model(name: string): { json: Json; binary: Uint8Array } {
    return readGlb(this.bytes(name));
  }

  removeFile(name: string): void {
    rmSync(this.at(name));
  }

  remove(): void {
    rmSync(this.path, { recursive: true, force: true });
  }
}

export function figureWith(change: (json: Json) => void): Uint8Array {
  return changedModel(buildTestFigureVrm(), change);
}

export function withMoreData(bytes: Uint8Array, change: (json: Json, add: (data: Uint8Array) => number) => void): Uint8Array {
  const { json, binary } = readGlb(bytes);
  let data = Buffer.from(binary);
  change(json, (more) => {
    json.bufferViews.push({ buffer: 0, byteOffset: data.length, byteLength: more.length });
    data = Buffer.concat([data, more, Buffer.alloc((4 - (more.length % 4)) % 4)]);
    return json.bufferViews.length - 1;
  });
  json.buffers = [{ byteLength: data.length }];
  return new Uint8Array(packTestGlb(json, new Uint8Array(data)));
}

export function vrm1(json: Json): Json {
  return json.extensions.VRMC_vrm;
}

export function asOldVrm(json: Json, meta: Json = { title: "Old", author: "ArtyBox", licenseName: "CC0", allowedUserName: "Everyone" }): void {
  json.extensions.VRM = {
    meta,
    humanoid: { humanBones: Object.entries(vrm1(json).humanoid.humanBones as Json).map(([bone, entry]) => ({ bone, node: entry.node })) },
  };
  delete json.extensions.VRMC_vrm;
  json.extensionsUsed = ["VRM"];
}

export function turnedRound(json: Json): void {
  json.nodes.push({ name: "Turned", rotation: [0, 1, 0, 0], children: json.scenes[0].nodes });
  json.scenes[0].nodes = [json.nodes.length - 1];
}
