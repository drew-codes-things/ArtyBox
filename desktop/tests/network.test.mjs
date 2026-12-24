import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { ServerGate, switchOffNameLookups } from "../src/network.mjs";

const OTHER = "https://brain.example";
const DIRECT = async () => "DIRECT";
const FAILED = { type: "error", status: 0 };

const seen = [];
const closed = [];
let server;
let address;

function reply(request, response) {
  response.on("close", () => closed.push(request.url));
  if (request.url === "/moved") return response.writeHead(302, { Location: "/plain" }).end();
  if (request.url === "/made") return response.writeHead(201, { Location: "/plain" }).end("made");
  if (request.url === "/empty") return response.writeHead(204).end();
  if (request.url === "/never") return undefined;
  if (request.url === "/open") return response.writeHead(200).write("first");
  return response.writeHead(404, { "Set-Cookie": "a=b", Link: "<https://x.example>; rel=preconnect", "X-Kind": "plain" }).end("answer");
}

before(async () => {
  server = createServer(async (request, response) => {
    const pieces = await request.toArray();
    seen.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(pieces).toString() });
    reply(request, response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  seen.length = 0;
  closed.length = 0;
});

async function guarded(gate, mayPass) {
  const listeners = {};
  const carriers = {};
  const proxies = [];
  const webRequest = Object.fromEntries(["onBeforeRequest", "onCompleted", "onErrorOccurred"].map((name) => [name, (run) => (listeners[name] = run)]));
  await gate.guard({ webRequest, protocol: { handle: (scheme, run) => (carriers[scheme] = run) }, setProxy: async (config) => void proxies.push(config) }, mayPass);
  let lastId = 0;
  const begin = (url, method = "GET") => {
    let answer;
    lastId += 1;
    listeners.onBeforeRequest({ id: lastId, url, method }, (given) => (answer = given));
    return { id: lastId, ...answer };
  };
  const ask = (url, init) => carriers[new URL(url).protocol.slice(0, -1)](new Request(url, init));
  return { begin, ask, listeners, proxies };
}

async function openGate(findProxy = DIRECT, origin = address) {
  const gate = new ServerGate(findProxy);
  const guard = await guarded(gate);
  await gate.open(origin);
  return { gate, ...guard };
}

const outcome = ({ type, status }) => ({ type, status });

async function until(probe) {
  const deadline = Date.now() + 5000;
  while (!probe() && Date.now() < deadline) await sleep(10);
  assert.ok(probe());
}

test("the browser finds no name at all", () => {
  const switches = [];
  switchOffNameLookups({ appendSwitch: (...given) => switches.push(given) });
  assert.deepEqual(switches, [["host-resolver-rules", "MAP * ~NOTFOUND"]]);
});

test("requests are stopped until a server is chosen, and only that one opens", async () => {
  const gate = new ServerGate(DIRECT);
  const { begin, ask } = await guarded(gate);
  assert.equal(begin(`${address}/plain`).cancel, true);
  assert.deepEqual(outcome(await ask(`${address}/plain`)), FAILED);
  await gate.open(address);
  assert.equal(begin(`${address}/plain`).cancel, false);
  assert.equal((await ask(`${address}/plain`)).status, 404);
  await gate.open(OTHER);
  assert.equal(begin(`${address}/plain`).cancel, true);
  assert.deepEqual(outcome(await ask(`${address}/plain`)), FAILED);
  assert.equal(seen.length, 1);
});

test("traffic that passes no request guard has no way out, whatever proxy the computer uses", async () => {
  for (const findProxy of [DIRECT, async () => "PROXY proxy.example:8080"]) {
    const { proxies } = await openGate(findProxy);
    assert.deepEqual(proxies, [{ mode: "fixed_servers", proxyRules: "http://127.0.0.1:1", proxyBypassRules: "<-loopback>" }]);
  }
});

test("a session with fewer rights is refused an address before it is asked and when it is carried", async () => {
  const gate = new ServerGate(DIRECT);
  const { begin, ask } = await guarded(gate, (url) => !url.endsWith("/private"));
  await gate.open(address);
  assert.deepEqual([begin(`${address}/private`).cancel, begin(`${address}/plain`).cancel], [true, false]);
  assert.deepEqual(outcome(await ask(`${address}/private`)), FAILED);
  assert.equal((await ask(`${address}/plain`)).status, 404);
  assert.deepEqual(seen.map(({ url }) => url), ["/plain"]);
});

test("two servers opened at once end with the later one", async () => {
  const waits = [() => sleep(20, "DIRECT"), DIRECT];
  const gate = new ServerGate(() => waits.shift()());
  await guarded(gate);
  await Promise.all([gate.open(address), gate.open(OTHER)]);
  assert.equal(gate.isServer(`${OTHER}/x`), true);
});

test("a request reaches the server whole, and only its answer comes back", async () => {
  const { ask } = await openGate();
  const answer = await ask(`${address}/plain`, { method: "POST", headers: { Authorization: "Bearer made-up", Origin: "artybox://app", Referer: "artybox://app/" }, body: "question" });
  assert.deepEqual([answer.status, await answer.text()], [404, "answer"]);
  assert.equal(answer.headers.get("x-kind"), "plain");
  for (const name of ["set-cookie", "link"]) assert.equal(answer.headers.has(name), false, name);
  const [{ method, headers, body }] = seen;
  assert.deepEqual([method, body, headers.authorization, headers["content-length"]], ["POST", "question", "Bearer made-up", "8"]);
  for (const name of ["origin", "referer", "transfer-encoding"]) assert.equal(name in headers, false, name);
});

test("a redirect is not followed, and an answer may be empty", async () => {
  const { ask } = await openGate();
  assert.deepEqual(outcome(await ask(`${address}/moved`)), FAILED);
  assert.deepEqual(seen.map(({ url }) => url), ["/moved"]);
  assert.equal((await ask(`${address}/made`)).status, 201);
  assert.equal((await ask(`${address}/empty`)).body, null);
});

test("a request the page gives up is ended at the server, before and during the answer", async () => {
  const { begin, ask, listeners } = await openGate();
  const kept = begin(`${address}/plain`);
  const { id } = begin(`${address}/never`);
  const waiting = ask(`${address}/never`);
  await until(() => seen.length === 1);
  listeners.onCompleted({ id: kept.id });
  assert.deepEqual(closed, []);
  listeners.onErrorOccurred({ id });
  assert.deepEqual(outcome(await waiting), FAILED);
  await until(() => closed.includes("/never"));
  const { body } = await ask(`${address}/open`);
  await body.cancel();
  await until(() => closed.includes("/open"));
});

test("a server behind the computer's own proxy is reached through it", async () => {
  const { ask } = await openGate(async () => `PROXY ${new URL(address).host}; DIRECT`, "http://brain.invalid");
  assert.equal(await (await ask("http://brain.invalid/plain")).text(), "answer");
  assert.equal(seen[0].url, "http://brain.invalid/plain");
});

test("a request for another server is not carried, even past the request guard", async () => {
  const reached = [];
  const other = createServer((request, response) => {
    reached.push(request.url);
    response.end();
  });
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  const { ask } = await openGate();
  assert.deepEqual(outcome(await ask(`http://127.0.0.1:${other.address().port}/elsewhere`)), FAILED);
  other.close();
  assert.deepEqual(reached, []);
});

test("an HTTPS proxy is spoken to over TLS", async (context) => {
  const firstBytes = [];
  const proxy = createSocketServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", (piece) => {
      firstBytes.push(piece[0]);
      socket.destroy();
    });
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  context.after(() => proxy.close());
  const { ask } = await openGate(async () => `HTTPS 127.0.0.1:${proxy.address().port}`, "http://brain.invalid");
  assert.deepEqual(outcome(await ask("http://brain.invalid/plain")), FAILED);
  assert.deepEqual(firstBytes, [0x16]);
});

test("of two requests for the same address, giving one up ends only that one", async () => {
  const { begin, ask, listeners } = await openGate();
  const url = `${address}/never`;
  const first = begin(url);
  const second = begin(url);
  let isFirstOver = false;
  const firstAnswer = ask(url).finally(() => (isFirstOver = true));
  const secondAnswer = ask(url);
  await until(() => seen.length === 2);
  listeners.onErrorOccurred({ id: second.id });
  assert.deepEqual(outcome(await secondAnswer), FAILED);
  assert.equal(isFirstOver, false);
  listeners.onErrorOccurred({ id: first.id });
  assert.deepEqual(outcome(await firstAnswer), FAILED);
});

test("a kind of proxy the app cannot use is not passed by", async () => {
  const { ask } = await openGate(async () => "SOCKS5 127.0.0.1:1080; DIRECT");
  assert.deepEqual(outcome(await ask(`${address}/plain`)), FAILED);
  assert.deepEqual(seen, []);
});
