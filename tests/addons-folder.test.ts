import { describe, expect, it } from "vitest";
import { ADDON_LIMITS } from "../src/addons/format";
import {
  filesFromInput,
  forgetFolder,
  rememberedHandle,
  folderChoiceProblem,
  NO_FOLDER_CHOICE_REASON,
  rememberFolder,
  supportsDirectoryPicker,
  unreadableNotice,
  walkDirectory,
  type DirectoryHandleLike,
  type HandleStore,
} from "../src/addons/folder";

function fileHandle(name: string, size = 4): { kind: "file"; name: string; getFile(): Promise<File> } {
  return { kind: "file", name, getFile: async () => new File([new Uint8Array(size)], name) };
}

function directory(name: string, children: Array<ReturnType<typeof fileHandle> | DirectoryHandleLike>): DirectoryHandleLike {
  return {
    kind: "directory",
    name,
    async *values() {
      for (const child of children) yield child;
    },
  };
}

function inputFile(relativePath: string, size = 3): File {
  const file = new File([new Uint8Array(size)], relativePath.split("/").pop()!);
  Object.defineProperty(file, "webkitRelativePath", { value: relativePath });
  return file;
}

describe("filesFromInput", () => {
  it("drops the chosen folder name so paths are relative to the folder", () => {
    const files = filesFromInput([inputFile("MyAddons/Avatars/a.vrm"), inputFile("MyAddons/artybox-addons.json")]);
    expect(files.map((file) => file.path)).toEqual(["Avatars/a.vrm", "artybox-addons.json"]);
  });

  it("keeps only the file count the cap allows", () => {
    const many = Array.from({ length: ADDON_LIMITS.maxFilesScanned + 10 }, (_, index) => inputFile(`F/Items/i${index}.glb`));
    expect(filesFromInput(many)).toHaveLength(ADDON_LIMITS.maxFilesScanned);
  });

  it("returns a readable blob", async () => {
    const [file] = filesFromInput([inputFile("F/a.vrm", 7)]);
    expect(file.size).toBe(7);
    expect((await file.blob()).size).toBe(7);
  });
});

describe("walkDirectory", () => {
  it("lists files recursively with relative paths", async () => {
    const root = directory("root", [fileHandle("artybox-addons.json"), directory("Avatars", [fileHandle("a.vrm", 9)])]);
    const { files } = await walkDirectory(root);
    expect(files.map((file) => file.path)).toEqual(["artybox-addons.json", "Avatars/a.vrm"]);
    expect(files[1].size).toBe(9);
  });

  it("stops at the depth and file caps instead of running away", async () => {
    let deep: DirectoryHandleLike = directory("d", [fileHandle("deep.vrm")]);
    for (let level = 0; level < ADDON_LIMITS.maxFolderDepth + 3; level += 1) deep = directory(`l${level}`, [deep]);
    expect((await walkDirectory(deep)).files).toEqual([]);
    const flat = directory("flat", Array.from({ length: ADDON_LIMITS.maxFilesScanned + 20 }, (_, index) => fileHandle(`f${index}.glb`, 1)));
    expect((await walkDirectory(flat)).files).toHaveLength(ADDON_LIMITS.maxFilesScanned);
  });

  it("carries on past an entry it cannot read and reports it with the reason", async () => {
    const broken = { kind: "file" as const, name: "locked.vrm", getFile: async () => Promise.reject(new Error("denied")) };
    const nested = directory("Avatars", [{ kind: "file" as const, name: "Sample.vrm", getFile: async () => Promise.reject(new TypeError("Failed to fetch")) }]);
    const walk = await walkDirectory(directory("root", [broken, fileHandle("ok.vrm"), nested]));
    expect(walk.files.map((file) => file.path)).toEqual(["ok.vrm"]);
    expect(walk.unreadable).toEqual([
      { path: "locked.vrm", reason: "denied" },
      { path: "Avatars/Sample.vrm", reason: "Failed to fetch" },
    ]);
  });

  it("strips bidi controls, control characters and newlines and caps the reason", () => {
    const notice = unreadableNotice([{ path: "evil\u202Egpj.vrm", reason: "line\nbreak\u0007 \u2066x\u2069" }]);
    expect(notice).toBe("Couldn't read evilgpj.vrm: linebreak x");
    const long = unreadableNotice([{ path: "a.vrm", reason: "z".repeat(100000) }]);
    expect(long.length).toBeLessThan(260);
    expect(long.endsWith("...")).toBe(true);
  });

  it("also removes zero-width characters, marks, joiners and the byte order mark", () => {
    const notice = unreadableNotice([{ path: "a\u200Bb\u200Fc\u2060d\uFEFF.vrm", reason: "x\u200Dy" }]);
    expect(notice).toBe("Couldn't read abcd.vrm: xy");
  });

  it("counts unreadable files toward the scan cap", async () => {
    const broken = Array.from({ length: ADDON_LIMITS.maxFilesScanned + 500 }, (_, index) => ({ kind: "file" as const, name: `b${index}.vrm`, getFile: async () => Promise.reject(new Error("denied")) }));
    const walk = await walkDirectory(directory("root", broken));
    expect(walk.unreadable).toHaveLength(ADDON_LIMITS.maxFilesScanned);
  });

  it("words the notice per file and caps how many it lists", () => {
    expect(unreadableNotice([{ path: "Avatars/Sample.vrm", reason: "Failed to fetch" }])).toBe("Couldn't read Avatars/Sample.vrm: Failed to fetch");
    const many = Array.from({ length: 8 }, (_, index) => ({ path: `f${index}.vrm`, reason: "denied" }));
    const notice = unreadableNotice(many);
    expect(notice).toContain("Couldn't read f4.vrm: denied");
    expect(notice).not.toContain("f5.vrm");
    expect(notice).toContain("And 3 more could not be read.");
  });
});

describe("supportsDirectoryPicker", () => {
  it("is true only when showDirectoryPicker exists", () => {
    expect(supportsDirectoryPicker({ showDirectoryPicker: async () => directory("x", []) })).toBe(true);
    expect(supportsDirectoryPicker({})).toBe(false);
  });
});

describe("remembered folder", () => {
  function memoryStore(): HandleStore & { saved: Map<string, unknown> } {
    const saved = new Map<string, unknown>();
    return {
      saved,
      async put(key, value) {
        saved.set(key, value);
      },
      async get(key) {
        return saved.get(key);
      },
      async remove(key) {
        saved.delete(key);
      },
    };
  }

  it("stores only the handle", async () => {
    const store = memoryStore();
    const handle = { ...directory("home", []), queryPermission: async () => "granted" as const };
    await rememberFolder(store, handle);
    expect([...store.saved.values()]).toEqual([handle]);
    expect(await rememberedHandle(store)).toBe(handle);
  });

  it("explains why the folder choice is unavailable on an Android browser without a folder picker", () => {
    const androidWebView = "Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36 Version/4.0 Chrome/120 Mobile Safari/537.36";
    expect(folderChoiceProblem({}, androidWebView)).toBe(NO_FOLDER_CHOICE_REASON);
    expect(folderChoiceProblem({ showDirectoryPicker: async () => directory("x", []) }, androidWebView)).toBeNull();
    expect(folderChoiceProblem({}, "Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0")).toBeNull();
  });

  it("recalls nothing when nothing was saved and can forget", async () => {
    const store = memoryStore();
    expect(await rememberedHandle(store)).toBeNull();
    await rememberFolder(store, directory("x", []));
    await forgetFolder(store);
    expect(store.saved.size).toBe(0);
  });
});
