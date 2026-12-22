import assert from "node:assert/strict";
import { test } from "node:test";
import { holdsPermission, hostEnd, isShellPage, mayAskForPermission, mayRequest, outsideLink, serverOrigin, staysInWindow } from "../src/rules.mjs";

const PAGE = "artybox://app/";
const SERVER = "https://brain.example:8443";

test("only the shell's own page counts as the page", () => {
  assert.ok(isShellPage(PAGE));
  assert.ok(isShellPage("artybox://app/index.html?x=1#y"));
  for (const other of ["artybox://ask/", "artybox://app.evil/", "artybox://user@app/", "https://app/", "file:///app/", "", null, "about:blank"]) {
    assert.equal(isShellPage(other), false, String(other));
  }
});

test("a server address must be http or https", () => {
  assert.equal(serverOrigin("https://brain.example:8443/v1/"), SERVER);
  assert.equal(serverOrigin("http://192.0.2.7:8787"), "http://192.0.2.7:8787");
  for (const other of ["ftp://brain.example", "file:///etc/hosts", "javascript:alert(1)", "brain.example", "http://*", "https://*.example", "https://a..example", "https://brain.example.", "https://a!b.example", "https://-a.example", "", null, 7]) assert.equal(serverOrigin(other), null, String(other));
});

test("a host longer than a person can check is refused", () => {
  const fits = `https://${"a".repeat(50)}.${"b".repeat(41)}.example`;
  assert.equal(new URL(fits).hostname.length, 100);
  assert.equal(serverOrigin(fits), fits);
  const long = `https://brain.example.com.${"a".repeat(60)}.${"a".repeat(60)}.evil.test`;
  for (const refused of [fits.replace("//a", "//aa"), long]) assert.deepEqual([serverOrigin(refused), outsideLink(refused), mayRequest(refused, refused)], [null, null, false]);
});

test("the end of a host is what tells who owns it", () => {
  const ends = {
    "https://brain.example.com.aaaa.evil.test:8443": "evil.test",
    "https://a.b.evil.co.uk/x": "evil.co.uk",
    "https://bank.test@evil.test/": "evil.test",
    "http://localhost:8787": "localhost",
    "http://192.0.2.7:8787": "192.0.2.7",
    "http://[2001:db8::1]:8787": "[2001:db8::1]",
    "https://brain.ex\u0430mple.test": "xn--exmple-4nf.test",
    "https://brain.bank.com.xn--p1ai": "bank.com.xn--p1ai",
  };
  for (const [address, end] of Object.entries(ends)) assert.equal(hostEnd(address), end, address);
  assert.equal(serverOrigin("https://ex\u0430mple.test"), "https://xn--exmple-4nf.test");
});

test("a name under shared hosting is shown whole, since anyone can register one", () => {
  for (const host of ["x.s3.amazonaws.com", "x.s3.eu-west-1.amazonaws.com", "x.s3.amazonaws.com.cn", "d111.cloudfront.net", "someone.github.io", "a.b.pages.dev", "x.blob.core.windows.net", "x.azurewebsites.net", "x.web.app", "x.appspot.com"]) {
    assert.equal(hostEnd(`https://${host}/x`), host, host);
  }
  assert.equal(hostEnd("https://brain.notcloudfront.net"), "notcloudfront.net");
  assert.equal(hostEnd("https://github.io.evil.test"), "evil.test");
});

test("only http and https links open in the browser", () => {
  assert.equal(outsideLink("https://example.com/a"), "https://example.com/a");
  assert.equal(outsideLink("http://example.com/"), "http://example.com/");
  for (const other of ["file:///c:/windows/system32/calc.exe", "javascript:alert(1)", "mailto:a@example.com", "ms-settings:", "artybox://app/", "data:text/html,x", "//host/share", undefined]) {
    assert.equal(outsideLink(other), null, String(other));
  }
});

test("a window stays on its own host", () => {
  assert.ok(staysInWindow(PAGE, "artybox://app/index.html"));
  assert.ok(staysInWindow("artybox://ask/", "artybox://ask/"));
  for (const next of ["artybox://ask/", "https://example.com/", "file:///x", "blob:artybox://app/1", "about:blank"]) assert.equal(staysInWindow(PAGE, next), false, next);
  assert.equal(staysInWindow("", PAGE), false);
});

test("requests go to the app itself and the chosen server only", () => {
  for (const allowed of [PAGE, "artybox://ask/ask.js", "blob:artybox://app/1", "data:image/png;base64,AA==", `${SERVER}/v1/models`]) assert.ok(mayRequest(allowed, SERVER), allowed);
  for (const refused of ["https://brain.example/v1", "http://brain.example:8443/", "https://brain.example:8443.evil.example/", "wss://brain.example:8443/", "file:///x", "nonsense"]) {
    assert.equal(mayRequest(refused, SERVER), false, refused);
  }
  assert.equal(mayRequest(`${SERVER}/v1/models`, null), false);
});

test("the microphone is the only permission, and only for the page", () => {
  const request = { mediaTypes: ["audio"], isMainFrame: true, requestingUrl: PAGE };
  assert.ok(mayAskForPermission("media", request));
  for (const changed of [{ mediaTypes: ["video"] }, { mediaTypes: ["audio", "video"] }, { mediaTypes: [] }, { mediaTypes: undefined }, { isMainFrame: false }, { requestingUrl: "https://example.com/" }, { requestingUrl: "artybox://ask/" }]) {
    assert.equal(mayAskForPermission("media", { ...request, ...changed }), false, JSON.stringify(changed));
  }
  for (const other of ["geolocation", "notifications", "fileSystem", "clipboard-read", "display-capture", "openExternal", "fullscreen", "usb", "unknown"]) assert.equal(mayAskForPermission(other, request), false, other);
});

test("the permission check gives the same answer as the request", () => {
  const details = { mediaType: "audio", isMainFrame: true };
  assert.ok(holdsPermission("media", PAGE, details));
  assert.equal(holdsPermission("media", PAGE, { ...details, mediaType: "video" }), false);
  assert.equal(holdsPermission("media", PAGE, { ...details, mediaType: "unknown" }), false);
  assert.equal(holdsPermission("media", PAGE, { ...details, isMainFrame: false }), false);
  assert.equal(holdsPermission("media", "https://example.com/", details), false);
  assert.equal(holdsPermission("fileSystem", PAGE, details), false);
});
