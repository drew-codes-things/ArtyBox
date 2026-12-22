import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { answerFile, contentPolicy, fileFor, fileInside } from "../src/files.mjs";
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
  for (const path of ["...", "assets/..%2findex.html", "%2e%2e%2findex.html", ".%2findex.html"]) assert.equal(fileFor(`artybox://app/${path}`, roots), null, path);
  assert.equal(fileInside(roots.app, ["assets", "a.js"]), join(roots.app, "assets", "a.js"));
  for (const segments of [["..", "secret.txt"], ["..", "web-other", "x"], ["assets", "..", "..", "secret.txt"], []]) assert.equal(fileInside(roots.app, segments), null, segments.join());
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
    for (const rule of ["base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'"]) assert.ok(policy.split("; ").includes(rule), rule);
  }
  assert.doesNotMatch(contentPolicy("ask"), /connect-src|http/);
});

const DIRECT = async () => "DIRECT";

async function guarded(gate) {
  const listeners = {};
  const webRequest = Object.fromEntries(["onBeforeRequest", "onBeforeSendHeaders", "onHeadersReceived"].map((name) => [name, (run) => (listeners[name] = run)]));
  const proxies = [];
  await gate.guard({ webRequest, setProxy: async (config) => void proxies.push(config) });
  const run = (name, details) => {
    let answer;
    listeners[name](details, (given) => (answer = given));
    return answer;
  };
  return Object.assign(run, { proxies });
}

test("requests are stopped until a server is chosen, and only that one opens", async () => {
  const gate = new ServerGate(DIRECT);
  const run = await guarded(gate);
  assert.deepEqual(run("onBeforeRequest", { url: `${SERVER}/v1/models` }), { cancel: true });
  await gate.open(SERVER);
  assert.deepEqual(run("onBeforeRequest", { url: `${SERVER}/v1/models` }), { cancel: false });
  await gate.open("https://brain.example");
  assert.deepEqual(run("onBeforeRequest", { url: `${SERVER}/v1/models` }), { cancel: true });
});

test("traffic that passes no request guard has one way out, to the chosen server", async () => {
  const gate = new ServerGate(DIRECT);
  const { proxies } = await guarded(gate);
  await gate.open(SERVER);
  await gate.open("https://brain.example");
  const closed = { mode: "fixed_servers", proxyRules: "http://127.0.0.1:1" };
  assert.deepEqual(proxies, [
    { ...closed, proxyBypassRules: "<-loopback>" },
    { ...closed, proxyBypassRules: `<-loopback>;${SERVER}` },
    { ...closed, proxyBypassRules: "<-loopback>;https://brain.example:443" },
  ]);
});

test("a server behind the computer's own proxy is reached through it", async () => {
  const gate = new ServerGate(async () => "PROXY proxy.example:8080");
  const { proxies } = await guarded(gate);
  await gate.open(SERVER);
  assert.deepEqual(proxies.at(-1), { mode: "system" });
});

test("two servers opened at once end with the later one", async () => {
  const waits = [() => new Promise((resolve) => setTimeout(resolve, 20, "DIRECT")), DIRECT];
  const gate = new ServerGate(() => waits.shift()());
  const run = await guarded(gate);
  await Promise.all([gate.open(SERVER), gate.open("https://brain.example")]);
  assert.match(run.proxies.at(-1).proxyBypassRules, /brain/);
  assert.equal(gate.isServer("https://brain.example/x"), true);
});

test("only the chosen server's answers are opened to the page", async () => {
  const gate = new ServerGate(DIRECT);
  const run = await guarded(gate);
  await gate.open(SERVER);
  const responseHeaders = { "Content-Type": ["text/plain"], "access-control-allow-origin": ["https://other.example"], "Access-Control-Allow-Credentials": ["true"], "access-control-expose-headers": ["*"] };
  const opened = run("onHeadersReceived", { url: `${SERVER}/x`, method: "GET", responseHeaders });
  assert.deepEqual(opened, { responseHeaders: openedToPage(responseHeaders) });
  assert.deepEqual(opened.responseHeaders["Access-Control-Allow-Origin"], ["artybox://app"]);
  assert.deepEqual(Object.keys(opened.responseHeaders).sort(), ["Access-Control-Allow-Headers", "Access-Control-Allow-Methods", "Access-Control-Allow-Origin", "Content-Type"]);
  assert.equal("access-control-allow-origin" in opened.responseHeaders, false);
  assert.match(run("onHeadersReceived", { url: `${SERVER}/x`, method: "OPTIONS" }).statusLine, /204/);
  assert.deepEqual(run("onHeadersReceived", { url: "https://other.example/", method: "GET", responseHeaders }), {});
  assert.deepEqual(run("onBeforeSendHeaders", { url: `${SERVER}/x`, requestHeaders: { Origin: "artybox://app", Accept: "a" } }), { requestHeaders: { Accept: "a" } });
  assert.deepEqual(withoutOrigin({ origin: "x", Range: "y" }), { Range: "y" });
});
