import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "vite";
import { DistLeakError, UnsafeOutDirError, assertSafeOutDir, distGuard, findLeaks } from "../build/dist-guard";
import { resolveLocalFile } from "../build/dev-local";
import { BUNDLED_AVATARS } from "../build/bundled-avatars";
import { BUNDLED_ANIMATIONS } from "../build/bundled-animations";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = join(REPO_ROOT, "public");
const ENV_CANARY = "ENVCANARY456xyz-long-enough";
const FILE_CANARY = "FILECANARY123xyz-long-enough";
const BUILD_TIMEOUT_MS = 120_000;

let scratch = "";

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "artybox-guard-"));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
  delete process.env.VITE_ARTY_API_KEY;
});

function put(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function everyFile(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...everyFile(path));
    else found.push(path);
  }
  return found;
}

function dumpOf(directory: string): string {
  return everyFile(directory).map((file) => `${file}\n${readFileSync(file).toString("latin1")}`).join("\n");
}

function miniProject(script: string): string {
  const root = join(scratch, "mini");
  put(join(root, "index.html"), `<!doctype html><script type="module" src="/main.js"></script>`);
  put(join(root, "main.js"), script);
  put(join(root, "public", "keep.txt"), "public file");
  put(join(root, "config.local.json"), JSON.stringify({ baseUrl: "http://x", apiKey: FILE_CANARY }));
  put(join(root, "local-assets", "models", "a.vrm"), Buffer.from("glTF fake vrm"));
  put(join(root, "local-assets", "clips", "idle.vrma"), Buffer.from("glTF fake vrma"));
  return root;
}

const buildMini = (root: string, outDir = join(root, "dist"), emptyOutDir?: boolean, extra: { write?: boolean } = {}) =>
  build({ root, configFile: false, logLevel: "silent", plugins: [distGuard()], build: { outDir, emptyOutDir, ...extra } });

describe("findLeaks", () => {
  it("reports a model file, the local config and a configured key", () => {
    put(join(scratch, "x", "a.vrm"), "model");
    put(join(scratch, "config.local.json"), "{}");
    put(join(scratch, "assets", "index.js"), `const k="${ENV_CANARY}"`);
    const problems = findLeaks(scratch, [ENV_CANARY]).map((leak) => leak.problem).join("\n");
    expect(problems).toMatch(/a\.vrm/);
    expect(problems).toMatch(/config\.local\.json/);
    expect(problems).toMatch(/configured API key/);
  });

  it("reports a value shaped like a bearer token", () => {
    put(join(scratch, "app.js"), `fetch(u,{headers:{Authorization:"Bearer abcdefghijklmnopqrstuvwxyz0123"}})`);
    expect(findLeaks(scratch, [])).toHaveLength(1);
  });

  it("passes a clean directory and ignores the placeholder key", () => {
    put(join(scratch, "app.js"), "Bearer ${key} replace-me");
    expect(findLeaks(scratch, ["replace-me", ""])).toEqual([]);
  });

  it("does not flag a short key that is also an ordinary word", () => {
    put(join(scratch, "app.js"), `const model = "arty";`);
    expect(findLeaks(scratch, ["arty"])).toEqual([]);
  });

  it("still flags a long key", () => {
    put(join(scratch, "app.js"), `const k = "${ENV_CANARY}";`);
    expect(findLeaks(scratch, [ENV_CANARY])).toHaveLength(1);
  });

  it("passes the bundled default characters at their pinned paths", () => {
    for (const avatar of BUNDLED_AVATARS) put(join(scratch, avatar.path), readFileSync(join(PUBLIC_DIR, avatar.path)));
    expect(findLeaks(scratch, [])).toEqual([]);
  });

  it("passes the starter pack at its pinned paths", () => {
    for (const clip of BUNDLED_ANIMATIONS) put(join(scratch, clip.path), readFileSync(join(PUBLIC_DIR, clip.path)));
    expect(findLeaks(scratch, [])).toEqual([]);
  });

  it("flags a pinned clip path that holds any other clip, and a pack clip copied elsewhere", () => {
    put(join(scratch, BUNDLED_ANIMATIONS[0].path), readFileSync(join(PUBLIC_DIR, BUNDLED_ANIMATIONS[1].path)));
    put(join(scratch, "clips", "idle.vrma"), readFileSync(join(PUBLIC_DIR, BUNDLED_ANIMATIONS[0].path)));
    expect(findLeaks(scratch, []).map((leak) => leak.problem).sort()).toEqual([
      expect.stringContaining(BUNDLED_ANIMATIONS[0].path.split("/")[1]),
      expect.stringContaining("idle.vrma"),
    ]);
  });

  it("flags a pinned path that holds any other character", () => {
    put(join(scratch, BUNDLED_AVATARS[0].path), readFileSync(join(PUBLIC_DIR, BUNDLED_AVATARS[1].path)));
    expect(findLeaks(scratch, []).map((leak) => leak.problem).join("\n")).toMatch(/default\.vrm/);
  });

  it("flags a bundled default copied to another path", () => {
    put(join(scratch, "characters", "default.vrm"), readFileSync(join(PUBLIC_DIR, BUNDLED_AVATARS[1].path)));
    expect(findLeaks(scratch, [])).toHaveLength(1);
  });
});

