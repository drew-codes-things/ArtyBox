import assert from "node:assert/strict";
import { test } from "node:test";
import { holdsPermission, hostEnd, isMemoryRoute, isShellPage, mayAskForPermission, mayRequest, outsideLink, serverOrigin, SHARED_HOSTING, staysInWindow } from "../src/rules.mjs";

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

test("under shared hosting the name shown is the one somebody registered, with the hosting name", () => {
  const owners = {
    "api.openai.com.evil.duckdns.org": "evil.duckdns.org",
    "someone.github.io": "someone.github.io",
    "a.b.pages.dev": "b.pages.dev",
    "api.openai.com.someone-space.hf.space": "someone-space.hf.space",
    "login.someone-space.static.hf.space": "someone-space.static.hf.space",
    "a.bank.replit.app": "bank.replit.app",
    "a.id-00-x.spock.replit.dev": "id-00-x.spock.replit.dev",
    "bank.test.someone.ngrok.app": "someone.ngrok.app",
    "bank.test.someone.ngrok.dev": "someone.ngrok.dev",
    "bank.test.someone.ngrok-free.dev": "someone.ngrok-free.dev",
    "bank.test.someone.loca.lt": "someone.loca.lt",
    "bank.test.someone.deno.dev": "someone.deno.dev",
    "bank.test.someone.glitch.me": "someone.glitch.me",
    "bank.test.someone.surge.sh": "someone.surge.sh",
    "bank.test.someone.ddns.net": "someone.ddns.net",
    "bank.test.someone.hopto.org": "someone.hopto.org",
    "x.s3.amazonaws.com": "x.s3.amazonaws.com",
    "x.s3.eu-west-1.amazonaws.com": "x.s3.eu-west-1.amazonaws.com",
    "x.s3.amazonaws.com.cn": "x.s3.amazonaws.com.cn",
    "api.openai.com.s3.amazonaws.com": "com.s3.amazonaws.com",
    "bank.test.evil.eu-west-1.elasticbeanstalk.com": "evil.eu-west-1.elasticbeanstalk.com",
    "d111.cloudfront.net": "d111.cloudfront.net",
    "x.blob.core.windows.net": "x.blob.core.windows.net",
    "x.azurewebsites.net": "x.azurewebsites.net",
    "x-abc123.westeurope-01.azurewebsites.net": "x-abc123.westeurope-01.azurewebsites.net",
    "x.westeurope.cloudapp.azure.com": "x.westeurope.cloudapp.azure.com",
    "x.web.app": "x.web.app",
    "x.appspot.com": "x.appspot.com",
    "x.uc.r.appspot.com": "x.uc.r.appspot.com",
    "x-123.europe-west1.run.app": "x-123.europe-west1.run.app",
    "x-abc-uc.a.run.app": "x-abc-uc.a.run.app",
  };
  for (const [host, owner] of Object.entries(owners)) assert.equal(hostEnd(`https://${host}/x`), owner, host);
  assert.equal(hostEnd("https://brain.notcloudfront.net"), "notcloudfront.net");
  assert.equal(hostEnd("https://github.io.evil.test"), "evil.test");
  assert.equal(hostEnd("https://duckdns.org"), "duckdns.org");
});

const NGROK_REGIONS = ["", "ap.", "au.", "eu.", "in.", "jp.", "sa.", "us."];
const ngrokOwners = (name) => NGROK_REGIONS.map((region) => `evil.${region}${name}`);
const OWNERS_BY_HOSTING = {
  "amazonaws.com": ["evil.s3.amazonaws.com", "evil.s3.eu-west-1.amazonaws.com", "evil.eu-west-1.compute.amazonaws.com"],
  "amazonaws.com.cn": ["evil.s3.amazonaws.com.cn"],
  "app.github.dev": ["evil.app.github.dev"],
  "appspot.com": ["evil.appspot.com", "evil.uc.r.appspot.com"],
  "azureedge.net": ["evil.azureedge.net"],
  "azurewebsites.net": ["evil.azurewebsites.net", "evil.scm.azurewebsites.net", "evil.westeurope-01.azurewebsites.net", "evil.westus2-01.azurewebsites.net", "evil.scm.eastus2-01.azurewebsites.net"],
  "blogspot.com": ["evil.blogspot.com"],
  "cloudapp.azure.com": ["evil.westus2.cloudapp.azure.com"],
  "cloudfront.net": ["evil.cloudfront.net"],
  "core.windows.net": ["evil.blob.core.windows.net", "evil.z13.web.core.windows.net"],
  "ddns.net": ["evil.ddns.net"],
  "deno.dev": ["evil.deno.dev"],
  "deno.net": ["evil.deno.net"],
  "duckdns.org": ["evil.duckdns.org"],
  "dynv6.net": ["evil.dynv6.net"],
  "elasticbeanstalk.com": ["evil.elasticbeanstalk.com", "evil.eu-west-1.elasticbeanstalk.com"],
  "firebaseapp.com": ["evil.firebaseapp.com"],
  "fly.dev": ["evil.fly.dev"],
  "github.io": ["evil.github.io"],
  "gitlab.io": ["evil.gitlab.io"],
  "glitch.me": ["evil.glitch.me"],
  "herokuapp.com": ["evil.herokuapp.com"],
  "hf.space": ["evil.hf.space", "evil.static.hf.space"],
  "hopto.org": ["evil.hopto.org"],
  "loca.lt": ["evil.loca.lt"],
  "netlify.app": ["evil.netlify.app"],
  "ngrok-free.app": ngrokOwners("ngrok-free.app"),
  "ngrok-free.dev": ngrokOwners("ngrok-free.dev"),
  "ngrok.app": ngrokOwners("ngrok.app"),
  "ngrok.dev": ngrokOwners("ngrok.dev"),
  "ngrok.io": ngrokOwners("ngrok.io"),
  "ondigitalocean.app": ["evil.ondigitalocean.app"],
  "onrender.com": ["evil.onrender.com"],
  "pages.dev": ["evil.pages.dev"],
  "r2.dev": ["evil.r2.dev"],
  "repl.co": ["evil.repl.co"],
  "replit.app": ["evil.replit.app"],
  "replit.dev": ["evil.spock.replit.dev"],
  "run.app": ["evil.run.app", "evil.a.run.app", "evil.europe-west1.run.app", "evil.europe-west10.run.app"],
  "surge.sh": ["evil.surge.sh"],
  "sytes.net": ["evil.sytes.net"],
  "trycloudflare.com": ["evil.trycloudflare.com"],
  "ts.net": ["evil.ts.net"],
  "up.railway.app": ["evil.up.railway.app"],
  "vercel.app": ["evil.vercel.app"],
  "web.app": ["evil.web.app"],
  "wixsite.com": ["evil.wixsite.com"],
  "wordpress.com": ["evil.wordpress.com"],
  "workers.dev": ["evil.workers.dev"],
  "zapto.org": ["evil.zapto.org"],
};

