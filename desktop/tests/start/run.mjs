import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { REPLY, startStrictServer } from "./server.mjs";

const ELECTRON = createRequire(import.meta.url)("electron");
const ENTRY = fileURLToPath(new URL("./entry.mjs", import.meta.url));
const PAGE = fileURLToPath(new URL("../../../dist", import.meta.url));
const RUN_LIMIT_MS = 180000;
const HOLD_MS = 6000;
const CHARACTER_SHARE = 0.05;
const PLACE = { x: 40, y: 50, width: 900, height: 700 };
const KEY = `made-up-${randomBytes(24).toString("hex")}`;
const CONTROL = `control-${randomBytes(24).toString("hex")}`;

let folder;
let data;
let strict;
let elsewhere;
const printed = [];

before(async () => {
  assert.ok(statSync(join(PAGE, "index.html")).isFile(), "build the page first: npm run build in the main folder");
  folder = mkdtempSync(join(tmpdir(), "artybox-start-"));
  data = join(folder, "data");
  strict = await startStrictServer(KEY);
  elsewhere = await startStrictServer("");
});

after(() => {
  strict.server.close();
  elsewhere.server.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function start(plan, onOutput = () => undefined) {
  const env = { ...process.env, ARTYBOX_START_TEST: JSON.stringify({ webRoot: PAGE, data, answers: [], reply: REPLY, characterShare: CHARACTER_SHARE, elsewhere: `${elsewhere.address}/v1/models`, ...plan }) };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(ELECTRON, [ENTRY], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, timeout: RUN_LIMIT_MS });
  return new Promise((resolve, reject) => {
    let output = "";
    for (const pipe of [child.stdout, child.stderr]) {
      pipe.on("data", (piece) => {
        output += piece;
        onOutput(output);
      });
    }
    child.once("error", reject);
    child.once("close", (code) => {
      printed.push(output);
      const line = output.split("\n").find((entry) => entry.startsWith("REPORT "));
      resolve({ code, output, report: line ? JSON.parse(line.slice("REPORT ".length)) : null });
    });
  });
}

function filesUnder(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

function filesHolding(text) {
  const shapes = [Buffer.from(text), Buffer.from(text, "utf16le"), Buffer.from(Buffer.from(text).toString("base64").replace(/=+$/, ""))];
  return filesUnder(data).filter((file) => shapes.some((shape) => readFileSync(file).includes(shape)));
}

function saveShot(name, report) {
  if (process.env.SMOKE_SHOTS) writeFileSync(join(process.env.SMOKE_SHOTS, `desktop-${name}.png`), Buffer.from(report.png, "base64"));
}

test("first start: connects to a server without CORS, draws the character and stays locked", async () => {
  let second = null;
  const plan = { answers: [strict.address, KEY], chat: true, locks: true, control: CONTROL, moveTo: PLACE, holdMs: HOLD_MS };
  const first = await start(plan, (output) => {
    if (second === null && output.includes("HOLDING")) second = start({});
  });
  assert.equal(first.code, 0, first.output);
  const { report } = first;
  saveShot("first", report);
  assert.equal(report.asked.length, 2);
  assert.match(report.asked[1], /secret store/);
  assert.deepEqual(report.problems, []);
  assert.ok(report.caption.includes(REPLY));
  assert.ok(report.share > CHARACTER_SHARE, `character share ${report.share}`);
  assert.equal(report.closedOnlyHides, true);
  assert.equal(report.everVisible, false);
  assert.equal(report.locks.stillAt, "artybox://app/");
  assert.equal(report.locks.windows, 1);
  assert.deepEqual(report.locks.openedOutside, ["https://example.com/popup", "https://example.com/away"]);
  const { inlineCode, codeFromText, sound, camera, place, elsewhere: other, popup, badAddress, bridge, node, folderWrites } = report.locks;
  assert.deepEqual(
    { inlineCode, codeFromText, sound, camera, place, other, popup, badAddress, bridge, node, folderWrites },
    { inlineCode: "undefined", codeFromText: "EvalError", sound: "allowed", camera: "NotAllowedError", place: 1, other: "TypeError", popup: true, badAddress: "Error", bridge: ["ask", "openServer", "saveKey"], node: "undefinedundefined", folderWrites: "undefined" },
  );
  assert.deepEqual(elsewhere.seen, []);
  const secondRun = await second;
  assert.equal(secondRun.code, 0, secondRun.output);
  assert.equal(secondRun.report, null);
});

test("the made-up key is nowhere in plain text", () => {
  assert.notDeepEqual(filesHolding(CONTROL), [], "the search must find a value the page did store in plain text");
  assert.deepEqual(filesHolding(KEY), []);
  assert.ok(printed.every((output) => !output.includes(KEY)));
});

test("restart: the key is used again without asking, in the same place", async () => {
  strict.seen.length = 0;
  const { code, output, report } = await start({ chat: true });
  assert.equal(code, 0, output);
  saveShot("restart", report);
  assert.deepEqual(report.asked, []);
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.bounds, PLACE);
  assert.ok(report.share > CHARACTER_SHARE, `character share ${report.share}`);
  assert.ok(strict.seen.some((request) => request.url === "/v1/chat/completions" && request.authorization === `Bearer ${KEY}`));
  assert.deepEqual(filesHolding(KEY), []);
});

test("control: without character files the same picture check fails", async () => {
  const bare = join(folder, "bare");
  cpSync(PAGE, bare, { recursive: true, filter: (source) => !source.endsWith(".vrm") });
  const { code, output, report } = await start({ webRoot: bare });
  assert.equal(code, 0, output);
  saveShot("bare", report);
  assert.ok(report.share < CHARACTER_SHARE, `character share ${report.share}`);
});