describe("assertSafeOutDir", () => {
  const root = "/proj";
  it("accepts a fresh dist inside the project", () => {
    expect(() => assertSafeOutDir(root, "/proj/dist", "/proj/public")).not.toThrow();
  });

  it.each([
    ["the project root", "/proj"],
    ["outside the project", "/site"],
    ["a sibling folder", "/proj/../site"],
    ["the public directory", "/proj/public"],
    ["inside the public directory", "/proj/public/out"],
    ["the source directory", "/proj/src"],
    ["the local assets directory", "/proj/local-assets"],
  ])("refuses %s", (_label, outDir) => {
    expect(() => assertSafeOutDir(root, outDir, "/proj/public")).toThrow(UnsafeOutDirError);
  });
});

describe("assertSafeOutDir with symbolic links", () => {
  it("refuses a dist that is a link to a folder outside the project", () => {
    const root = join(scratch, "project");
    const outside = join(scratch, "outside");
    mkdirSync(root, { recursive: true });
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, join(root, "dist"));
    expect(() => assertSafeOutDir(root, join(root, "dist"), join(root, "public"))).toThrow(UnsafeOutDirError);
  });

  it("refuses a new folder below a link that leaves the project", () => {
    const root = join(scratch, "project");
    const outside = join(scratch, "outside");
    mkdirSync(root, { recursive: true });
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, join(root, "out"));
    expect(() => assertSafeOutDir(root, join(root, "out", "fresh"), join(root, "public"))).toThrow(UnsafeOutDirError);
  });

  it("accepts a plain dist when the project itself sits behind a link", () => {
    const real = join(scratch, "real");
    mkdirSync(real, { recursive: true });
    const linked = join(scratch, "linked");
    symlinkSync(real, linked);
    expect(() => assertSafeOutDir(linked, join(linked, "dist"), join(linked, "public"))).not.toThrow();
  });
});

describe("the gitignore", () => {
  it("still ignores the earlier public locations of the local files", () => {
    const lines = readFileSync(join(REPO_ROOT, ".gitignore"), "utf8").split("\n");
    expect(lines).toContain("public/config.local.json");
    expect(lines).toContain("public/local-assets/");
    expect(lines).toContain("/config.local.json");
    expect(lines).toContain("/local-assets/");
  });
});

describe("resolveLocalFile", () => {
  it("serves the local config and files under local-assets", () => {
    expect(resolveLocalFile("/proj", "/config.local.json")).toBe("/proj/config.local.json");
    expect(resolveLocalFile("/proj", "/local-assets/models/a.vrm?x=1")).toBe("/proj/local-assets/models/a.vrm");
  });

  it("refuses traversal and other files", () => {
    expect(resolveLocalFile("/proj", "/local-assets/../package.json")).toBeNull();
    expect(resolveLocalFile("/proj", "/local-assets/%2e%2e/package.json")).toBeNull();
    expect(resolveLocalFile("/proj", "/package.json")).toBeNull();
  });
});

