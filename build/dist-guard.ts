import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { loadEnv, type Plugin } from "vite";
import { BUNDLED_ANIMATIONS } from "./bundled-animations.ts";
import { BUNDLED_AVATARS } from "./bundled-avatars.ts";

export const KEY_ENV_NAME = "VITE_ARTY_API_KEY";
export const LOCAL_CONFIG_FILE = "config.local.json";
export const MIN_CHECKED_KEY_LENGTH = 16;
const PROTECTED_ROOT_DIRS = ["src", "build", "tests", "scripts", "docs", "local-assets", "node_modules", ".git"];
const PLACEHOLDER_KEYS = new Set(["", "replace-me"]);
const KEY_SHAPES = [/\bsk-[A-Za-z0-9_-]{20,}/, /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/];
const MODEL_EXTENSION = /\.vrma?$/i;
const SKIPPED_DIRECTORY = ".git";
const BUNDLED_MODEL_FILES = [...BUNDLED_AVATARS, ...BUNDLED_ANIMATIONS];

export class DistLeakError extends Error {
  constructor(readonly problems: string[]) {
    super(`dist guard failed, nothing may ship from this build:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "DistLeakError";
  }
}

export class UnsafeOutDirError extends Error {
  constructor(outDir: string, reason: string) {
    super(`dist guard refuses outDir ${outDir}: ${reason}`);
    this.name = "UnsafeOutDirError";
  }
}

function isInside(parent: string, child: string): boolean {
  return child.startsWith(parent + sep);
}

function resolveThroughLinks(path: string): string {
  const absolute = resolve(path);
  if (existsSync(absolute)) return realpathSync(absolute);
  const parent = dirname(absolute);
  if (parent === absolute) return absolute;
  return join(resolveThroughLinks(parent), relative(parent, absolute));
}

export function assertSafeOutDir(root: string, outDir: string, publicDir: string): void {
  const base = resolveThroughLinks(root);
  const target = resolveThroughLinks(outDir);
  if (target === base) throw new UnsafeOutDirError(target, "it is the project root");
  if (!isInside(base, target)) throw new UnsafeOutDirError(target, "it is outside the project");
  const pub = publicDir ? resolveThroughLinks(publicDir) : "";
  if (pub && (target === pub || isInside(pub, target) || isInside(target, pub))) throw new UnsafeOutDirError(target, "it overlaps the public directory");
  for (const name of PROTECTED_ROOT_DIRS) {
    const protectedDir = join(base, name);
    if (target === protectedDir || isInside(protectedDir, target) || isInside(target, protectedDir)) {
      throw new UnsafeOutDirError(target, `it overlaps ${name}/`);
    }
  }
}

function listFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && entry.name === SKIPPED_DIRECTORY) continue;
    if (entry.isDirectory()) found.push(...listFiles(path));
    else found.push(path);
  }
  return found;
}

function isBundledModelFile(name: string, bytes: Buffer): boolean {
  const pinned = BUNDLED_MODEL_FILES.find((bundled) => bundled.path === name.split(sep).join("/"));
  return pinned !== undefined && createHash("sha256").update(bytes).digest("hex") === pinned.sha256;
}

export interface Leak {
  file: string;
  problem: string;
}

export function findLeaks(outDir: string, secrets: readonly string[]): Leak[] {
  const leaks: Leak[] = [];
  const checked = secrets.filter((secret) => !PLACEHOLDER_KEYS.has(secret) && secret.length >= MIN_CHECKED_KEY_LENGTH);
  for (const file of listFiles(outDir)) {
    const name = relative(outDir, file);
    const bytes = readFileSync(file);
    if (MODEL_EXTENSION.test(file) && !isBundledModelFile(name, bytes)) leaks.push({ file, problem: `${name} is a character or animation file` });
    if (name === LOCAL_CONFIG_FILE) leaks.push({ file, problem: `${name} must not be published` });
    const text = bytes.toString("latin1");
    for (const secret of checked) if (text.includes(secret)) leaks.push({ file, problem: `${name} contains the configured API key` });
    for (const shape of KEY_SHAPES) if (shape.test(text)) leaks.push({ file, problem: `${name} contains a value shaped like an API key` });
  }
  return leaks;
}

export function configuredSecrets(root: string, mode: string): string[] {
  const secrets: string[] = [];
  const envKey = loadEnv(mode, root, "VITE_")[KEY_ENV_NAME];
  if (envKey) secrets.push(envKey);
  const localFile = join(root, LOCAL_CONFIG_FILE);
  if (existsSync(localFile)) {
    try {
      const apiKey = (JSON.parse(readFileSync(localFile, "utf8")) as { apiKey?: unknown }).apiKey;
      if (typeof apiKey === "string" && apiKey.trim()) secrets.push(apiKey.trim());
    } catch (error) {
      throw new DistLeakError([`${LOCAL_CONFIG_FILE} could not be read to check for the key: ${(error as Error).message}`]);
    }
  }
  return secrets;
}

function publicFilesCopiedTo(publicDir: string, outDir: string): string[] {
  return listFiles(publicDir).map((file) => join(outDir, relative(publicDir, file)));
}

export function distGuard(): Plugin {
  let root = "";
  let outDir = "";
  let mode = "production";
  let publicDir = "";
  let copiesPublicFiles = false;
  const emitted = new Set<string>();
  return {
    name: "artybox-dist-guard",
    apply: "build",
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
      mode = config.mode;
      publicDir = config.publicDir;
      copiesPublicFiles = config.build.write && config.build.copyPublicDir !== false && publicDir !== "";
      assertSafeOutDir(root, outDir, config.publicDir);
    },
    writeBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) emitted.add(join(outDir, name));
    },
    closeBundle() {
      const leaks = findLeaks(outDir, configuredSecrets(root, mode));
      if (leaks.length === 0) return;
      if (copiesPublicFiles) for (const file of publicFilesCopiedTo(publicDir, outDir)) emitted.add(file);
      const problems = leaks.map((leak) => {
        if (!emitted.has(leak.file)) return `${leak.problem} (not written by this build, left in place, remove it yourself)`;
        rmSync(leak.file, { force: true });
        return leak.problem;
      });
      throw new DistLeakError(problems);
    },
  };
}
