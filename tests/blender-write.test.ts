import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkFolder, python, runPython, type ToolRun } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";

giveRoomOnABusyMachine();

const hasFileSizeLimit = process.platform !== "win32";
const SMALL_LIMIT = "resource.setrlimit(resource.RLIMIT_FSIZE, (4096, resource.RLIM_INFINITY))\nresource.setrlimit(resource.RLIMIT_CORE, (0, 0))";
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

  const write = (before: string): ToolRun => runPython(`import errno, os, resource, signal, builtins, glbfile\n${before}\n${WRITE}`, folder.at("new.vrm"));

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
