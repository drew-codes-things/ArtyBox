import { APP_ORIGIN, mayRequest, serverOrigin } from "./rules.mjs";

const PREFLIGHT_METHOD = "OPTIONS";
const PREFLIGHT_STATUS = "HTTP/1.1 204 No Content";
const PAGE_REQUEST_HEADERS = "authorization, content-type, accept";
const PAGE_REQUEST_METHODS = "GET, POST";
const DEAD_END = "http://127.0.0.1:1";
const NO_LOOPBACK_EXCEPTION = "<-loopback>";
const DEFAULT_PORTS = { "http:": 80, "https:": 443 };

export function withoutOrigin(headers) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== "origin"));
}

export function openedToPage(headers) {
  const kept = Object.entries(headers ?? {}).filter(([name]) => !name.toLowerCase().startsWith("access-control-"));
  return {
    ...Object.fromEntries(kept),
    "Access-Control-Allow-Origin": [APP_ORIGIN],
    "Access-Control-Allow-Headers": [PAGE_REQUEST_HEADERS],
    "Access-Control-Allow-Methods": [PAGE_REQUEST_METHODS],
  };
}

function onlyWayOut(origin) {
  const { protocol, hostname, port } = new URL(origin);
  return `${protocol}//${hostname}:${port || DEFAULT_PORTS[protocol]}`;
}

export class ServerGate {
  #origin = null;
  #session = null;
  #lastChange = Promise.resolve();

  constructor(findProxy) {
    this.findProxy = findProxy;
  }

  open(origin) {
    const change = this.#lastChange.then(async () => {
      const isDirect = (await this.findProxy(origin)) === "DIRECT";
      await (isDirect ? this.#closeWaysOut(onlyWayOut(origin)) : this.#session.setProxy({ mode: "system" }));
      this.#origin = origin;
    });
    this.#lastChange = change.catch(() => undefined);
    return change;
  }

  #closeWaysOut(...exceptions) {
    return this.#session.setProxy({ mode: "fixed_servers", proxyRules: DEAD_END, proxyBypassRules: [NO_LOOPBACK_EXCEPTION, ...exceptions].join(";") });
  }

  allows(address) {
    return mayRequest(address, this.#origin);
  }

  isServer(address) {
    return this.#origin !== null && serverOrigin(address) === this.#origin;
  }

  guard(session) {
    this.#session = session;
    session.webRequest.onBeforeRequest((details, done) => done({ cancel: !this.allows(details.url) }));
    session.webRequest.onBeforeSendHeaders((details, done) => {
      done(this.isServer(details.url) ? { requestHeaders: withoutOrigin(details.requestHeaders) } : {});
    });
    session.webRequest.onHeadersReceived((details, done) => {
      if (!this.isServer(details.url)) return done({});
      const responseHeaders = openedToPage(details.responseHeaders);
      return done(details.method === PREFLIGHT_METHOD ? { responseHeaders, statusLine: PREFLIGHT_STATUS } : { responseHeaders });
    });
    return this.#closeWaysOut();
  }
}