describe("distGuard in a build", () => {
  it(
    "never copies the local config, models or clips and keeps the env key out",
    async () => {
      process.env.VITE_ARTY_API_KEY = ENV_CANARY;
      const root = miniProject(`console.log(import.meta.env.VITE_ARTY_BASE_URL)`);
      await buildMini(root);
      const dist = join(root, "dist");
      const dump = dumpOf(dist);
      expect(dump).not.toContain(ENV_CANARY);
      expect(dump).not.toContain(FILE_CANARY);
      expect(everyFile(dist).some((file) => /\.vrma?$/.test(file) || file.endsWith("config.local.json"))).toBe(false);
      expect(existsSync(join(root, "local-assets", "models", "a.vrm"))).toBe(true);
      expect(existsSync(join(root, "config.local.json"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "fails the build when the key would be inlined and leaves nothing leaky in dist",
    async () => {
      process.env.VITE_ARTY_API_KEY = ENV_CANARY;
      const root = miniProject(`console.log(import.meta.env)`);
      await expect(buildMini(root)).rejects.toThrow(DistLeakError);
      expect(dumpOf(join(root, "dist"))).not.toContain(ENV_CANARY);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "fails the build and removes a VRM that sits in public",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(root, "public", "extra", "b.vrm"), "m");
      await expect(buildMini(root)).rejects.toThrow(/b\.vrm/);
      expect(existsSync(join(root, "dist", "extra", "b.vrm"))).toBe(false);
      expect(existsSync(join(root, "public", "extra", "b.vrm"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "copies the bundled default characters from public",
    async () => {
      const root = miniProject(`console.log(1)`);
      for (const avatar of BUNDLED_AVATARS) put(join(root, "public", avatar.path), readFileSync(join(PUBLIC_DIR, avatar.path)));
      await buildMini(root);
      for (const avatar of BUNDLED_AVATARS) expect(readFileSync(join(root, "dist", avatar.path)).equals(readFileSync(join(PUBLIC_DIR, avatar.path)))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "fails the build when a pinned path in public holds another character",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(root, "public", BUNDLED_AVATARS[1].path), "someone else's model");
      await expect(buildMini(root)).rejects.toThrow(/placeholder\.vrm/);
      expect(existsSync(join(root, "dist", BUNDLED_AVATARS[1].path))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "fails the build when a clip sits in public",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(root, "public", "clips", "idle.vrma"), "m");
      await expect(buildMini(root)).rejects.toThrow(/idle\.vrma/);
      expect(existsSync(join(root, "dist", "clips", "idle.vrma"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "never deletes a file it did not write when the output folder is not emptied",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(root, "deploy", "characters", "mine.vrm"), "paid model");
      put(join(root, "deploy", "config.local.json"), "{}");
      await expect(buildMini(root, join(root, "deploy"), false)).rejects.toThrow(/mine\.vrm/);
      expect(readFileSync(join(root, "deploy", "characters", "mine.vrm"), "utf8")).toBe("paid model");
      expect(existsSync(join(root, "deploy", "config.local.json"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "keeps a user file when Vite did not empty an outDir spelled through a link to the project",
    async () => {
      const root = miniProject(`console.log(1)`);
      const linked = join(scratch, "linked");
      symlinkSync(root, linked);
      put(join(root, "deploy", "notes.txt"), "mine");
      put(join(root, "deploy", "characters", "mine.vrm"), "paid model");
      await expect(buildMini(realpathSync(root), join(linked, "deploy"))).rejects.toThrow(/mine\.vrm/);
      expect(readFileSync(join(root, "deploy", "characters", "mine.vrm"), "utf8")).toBe("paid model");
      expect(readFileSync(join(root, "deploy", "notes.txt"), "utf8")).toBe("mine");
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "keeps a file already in dist when the build writes nothing",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(root, "dist", "characters", "mine.vrm"), "paid model");
      await expect(buildMini(root, join(root, "dist"), undefined, { write: false })).rejects.toThrow(/mine\.vrm/);
      expect(readFileSync(join(root, "dist", "characters", "mine.vrm"), "utf8")).toBe("paid model");
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "ignores everything inside a .git folder in dist and keeps it",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(root, "dist", ".git", "stash.vrm"), "paid model");
      await buildMini(root);
      expect(readFileSync(join(root, "dist", ".git", "stash.vrm"), "utf8")).toBe("paid model");
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "removes a leaking file it emitted itself but not a leftover with the same kind of leak",
    async () => {
      process.env.VITE_ARTY_API_KEY = ENV_CANARY;
      const root = miniProject(`console.log(import.meta.env)`);
      put(join(root, "deploy", "old.vrm"), "paid model");
      await expect(buildMini(root, join(root, "deploy"), false)).rejects.toThrow(DistLeakError);
      expect(dumpOf(join(root, "deploy"))).not.toContain(ENV_CANARY);
      expect(existsSync(join(root, "deploy", "old.vrm"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "names every file it refuses to ship",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(root, "deploy", "a.vrm"), "m");
      put(join(root, "deploy", "b.vrma"), "m");
      await expect(buildMini(root, join(root, "deploy"), false)).rejects.toThrow(/a\.vrm[\s\S]*b\.vrma/);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "refuses a dist link to a folder outside the project and empties nothing there",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(scratch, "outside", "precious.txt"), "keep");
      symlinkSync(join(scratch, "outside"), join(root, "dist"));
      await expect(buildMini(root)).rejects.toThrow(UnsafeOutDirError);
      expect(readFileSync(join(scratch, "outside", "precious.txt"), "utf8")).toBe("keep");
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "refuses an outDir outside the project and touches nothing there",
    async () => {
      const root = miniProject(`console.log(1)`);
      put(join(scratch, "site", "local-assets", "keep.txt"), "deploy asset");
      put(join(scratch, "site", "config.local.json"), "{}");
      await expect(buildMini(root, "../site")).rejects.toThrow(UnsafeOutDirError);
      expect(readFileSync(join(scratch, "site", "local-assets", "keep.txt"), "utf8")).toBe("deploy asset");
      expect(existsSync(join(scratch, "site", "config.local.json"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "refuses outDir public and leaves the public files and the source VRMs alone",
    async () => {
      const root = miniProject(`console.log(1)`);
      await expect(buildMini(root, join(root, "public"))).rejects.toThrow(UnsafeOutDirError);
      expect(readFileSync(join(root, "public", "keep.txt"), "utf8")).toBe("public file");
      expect(existsSync(join(root, "local-assets", "models", "a.vrm"))).toBe(true);
      expect(existsSync(join(root, "config.local.json"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("the real app build", () => {
  it(
    "ships no env key, no local config and no model or clip but the bundled ones",
    async () => {
      process.env.VITE_ARTY_API_KEY = ENV_CANARY;
      const outDir = join(REPO_ROOT, ".test-dist");
      try {
        await build({ root: REPO_ROOT, logLevel: "silent", build: { outDir, emptyOutDir: true } });
        expect(dumpOf(outDir)).not.toContain(ENV_CANARY);
        expect(everyFile(outDir).some((file) => file.endsWith("config.local.json"))).toBe(false);
        const models = everyFile(outDir).filter((file) => /\.vrma?$/i.test(file)).map((file) => relative(outDir, file).split(sep).join("/"));
        expect(models.sort()).toEqual([...BUNDLED_AVATARS, ...BUNDLED_ANIMATIONS].map((pinned) => pinned.path).sort());
      } finally {
        rmSync(outDir, { recursive: true, force: true });
      }
    },
    BUILD_TIMEOUT_MS,
  );
});
