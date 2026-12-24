import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAccessoryGlb, buildTestFigureVrm, changedModel, decodePng, madeFiles, writeTestFigureFolder } from "./helpers/made-models";

const ROOT = join(import.meta.dirname, "..");
const COMMAND_SCRIPT = "../scripts/check-command.mjs";
const { runCheck } = (await import(COMMAND_SCRIPT)) as { runCheck(args: string[]): { lines: string[]; exitCode: number } };

let folder: string;
let good: string;
let bad: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "artybox-check-"));
  good = join(folder, "good.vrm");
  bad = join(folder, "bad.vrm");
  const figure = buildTestFigureVrm();
  writeFileSync(good, figure);
  writeFileSync(bad, changedModel(figure, (json) => delete json.extensions.VRMC_vrm.humanoid.humanBones.leftHand));
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("npm run check:vrm", () => {
  it("runs from the command line and says what is wrong", () => {
    const run = spawnSync(process.execPath, [join(ROOT, "scripts", "check-vrm.mjs"), bad], { cwd: folder, encoding: "utf8" });
    expect(run.stderr).toBe("");
    expect(run.stdout).toMatch(/bad\.vrm: 1 problem, 0 notes\n {2}Problem \(bones\): The character has no left hand bone\./);
    expect(run.status).toBe(1);
  });

  it("is the command package.json names", () => {
    const scripts = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["check:vrm"]).toBe("node scripts/check-vrm.mjs");
  });

  it("checks every file given and fails if any has a problem", () => {
    const { lines, exitCode } = runCheck([good, bad]);
    expect(lines[0]).toBe(`${good}: nothing wrong was found.`);
    expect(lines[1]).toContain("bad.vrm: 1 problem");
    expect(exitCode).toBe(1);
    expect(runCheck([good]).exitCode).toBe(0);
  });

  it("checks what the scripts make when no file is given, and both when asked", () => {
    const made = madeFiles().map((file) => `${file.name}: nothing wrong was found.`);
    expect(runCheck([])).toEqual({ lines: made, exitCode: 0 });
    expect(runCheck(["--made", good]).lines).toEqual([...made, `${good}: nothing wrong was found.`]);
  });

  it("says when a file is not there or an option is unknown", () => {
    expect(runCheck([join(folder, "none.vrm")]).lines.join("\n")).toMatch(/There is no such file/);
    expect(runCheck([folder]).lines.join("\n")).toMatch(/There is no such file/);
    const wrong = runCheck(["--colour"]);
    expect(wrong.exitCode).toBe(2);
    expect(wrong.lines.join("\n")).toMatch(/usage: npm run check:vrm/);
  });

  it("goes on to the next file after one with data of the wrong kind, or one it cannot read", () => {
    const odd = join(folder, "odd.vrm");
    writeFileSync(odd, changedModel(buildTestFigureVrm(), (json) => {
      json.extensions.VRMC_vrm.meta.avatarPermission = { toString: 1 };
      json.meshes[0].primitives = [null];
      json.materials.push(null);
    }));
    const { lines, exitCode } = runCheck([odd, "no\0name.vrm", good]);
    expect(lines[0]).toBe(`${odd}: 2 problems, 1 note`);
    expect(lines.slice(4, 6)).toEqual(["no name.vrm: 1 problem, 0 notes", expect.stringMatching(/^ {2}Problem \(structure\): The file cannot be read: /)]);
    expect(lines.slice(6)).toEqual([`${good}: nothing wrong was found.`]);
    expect(exitCode).toBe(1);
  });

  it("refuses a file over 256 MB by its size, without reading it", () => {
    const huge = join(folder, "huge.vrm");
    writeFileSync(huge, "");
    truncateSync(huge, 256 * 1024 * 1024 + 1);
    const { lines } = runCheck([huge]);
    expect(lines).toEqual([`${huge}: 1 problem, 0 notes`, expect.stringMatching(/^ {2}Problem \(cost\): The file is 257 MB and the limit is 64 MB/)]);
  });

  it("tries an item on where its folder's manifest puts it, or else on the head", () => {
    const addons = join(folder, "addons");
    writeTestFigureFolder(addons, 1);
    const manifestPath = join(addons, "artybox-addons.json");
    const bag = join(addons, "Items", "bag.glb");
    expect(runCheck([bag]).exitCode).toBe(0);
    writeFileSync(manifestPath, readFileSync(manifestPath, "utf8").replaceAll('"hips"', '"tail"'));
    expect(runCheck([bag]).lines.join("\n")).toMatch(/bone called tail/);
    const loose = join(folder, "tiny.glb");
    writeFileSync(loose, changedModel(buildAccessoryGlb("bow"), (json) => (json.nodes.at(-1).scale = [0.1, 0.1, 0.1])));
    expect(runCheck([loose]).lines.join("\n")).toMatch(/worn on the head, cannot be seen/);
  });

  it("looks for the part that was asked for", () => {
    expect(runCheck(["--part", "Jacket", good]).exitCode).toBe(0);
    expect(runCheck(["--part", "Cape", good]).lines.join("\n")).toMatch(/"Cape" is not in the file/);
  });

  it("saves its pictures and never replaces one", () => {
    const pictures = join(folder, "pictures");
    const saved = runCheck(["--pictures", pictures, "--part", "Jacket", good]);
    expect(saved.exitCode).toBe(0);
    const names = ["good.vrm-front.png", "good.vrm-item-front.png", "good.vrm-item-side.png", "good.vrm-side.png"];
    expect(readdirSync(pictures).sort()).toEqual(names);
    const front = join(pictures, names[0]!);
    expect(decodePng(new Uint8Array(readFileSync(front))).width).toBe(256);
    writeFileSync(front, "mine");
    const again = runCheck(["--pictures", pictures, good]);
    expect(again.exitCode).toBe(2);
    expect(again.lines.join("\n")).toMatch(/could not be saved/);
    expect(readFileSync(front, "utf8")).toBe("mine");
  });

  it("gives each of two files with the same name its own pictures", () => {
    const pictures = join(folder, "same-name");
    mkdirSync(join(folder, "other"));
    const other = join(folder, "other", "GOOD.vrm");
    writeFileSync(other, buildTestFigureVrm());
    expect(runCheck(["--pictures", pictures, good, other]).exitCode).toBe(0);
    expect(readdirSync(pictures).sort()).toEqual(["GOOD.vrm-2-front.png", "GOOD.vrm-2-side.png", "good.vrm-front.png", "good.vrm-side.png"]);
  });

  it("goes on to the next file when a picture cannot be saved", () => {
    const taken = join(folder, "taken");
    mkdirSync(taken);
    writeFileSync(join(taken, "good.vrm-front.png"), "mine");
    const { lines, exitCode } = runCheck(["--pictures", taken, good, bad]);
    expect(exitCode).toBe(2);
    expect(lines.join("\n")).toMatch(/could not be saved[^]*bad\.vrm: 1 problem/);
  });
});

describe("the scripts that make files", () => {
  it("write nothing when they are only read", async () => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(join(ROOT, "scripts", "made-files.mjs"))})`], { cwd: folder, encoding: "utf8" });
    expect(run).toMatchObject({ stdout: "", stderr: "", status: 0 });
  });

  it("need a folder and a whole number as seed for the test figure", () => {
    const make = (...args: string[]) => spawnSync(process.execPath, [join(ROOT, "scripts", "make-test-figure.mjs"), ...args], { cwd: folder, encoding: "utf8" });
    expect(make()).toMatchObject({ status: 1, stderr: "usage: node scripts/make-test-figure.mjs <new folder> [seed]\n" });
    expect(make("figure", "x7").stderr).toMatch(/seed must be a whole number/);
    expect(existsSync(join(folder, "figure"))).toBe(false);
    expect(make("figure", "7").status).toBe(0);
    expect(existsSync(join(folder, "figure", "Avatars", "test-figure.vrm"))).toBe(true);
  });
});
