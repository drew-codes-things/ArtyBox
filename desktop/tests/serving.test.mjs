import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { answerFile, contentPolicy, fileFor, fileInside } from "../src/files.mjs";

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
