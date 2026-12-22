import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { answerFile, contentPolicy, fileFor } from "../src/files.mjs";
import { openedToPage, ServerGate, withoutOrigin } from "../src/network.mjs";

const SERVER = "http://192.0.2.7:8787";
let base;
let roots;

before(() => {
  base = mkdtempSync(join(tmpdir(), "artybox-serving-"));
  roots = { app: join(base, "web"), ask: join(base, "ask") };
  mkdirSync(join(roots.app, "assets"), { recursive: true });
  writeFileSync(join(roots.app, "index.html"), "page");
  writeFileSync(join(roots.app, "assets", "a.js"), "code");
  writeFileSync(join(base, "secret.txt"), "secret");
});
after(() => rmSync(base, { recursive: true, force: true }));

const get = (address, method = "GET") => answerFile({ url: address, method }, roots);

test("the page and its files are served with their type and policy", async () => {
  const page = await get("artybox://app/");
  assert.equal(await page.text(), "page");
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(page.headers.get("content-security-policy"), contentPolicy("app"));
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await get("artybox://app/assets/a.js?x")).headers.get("content-type"), "text/javascript; charset=utf-8");
});

test("nothing outside the served folders can be named", async () => {
  for (const path of ["../secret.txt", "..%2fsecret.txt", "%2e%2e/secret.txt", "..%5csecret.txt", "assets/..%2f..%2fsecret.txt", "c:/windows/win.ini", "c%3a%5cwindows", "a%00b", "%", "//secret.txt", "..."]) {
    assert.notEqual((await get(`artybox://app/${path}`)).status, 200, path);
  }
  assert.equal(fileFor("artybox://other/index.html", roots), null);
  assert.equal(fileFor("https://app/index.html", roots), null);
});

test("folders, missing files and other methods are refused", async () => {
  assert.equal((await get("artybox://app/assets")).status, 404);
  assert.equal((await get("artybox://app/none.js")).status, 404);
  assert.equal((await get("artybox://app/", "POST")).status, 405);
  assert.equal((await get("artybox://app/config.local.json")).status, 204);
});

test("the policies allow no foreign or inline code", () => {
  for (const host of ["app", "ask"]) {
    const policy = contentPolicy(host);
    assert.match(policy, /default-src 'none'/);
    assert.match(policy, /script-src 'self';/);
    assert.doesNotMatch(policy, /unsafe|\*/);
  }
  assert.doesNotMatch(contentPolicy("ask"), /connect-src|http/);
});

function guarded(gate) {
  const listeners = {};
  const webRequest = Object.fromEntries(["onBeforeRequest", "onBeforeSendHeaders", "onHeadersReceived"].map((name) => [name, (run) => (listeners[name] = run)]));
  gate.guard({ webRequest });
  return (name, details) => {
    let answer;
    listeners[name](details, (given) => (answer = given));
    return answer;
  };
}

test("requests are stopped until a server is chosen, and only that one opens", () => {
  const gate = new ServerGate();
  const run = guarded(gate);
  assert.deepEqual(run("onBeforeRequest", { url: `${SERVER}/v1/models` }), { cancel: true });
  gate.open(SERVER);
  assert.deepEqual(run("onBeforeRequest", { url: `${SERVER}/v1/models` }), { cancel: false });
  gate.open("https://brain.example");
  assert.deepEqual(run("onBeforeRequest", { url: `${SERVER}/v1/models` }), { cancel: true });
});

test("only the chosen server's answers are opened to the page", () => {
  const gate = new ServerGate();
  const run = guarded(gate);
  gate.open(SERVER);
  const responseHeaders = { "Content-Type": ["text/plain"], "access-control-allow-origin": ["https://other.example"] };
  const opened = run("onHeadersReceived", { url: `${SERVER}/x`, method: "GET", responseHeaders });
  assert.deepEqual(opened, { responseHeaders: openedToPage(responseHeaders) });
  assert.deepEqual(opened.responseHeaders["Access-Control-Allow-Origin"], ["artybox://app"]);
  assert.equal("access-control-allow-origin" in opened.responseHeaders, false);
  assert.match(run("onHeadersReceived", { url: `${SERVER}/x`, method: "OPTIONS" }).statusLine, /204/);
  assert.deepEqual(run("onHeadersReceived", { url: "https://other.example/", method: "GET", responseHeaders }), {});
  assert.deepEqual(run("onBeforeSendHeaders", { url: `${SERVER}/x`, requestHeaders: { Origin: "artybox://app", Accept: "a" } }), { requestHeaders: { Accept: "a" } });
  assert.deepEqual(withoutOrigin({ origin: "x", Range: "y" }), { Range: "y" });
});