test("every shared hosting name shows who owns the address under it", () => {
  assert.deepEqual(Object.keys(SHARED_HOSTING).sort(), Object.keys(OWNERS_BY_HOSTING).sort());
  for (const owner of Object.values(OWNERS_BY_HOSTING).flat()) assert.equal(hostEnd(`https://bank.test.${owner}/x`), owner, owner);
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

test("a memory route is known by its path, however it is written", () => {
  const server = "https://brain.example";
  for (const path of ["/v1/artybox/memory", "/v1/artybox/memory?x=1", "/v1/artybox/memory/facts/f1", "/arty/v1/artybox/memory/undo", "/v1/artybox/%6Demory/facts", "/v1//artybox/memory", "/v1/artybox%2Fmemory", "/v1/artybox/x/../memory", "/%"]) assert.equal(isMemoryRoute(server + path), true, path);
  for (const path of ["/", "/v1/chat/completions", "/v1/artybox/jobs", "/v1/artybox/memoryless", "/v1/models?of=/v1/artybox/memory"]) assert.equal(isMemoryRoute(server + path), false, path);
  assert.equal(isMemoryRoute("blob:artybox://app/1"), false);
});

test("a memory route is known in capitals, with dots, with parameters and when it is escaped more than once", () => {
  const server = "https://brain.example";
  const disguised = ["/v1/artybox/MEMORY", "/V1/ArtyBox/memory/facts", "/v1/artybox/.%2Fmemory", "/v1/artybox/x%2F..%2Fmemory", "/v1/artybox/memory/..%2Fjobs", "/v1/artybox/memory;a=1", "/v1/artybox;a=1/memory/facts", "/v1/artybox/memory%3Ba=1", "/v1/artybox/%256Demory", "/v1/artybox/%25256Demory", "/v1/artybox%5Cmemory"];
  for (const path of disguised) assert.equal(isMemoryRoute(server + path), true, path);
  for (const path of ["/v1/artybox/%FF", "/v1/artybox/%E0%A4", `/v1/artybox/%${"25".repeat(20)}6Dobs`]) assert.equal(isMemoryRoute(server + path), true, path);
  for (const path of ["/models/100%25.vrm", "/models/caf%C3%A9;v=2.vrm", "/v1/artybox/jobs;of=memory", "/v1/artybox/%256Dobs", "/v1/artybox/x/memory"]) assert.equal(isMemoryRoute(server + path), false, path);
});

test("a memory route is known with hidden characters, a space or a question mark behind an escape", () => {
  const server = "https://brain.example";
  for (const path of ["/v1/artybox/memory;a%0Ab", "/v1/artybox/memory;a%E2%80%A8b/facts", "/v1/artybox/memory%0A", "/v1/artybox/memory%20", "/v1/artybox/memory%3Fx", "/v1/artybox/memory%23x", "/v1/artybox/memory%00", "/v1/artybox/%20memory%09/facts", "/v1/artybox%20/memory", "/v1/artybox/memory%C2%A0", "/v1/artybox/mem%0Aory", "/v1/artybox/x%2F..%0A%2Fmemory", "/v1/artybox/memory%3Fx/..%2F..%2Fjobs"]) assert.equal(isMemoryRoute(server + path), true, path);
  for (const path of ["/v1/artybox/jobs%0A", "/v1/artybox/jobs%20", "/v1/artybox/jobs%3Fof=memory", "/v1/artybox/memory%20less", "/models/my%20hat.vrm"]) assert.equal(isMemoryRoute(server + path), false, path);
});
