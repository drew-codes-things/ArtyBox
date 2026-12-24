import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkFolder, python, runPython, type ToolRun } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { encodePng } from "./helpers/made-models";

giveRoomOnABusyMachine();

const hasFileSizeLimit = process.platform !== "win32";
const SMALL_LIMIT = "import resource, signal\nresource.setrlimit(resource.RLIMIT_FSIZE, (4096, resource.RLIM_INFINITY))\nresource.setrlimit(resource.RLIMIT_CORE, (0, 0))";
const WRITE = `
try:
    glbfile.write_new_file(sys.argv[1], b"new" * 10000)
    print("written")
except glbfile.ModelFileError as error:
    print(error)`;

describe.skipIf(!python)("writing a new file", () => {
  let folder: WorkFolder;
  beforeEach(() => void (folder = new WorkFolder()));
  afterEach(() => folder.remove());

  const write = (before: string): ToolRun => runPython(`import errno, os, builtins, glbfile\n${before}\n${WRITE}`, folder.at("new.vrm"));

  it("leaves the whole file and nothing beside it", () => {
    expect(write("")).toMatchObject({ errors: "", text: "written\n" });
    expect(readdirSync(folder.path)).toEqual(["new.vrm"]);
    expect(readFileSync(folder.at("new.vrm"), "utf8")).toBe("new".repeat(10000));
  });

  it.skipIf(!hasFileSizeLimit)("leaves nothing when there is no room for all of it", () => {
    expect(write(SMALL_LIMIT)).toMatchObject({ errors: "", text: "The new file could not be written: File too large.\n" });
    expect(readdirSync(folder.path)).toEqual([]);
  });

  it.skipIf(!hasFileSizeLimit)("never shows part of it under its name, even when the tool is stopped in the middle", () => {
    expect(write(`${SMALL_LIMIT}\nsignal.signal(signal.SIGXFSZ, signal.SIG_DFL)`).status).toBeNull();
    expect(readdirSync(folder.path)).not.toContain("new.vrm");
  });

  it("notices a disk that loses bytes without a word", () => {
    const losing = `
class Losing:
    def __init__(self, output): self.output = output
    def __enter__(self): return self
    def __exit__(self, *_): self.output.close()
    def __getattr__(self, name): return getattr(self.output, name)
    def write(self, data): return self.output.write(data[:-5]) + 5
glbfile.open = lambda path, mode: Losing(builtins.open(path, mode)) if "x" in mode else builtins.open(path, mode)`;
    expect(write(losing)).toMatchObject({ errors: "", text: "The new file could not be written: the disk did not keep all of it.\n" });
    expect(readdirSync(folder.path)).toEqual([]);
  });

  const NO_LINKS = `
def refuse(*_): raise OSError(errno.EPERM, "Operation not permitted")
os.link = refuse`;

  it("works on a disk without hard links, and never writes over a file there either", () => {
    expect(write(NO_LINKS)).toMatchObject({ errors: "", text: "written\n" });
    expect(readdirSync(folder.path)).toEqual(["new.vrm"]);
    folder.put("new.vrm", "mine");
    expect(write(NO_LINKS)).toMatchObject({ errors: "", text: "The new file could not be written: File exists.\n" });
    expect(readFileSync(folder.at("new.vrm"), "utf8")).toBe("mine");
    expect(readdirSync(folder.path)).toEqual(["new.vrm"]);
  });

  it("leaves no empty file when the last step fails on such a disk", () => {
    expect(write(`${NO_LINKS}\nos.replace = refuse`)).toMatchObject({ errors: "", text: "The new file could not be written: Operation not permitted.\n" });
    expect(readdirSync(folder.path)).toEqual([]);
  });
});

describe.skipIf(!python)("a picture Blender saved", () => {
  const picture = Buffer.from(encodePng({ width: 8, height: 4, channels: 3, colorSpace: "srgb", pixels: Uint8Array.from({ length: 96 }, (_, index) => index * 2) }));
  const flipped = Buffer.from(picture);
  flipped[flipped.length - 20]! ^= 1;
  const photo = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 4, 0, 8, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
  const isWhole = (data: Buffer, size = "(8, 4)"): string => runPython(`import picturefile\nprint(picturefile.is_whole_picture(bytes.fromhex(sys.argv[1]), ${size}))`, data.toString("hex")).text.trim();

  it.each<[string, Buffer]>([["PNG", picture], ["JPEG", photo]])("counts as whole only with its end: %s", (_, data) => {
    expect(isWhole(data)).toBe("True");
    for (const length of [0, 10, 24, data.length - 12, data.length - 1]) expect(isWhole(data.subarray(0, length)), `${length}`).toBe("False");
    expect(isWhole(data, "(4, 4)")).toBe("False");
  });

  it("does not count as whole with one changed bit or with something after a PNG", () => {
    expect(isWhole(flipped)).toBe("False");
    expect(isWhole(Buffer.concat([picture, Buffer.alloc(12)]))).toBe("False");
  });
});
