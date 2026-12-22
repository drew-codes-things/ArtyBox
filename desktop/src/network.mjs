import { APP_ORIGIN, mayRequest, serverOrigin } from "./rules.mjs";

const PREFLIGHT_METHOD = "OPTIONS";
const PREFLIGHT_STATUS = "HTTP/1.1 204 No Content";
const PAGE_REQUEST_HEADERS = "authorization, content-type, accept";
const PAGE_REQUEST_METHODS = "GET, POST";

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

export class ServerGate {
  #origin = null;

  open(origin) {
    this.#origin = origin;
  }

  allows(address) {
    return mayRequest(address, this.#origin);
  }

  isServer(address) {
    return this.#origin !== null && serverOrigin(address) === this.#origin;
  }

  guard(session) {
    session.webRequest.onBeforeRequest((details, done) => done({ cancel: !this.allows(details.url) }));
    session.webRequest.onBeforeSendHeaders((details, done) => {
      done(this.isServer(details.url) ? { requestHeaders: withoutOrigin(details.requestHeaders) } : {});
    });
    session.webRequest.onHeadersReceived((details, done) => {
      if (!this.isServer(details.url)) return done({});
      const responseHeaders = openedToPage(details.responseHeaders);
      return done(details.method === PREFLIGHT_METHOD ? { responseHeaders, statusLine: PREFLIGHT_STATUS } : { responseHeaders });
    });
  }
}
