import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { parseManifest } from "../src/addons/manifest.ts";
import { DESKTOP_VRM_BYTES } from "../src/vrmfile.ts";
import { madeFiles } from "./made-files.mjs";
import { buildTestFigureVrm } from "./make-test-figure.mjs";
import { encodePng } from "./png.mjs";
import { ITEM_ATTACH, checkModel, plainText, reportLines, sizeFindings } from "./vrm-check.mjs";

const MANIFEST_NAME = "artybox-addons.json";
const FOUND_PROBLEMS = 1;
const WRONG_USE = 2;
const USAGE = [
  "usage: npm run check:vrm -- [options] [file.vrm | file.glb | file.vrma ...]",
  "  with no file it checks every file the scripts make",
  "  --made             check the files the scripts make as well as yours",
  "  --part <name>      also check that this part of a character shows from the front and the side",
  "  --pictures <folder>  save the pictures it looked at as PNG files",
];

function attachFor(file) {
  const folder = dirname(dirname(resolve(file)));
  const manifestPath = join(folder, MANIFEST_NAME);
  if (!existsSync(manifestPath)) return ITEM_ATTACH;
  const path = relative(folder, resolve(file)).split(sep).join("/").toLowerCase();
  try {
    return parseManifest(JSON.parse(readFileSync(manifestPath, "utf8"))).items.find((item) => item.file.toLowerCase() === path)?.attach ?? ITEM_ATTACH;
  } catch {
    return ITEM_ATTACH;
  }
}

function readableFile(file, part) {
  try {
    return givenFile(file, part);
  } catch (error) {
    return { name: file, findings: [{ level: "problem", area: "structure", text: `The file cannot be read: ${plainText(error.message)}.` }] };
  }
}

function givenFile(file, part) {
  const facts = statSync(file, { throwIfNoEntry: false });
  if (!facts?.isFile()) return { name: file, findings: [{ level: "problem", area: "structure", text: "There is no such file." }] };
  if (facts.size > DESKTOP_VRM_BYTES) return { name: file, findings: sizeFindings(file, facts.size) };
  return { name: file, bytes: new Uint8Array(readFileSync(file)), attach: attachFor(file), part: extname(file).toLowerCase() === ".vrm" ? part : undefined };
}

function pictureNamer() {
  const uses = new Map();
  return (file) => {
    const name = basename(file);
    const count = (uses.get(name.toLowerCase()) ?? 0) + 1;
    uses.set(name.toLowerCase(), count);
    return count === 1 ? name : `${name}-${count}`;
  };
}

function savePictures(folder, name, pictures) {
  mkdirSync(folder, { recursive: true });
  return Object.entries(pictures).map(([view, image]) => {
    const target = join(folder, `${name}-${view}.png`);
    writeFileSync(target, encodePng(image), { flag: "wx" });
    return `  picture: ${plainText(target)}`;
  });
}

function readOptions(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { made: { type: "boolean" }, part: { type: "string" }, pictures: { type: "string" }, help: { type: "boolean" } },
  });
  return { ...values, files: positionals };
}

export function runCheck(args) {
  let options;
  try {
    options = readOptions(args);
  } catch (error) {
    return { lines: [error.message, ...USAGE], exitCode: WRONG_USE };
  }
  if (options.help) return { lines: USAGE, exitCode: 0 };
  const figureBytes = buildTestFigureVrm();
  const made = options.made || options.files.length === 0 ? madeFiles() : [];
  const lines = [];
  const pictureName = pictureNamer();
  let hasProblem = false;
  let isPictureUnsaved = false;
  for (const file of [...made, ...options.files.map((path) => readableFile(path, options.part))]) {
    const { findings, pictures = {} } = file.findings ? file : checkModel(file.name, file.bytes, { ...file, figureBytes });
    lines.push(...reportLines(file.name, findings));
    hasProblem ||= findings.some((finding) => finding.level === "problem");
    if (!options.pictures) continue;
    try {
      lines.push(...savePictures(options.pictures, pictureName(file.name), pictures));
    } catch (error) {
      lines.push(`The pictures could not be saved: ${plainText(error.message)}`);
      isPictureUnsaved = true;
    }
  }
  if (isPictureUnsaved) return { lines, exitCode: WRONG_USE };
  return { lines, exitCode: hasProblem ? FOUND_PROBLEMS : 0 };
}
