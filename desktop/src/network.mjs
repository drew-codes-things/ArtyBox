import { agentFor, carry } from "./carrier.mjs";
import { mayRequest, serverOrigin } from "./rules.mjs";

const DEAD_END = "http://127.0.0.1:1";
const NO_LOOPBACK_EXCEPTION = "<-loopback>";
const NO_NAME_IS_FOUND = "MAP * ~NOTFOUND";
const CARRIED_SCHEMES = ["http", "https"];

export function switchOffNameLookups(commandLine) {
  commandLine.appendSwitch("host-resolver-rules", NO_NAME_IS_FOUND);
}

export class ServerGate {
  #origin = null;
  #agent = null;
  #underWay = new Map();
  #lastChange = Promise.resolve();

  constructor(findProxy) {
    this.findProxy = findProxy;
  }

  open(origin) {
    const change = this.#lastChange.then(async () => {
      this.#agent = agentFor(origin, await this.findProxy(origin));
      this.#origin = origin;
    });
    this.#lastChange = change.catch(() => undefined);
    return change;
  }

  allows(address) {
    return mayRequest(address, this.#origin);
  }

  isServer(address) {
    return this.#origin !== null && serverOrigin(address) === this.#origin;
  }

  #begin({ id, url, method }) {
    this.#underWay.set(id, { url, method, isCarried: false, stopper: new AbortController() });
  }

  #end(id, isBroken) {
    const entry = this.#underWay.get(id);
    this.#underWay.delete(id);
    if (isBroken) entry?.stopper.abort();
  }

  #signalFor({ url, method }) {
    const entry = [...this.#underWay.values()].find((candidate) => !candidate.isCarried && candidate.url === url && candidate.method === method);
    if (entry === undefined) return undefined;
    entry.isCarried = true;
    return entry.stopper.signal;
  }

  async #answer(request, mayPass) {
    if (!this.isServer(request.url) || !mayPass(request.url)) return Response.error();
    const signal = this.#signalFor(request);
    try {
      return await carry(request, { agent: this.#agent, signal });
    } catch (error) {
      if (!signal?.aborted) console.error("ArtyBox got no answer from the server:", error.code ?? error.message);
      return Response.error();
    }
  }

  guard(session, mayPass = () => true) {
    session.webRequest.onBeforeRequest((details, done) => {
      const isAllowed = this.allows(details.url) && mayPass(details.url);
      if (isAllowed && this.isServer(details.url)) this.#begin(details);
      done({ cancel: !isAllowed });
    });
    session.webRequest.onCompleted(({ id }) => this.#end(id, false));
    session.webRequest.onErrorOccurred(({ id }) => this.#end(id, true));
    for (const scheme of CARRIED_SCHEMES) session.protocol.handle(scheme, (request) => this.#answer(request, mayPass));
    return session.setProxy({ mode: "fixed_servers", proxyRules: DEAD_END, proxyBypassRules: NO_LOOPBACK_EXCEPTION });
  }
}
