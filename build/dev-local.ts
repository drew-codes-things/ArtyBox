import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import type { Plugin } from "vite";

export const DEV_LOCAL_PREFIXES = ["/local-assets/", "/config.local.json"];
const CONTENT_TYPES: Record<string, string> = { ".json": "application/json", ".vrm": "model/gltf-binary", ".vrma": "model/gltf-binary" };

export function resolveLocalFile(root: string, urlPath: string): string | null {
  const base = resolve(root);
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }
  const target = resolve(join(base, decoded));
  const allowed = target === join(base, "config.local.json") || target.startsWith(join(base, "local-assets") + sep);
  return allowed ? target : null;
}

export function devLocalFiles(): Plugin {
  let root = "";
  const serve = (request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    const url = request.url ?? "";
    if (!DEV_LOCAL_PREFIXES.some((prefix) => url.startsWith(prefix))) return next();
    const file = resolveLocalFile(root, url);
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("Content-Type", CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream");
    response.setHeader("Cache-Control", "no-store");
    createReadStream(file).pipe(response);
  };
  return {
    name: "artybox-dev-local-files",
    apply: "serve",
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use(serve);
    },
  };
}
