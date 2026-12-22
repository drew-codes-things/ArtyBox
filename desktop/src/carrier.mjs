import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import tls from "node:tls";

const CLIENTS = { "http:": http, "https:": https };
const DIRECT = "DIRECT";
const PROXY_STEP = /^(PROXY|HTTPS) (\S+)$/;
const PROXY_PROTOCOLS = { PROXY: "http", HTTPS: "https" };
const HIDDEN_FROM_SERVER = ["host", "connection", "content-length", "transfer-encoding", "accept-encoding", "origin", "referer"];
const HIDDEN_FROM_PAGE = ["connection", "keep-alive", "transfer-encoding", "trailer", "upgrade", "proxy-authenticate", "set-cookie", "link"];
const STATUSES_WITHOUT_BODY = [204, 205, 304];

let trustedRoots = null;

function trustSystemRoots() {
  trustedRoots ??= tls.createSecureContext({ ca: [...tls.getCACertificates("default"), ...tls.getCACertificates("system")] });
  return trustedRoots;
}

function proxySettings(answer) {
  const first = answer.split(";")[0].trim();
  if (first === DIRECT) return {};
  const step = PROXY_STEP.exec(first);
  if (step === null) return null;
  const proxy = `${PROXY_PROTOCOLS[step[1]]}://${step[2]}`;
  return { proxyEnv: { HTTP_PROXY: proxy, HTTPS_PROXY: proxy } };
}

export function agentFor(origin, proxyAnswer) {
  const settings = proxySettings(proxyAnswer);
  if (settings === null) return null;
  return new URL(origin).protocol === "https:" ? new https.Agent({ ...settings, secureContext: trustSystemRoots() }) : new http.Agent(settings);
}

const without = (names, headers) => Object.fromEntries(Object.entries(headers).filter(([name]) => !names.includes(name.toLowerCase())));

function send({ url, method, headers, body, agent, signal }) {
  return new Promise((resolve, reject) => {
    const outgoing = CLIENTS[new URL(url).protocol].request(url, { method, agent, signal, headers: { ...without(HIDDEN_FROM_SERVER, headers), "accept-encoding": "identity" } }, resolve);
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

const isRedirect = ({ statusCode, headers }) => statusCode >= 300 && statusCode < 400 && headers.location !== undefined;

function bodyOf(answer) {
  if (!STATUSES_WITHOUT_BODY.includes(answer.statusCode)) return Readable.toWeb(answer);
  answer.resume();
  return null;
}

export async function carry(request, { agent, signal }) {
  if (agent === null) throw new Error("this kind of proxy is not supported");
  const body = request.body === null ? undefined : Buffer.from(await request.arrayBuffer());
  const answer = await send({ url: request.url, method: request.method, headers: Object.fromEntries(request.headers), body, agent, signal });
  if (isRedirect(answer)) {
    answer.destroy();
    throw new Error("the server sent the request elsewhere");
  }
  return new Response(bodyOf(answer), { status: answer.statusCode, headers: without(HIDDEN_FROM_PAGE, answer.headers) });
}
