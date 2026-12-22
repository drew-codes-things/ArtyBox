import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { ASSET_ID, HIDDEN_SCENE, STALE_AFTER_MS, STREAM_ROUTE, assetsOf, parseScene, type Scene } from "../src/mirror/message.ts";
import { PUBLISHER_HEADER } from "../src/mirror/publisher.ts";
import { DESKTOP_VRM_BYTES } from "../src/vrmfile.ts";

const MAX_FRAME_BYTES = 256 * 1024;
const MAX_ASSET_BYTES = DESKTOP_VRM_BYTES;
const MAX_STORED_BYTES = DESKTOP_VRM_BYTES + 128 * 1024 * 1024;
const MAX_ASSETS = 24;
const MAX_VIEWERS = 8;
const LOOPBACK_ADDRESS = /^(::1|(::ffff:)?127(\.\d{1,3}){3})$/;
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i;
const FORWARDING_HEADERS = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "cf-connecting-ip"];

export function isLocalRequest(method: string, address: string | undefined, headers: IncomingMessage["headers"]): boolean {
  const host = headers.host ?? "";
  if (!address || !LOOPBACK_ADDRESS.test(address) || !LOOPBACK_HOST.test(host)) return false;
  if (FORWARDING_HEADERS.some((name) => headers[name] !== undefined)) return false;
  const site = headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return false;
  const origin = headers.origin;
  if (origin === undefined) return method === "GET";
  return origin === `http://${host}` || origin === `https://${host}`;
}

function answer(response: ServerResponse, status: number, body: unknown = {}): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size <= maxBytes) chunks.push(chunk as Buffer);
  }
  return size <= maxBytes ? Buffer.concat(chunks) : null;
}

export class MirrorRelay {
  private publisher: string | null = null;
  private sequence = 0;
  private scene: Scene = HIDDEN_SCENE;
  private sceneAt = -Infinity;
  private readonly assets = new Map<string, Buffer>();
  private readonly viewers = new Set<ServerResponse>();

  constructor(private readonly now: () => number = Date.now) {}

  async handle(path: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? "";
    if (!isLocalRequest(method, request.socket.remoteAddress, request.headers)) return answer(response, 403);
    const [route, id] = path.split("?")[0].split("/");
    if (method === "GET" && route === "events") return this.subscribe(response);
    if (method === "GET" && route === "asset") return this.serveAsset(id ?? "", response);
    const sender = request.headers[PUBLISHER_HEADER];
    if (typeof sender !== "string" || !ASSET_ID.test(sender)) return answer(response, 400);
    if (method === "POST" && route === "claim") return this.claim(sender, response);
    if (sender !== this.publisher) return answer(response, 409);
    if (method === "POST" && route === "release") return this.release(response);
    if (method === "POST" && route === "frame") return this.acceptFrame(request, response);
    if (method === "PUT" && route === "asset") return this.acceptAsset(id ?? "", request, response);
    answer(response, 404);
  }

  private claim(sender: string, response: ServerResponse): void {
    this.reset();
    this.publisher = sender;
    answer(response, 200);
  }

  private release(response: ServerResponse): void {
    this.reset();
    this.publisher = null;
    answer(response, 200);
  }

  private reset(): void {
    this.sequence = 0;
    this.assets.clear();
    this.show(HIDDEN_SCENE);
  }

  private async acceptFrame(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const sender = this.publisher;
    const body = await readBody(request, MAX_FRAME_BYTES);
    if (!body) return answer(response, 413);
    let frame: { seq?: unknown; scene?: unknown } | null;
    try {
      frame = JSON.parse(body.toString("utf8")) as { seq?: unknown; scene?: unknown } | null;
    } catch {
      return answer(response, 400);
    }
    const scene = parseScene(frame?.scene);
    if (!scene || typeof frame?.seq !== "number") return answer(response, 400);
    if (sender !== this.publisher) return answer(response, 409);
    if (frame.seq > this.sequence) {
      this.sequence = frame.seq;
      this.show(scene);
    }
    answer(response, 200, { viewers: this.viewers.size, missing: assetsOf(this.scene).filter((id) => !this.assets.has(id)) });
  }

  private async acceptAsset(id: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!ASSET_ID.test(id)) return answer(response, 400);
    const sender = this.publisher;
    const body = await readBody(request, MAX_ASSET_BYTES);
    if (!body) return answer(response, 413);
    if (sender !== this.publisher) return answer(response, 409);
    this.assets.delete(id);
    this.assets.set(id, body);
    this.evict(new Set([id, ...assetsOf(this.scene)]));
    answer(response, 200);
  }

  private evict(keep: ReadonlySet<string>): void {
    let stored = [...this.assets.values()].reduce((total, asset) => total + asset.length, 0);
    for (const [id, asset] of this.assets) {
      if (stored <= MAX_STORED_BYTES && this.assets.size <= MAX_ASSETS) return;
      if (keep.has(id)) continue;
      this.assets.delete(id);
      stored -= asset.length;
    }
  }

  private serveAsset(id: string, response: ServerResponse): void {
    const asset = this.assets.get(id);
    if (!asset) return answer(response, 404);
    response.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(asset);
  }

  private subscribe(response: ServerResponse): void {
    if (this.viewers.size >= MAX_VIEWERS) return answer(response, 503);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    this.viewers.add(response);
    response.on("close", () => this.viewers.delete(response));
    this.write(response, this.now() - this.sceneAt < STALE_AFTER_MS ? this.deliverable(this.scene) : HIDDEN_SCENE);
  }

  private show(scene: Scene): void {
    this.scene = scene;
    this.sceneAt = this.now();
    for (const viewer of this.viewers) this.write(viewer, this.deliverable(scene));
  }

  private deliverable(scene: Scene): Scene {
    if (!scene.visible) return scene;
    if (!this.assets.has(scene.model)) return HIDDEN_SCENE;
    return { ...scene, items: scene.items.filter((item) => this.assets.has(item.asset)) };
  }

  private write(viewer: ServerResponse, scene: Scene): void {
    if (scene.visible && viewer.writableNeedDrain) return;
    viewer.write(`data: ${JSON.stringify(scene)}\n\n`);
  }
}

export function relayMiddleware(relay: MirrorRelay, base: string): (request: IncomingMessage, response: ServerResponse, next: () => void) => void {
  const prefix = `${base.startsWith("/") ? base : "/"}${STREAM_ROUTE}`;
  return (request, response, next) => {
    if (!request.url?.startsWith(prefix)) return next();
    relay.handle(request.url.slice(prefix.length), request, response).catch(() => response.destroy());
  };
}

export function mirrorRelay(): Plugin {
  let base = "/";
  return {
    name: "artybox-mirror-relay",
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use(relayMiddleware(new MirrorRelay(), base));
    },
    configurePreviewServer(server) {
      server.middlewares.use(relayMiddleware(new MirrorRelay(), base));
    },
  };
}
