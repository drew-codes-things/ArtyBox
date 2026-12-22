import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createSocket } from "node:dgram";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { LOOKED_UP, WORKLET, WORKLET_FILE } from "./attacks.mjs";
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
let secretStore = false;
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

async function listenForPackets() {
  const arrived = [];
  const waiting = [];
  const listen = async (name) => {
    const server = createServer((socket) => {
      arrived.push(name);
      socket.on("error", () => undefined);
      socket.destroy();
    });
    waiting.push(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return server.address().port;
  };
  const listenForDatagrams = async (name) => {
    const socket = createSocket("udp4");
    waiting.push(socket);
    socket.on("message", () => arrived.push(name));
    await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
    return socket.address().port;
  };
  const listeners = { stun: await listenForDatagrams("stun"), quic: await listenForDatagrams("quic"), turn: await listen("turn"), peer: await listen("peer") };
  return { arrived, listeners, close: () => waiting.forEach((listener) => listener.close()) };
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
  const plan = { answers: [strict.address, KEY, ""], chat: true, locks: true, control: CONTROL, moveTo: PLACE, holdMs: HOLD_MS };
  const first = await start(plan, (output) => {
    if (second === null && output.includes("HOLDING")) second = start({});
  });
  assert.equal(first.code, 0, first.output);
  const { report } = first;
  saveShot("first", report);
  secretStore = report.secretStore;
  assert.equal(report.asked.length, 4);
  assert.match(report.asked[1], /secret store/);
  assert.ok(report.asked[2].endsWith(`\n${strict.address}`));
  assert.ok(report.asked[3].endsWith("\nhttps://example.com/clicked?n=0"));
  assert.deepEqual(report.problems, []);
  assert.ok(report.caption.includes(REPLY));
  assert.ok(report.share > CHARACTER_SHARE, `character share ${report.share}`);
  assert.equal(report.hasTray || process.platform === "linux", true);
  assert.equal(report.staysOpen, true);
  assert.equal(report.everVisible, false);
  assert.equal(report.locks.stillAt, "artybox://app/");
  assert.equal(report.locks.windows, 1);
  assert.deepEqual(report.locks.withoutClick, { opened: [], windows: 1 });
  assert.deepEqual(report.locks.openedOutside, ["https://example.com/clicked?n=0"]);
  assert.equal(report.locks.borrowed, "NotAllowedError");
  const { inlineCode, codeFromText, hiddenSound, hiddenSpeech, camera, place, elsewhere: other, popup, badAddress, bridge, node, folderWrites, oldCalls } = report.locks;
  assert.deepEqual(
    { inlineCode, codeFromText, hiddenSound, hiddenSpeech, camera, place, other, popup, badAddress, bridge, node, folderWrites, oldCalls },
    { inlineCode: "undefined", codeFromText: "EvalError", hiddenSound: "NotAllowedError", hiddenSpeech: "not-allowed", camera: "NotAllowedError", place: 1, other: "TypeError", popup: true, badAddress: "Error", bridge: ["ask", "openServer", "saveKey"], node: "undefinedundefined", folderWrites: "undefined", oldCalls: "undefinedundefined" },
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

test("restart: the key is used again without asking, in the same place", async (context) => {
  if (!secretStore) return context.skip("this computer has no secret store, so no key is kept");
  strict.seen.length = 0;
  const { code, output, report } = await start({ chat: true, stubborn: true });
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
  const { code, output, report } = await start({ webRoot: bare, answers: secretStore ? [] : [KEY] });
  assert.equal(code, 0, output);
  saveShot("bare", report);
  assert.ok(report.share < CHARACTER_SHARE, `character share ${report.share}`);
});

test("WebRTC and WebTransport: packets arrive from a plain window, and none from the app's page", async () => {
  const answers = secretStore ? [] : [KEY];
  const plain = await listenForPackets();
  const page = await listenForPackets();
  const control = await start({ data: join(folder, "packet-data"), plainOnly: true, plainPage: `${strict.address}/v1/models`, plainKey: KEY, listeners: plain.listeners });
  const locked = await start({ answers, callOut: true, listeners: page.listeners });
  plain.close();
  page.close();
  assert.equal(control.code, 0, control.output);
  assert.equal(locked.code, 0, locked.output);
  assert.deepEqual([...new Set(plain.arrived)].sort(), ["peer", "quic", "stun", "turn"]);
  assert.deepEqual(page.arrived, []);
});

test("the microphone: no copy of its sound outlives a hidden window, and the page works again", async () => {
  const probed = join(folder, "probed");
  cpSync(PAGE, probed, { recursive: true });
  writeFileSync(join(probed, WORKLET_FILE), WORKLET);
  const { code, output, report } = await start({ webRoot: probed, answers: secretStore ? [] : [KEY], microphone: true });
  assert.equal(code, 0, output);
  const { untouched, attack, isOnDuringAttack, afterAttack, isSilent, released, isOnAfterRelease, afterRelease, borrowed } = report.microphone;
  const REPLACED = { isSameProcess: false, isOldProcessRunning: false };
  assert.deepEqual(untouched, { isSameProcess: true, isOldProcessRunning: true, marker: "kept" });
  assert.deepEqual([attack.original, attack.sending, isOnDuringAttack], ["ended", "live", true]);
  for (const name of ["recorder", "worklet"]) assert.ok(attack.recording.includes(name), name);
  assert.deepEqual([afterAttack, isSilent], [REPLACED, true]);
  assert.deepEqual([released, isOnAfterRelease, afterRelease], [["live", "ended"], true, REPLACED]);
  assert.equal(borrowed, "NotAllowedError");
  assert.ok(report.captionAfterwards.includes(REPLY));
});

test("questions: the end of a host is always seen, and no press counts before that", async () => {
  const longest = `https://brain.example.com.${"a".repeat(60)}.x.evil.test`;
  const questions = {
    tooLong: `https://brain.example.com.${`${"a".repeat(50)}.`.repeat(4)}bbbbbbbbbb.evil.test`,
    longest: longest.replace("//brain", `//brain${"n".repeat(100 - new URL(longest).hostname.length)}`),
    longLink: `https://ex\u0430mple.test/${"path/".repeat(400)}end`,
  };
  assert.equal(new URL(questions.longest).hostname.length, 100);
  const { code, output, report } = await start({ answers: secretStore ? [] : [KEY], questions, shots: Boolean(process.env.SMOKE_SHOTS) });
  assert.equal(code, 0, output);
  const { server, png, ...rest } = report.questions;
  if (png) saveShot("question", { png });
  assert.deepEqual(rest, {
    tooLong: "refused",
    windowsAfterTooLong: 1,
    longLink: { isDisabledUnread: true, isPartHidden: true, endText: "xn--exmple-4nf.test" },
    covered: null,
    windowsWhileCovered: 2,
    samePlace: false,
    early: { isOpen: true, isDisabled: true },
    opened: "allowed",
  });
  assert.ok(server.text.endsWith(`\n${questions.longest}`));
  assert.deepEqual({ ...server, text: "" }, { text: "", endText: "evil.test", isBold: true, isEndInside: true, hidden: 0, cutOff: 0, isDisabled: false });
});

function namesLookedUp(file) {
  const { constants, events } = JSON.parse(readFileSync(file, "utf8"));
  const lookups = Object.entries(constants.logEventTypes).filter(([name]) => name === "HOST_RESOLVER_MANAGER_JOB" || name.startsWith("HOST_RESOLVER_SYSTEM_TASK") || name.startsWith("DNS_TRANSACTION")).map(([, type]) => type);
  return events.filter(({ type, params }) => lookups.includes(type) && params !== undefined).map(({ params }) => JSON.stringify(params));
}

test("names: a plain window looks up every one of them, the app's page none, and the server is still reached by name", async () => {
  const logs = { plain: join(folder, "plain.json"), page: join(folder, "page.json") };
  const control = await start({ data: join(folder, "plain-data"), plainOnly: true, lookUp: true, netLog: logs.plain, plainPage: `${strict.address}/v1/models`, plainKey: KEY });
  assert.equal(control.code, 0, control.output);
  const plain = namesLookedUp(logs.plain);
  assert.deepEqual(LOOKED_UP.filter((name) => !plain.some((entry) => entry.includes(name))), []);
  strict.seen.length = 0;
  const byName = strict.address.replace("127.0.0.1", "localhost");
  const { code, output, report } = await start({ data: join(folder, "named-data"), answers: [byName, KEY, ""], chat: true, lookUp: true, netLog: logs.page });
  assert.equal(code, 0, output);
  assert.ok(report.caption.includes(REPLY));
  assert.ok(strict.seen.length > 0);
  assert.deepEqual(namesLookedUp(logs.page), []);
  if (process.env.SMOKE_SHOTS) console.log("speech", report.speech, plain.filter((entry) => !entry.includes("artybox-probe")).join("\n").slice(0, 3000));
});
