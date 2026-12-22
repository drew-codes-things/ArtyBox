import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { APP_HOST, ASK_HOST, isShellPage } from "./rules.mjs";

const INDEX = "index.html";
const PLAIN_SEGMENT = /^[^\\:\0/]+$/;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".vrm": "model/gltf-binary",
};
const FALLBACK_TYPE = "application/octet-stream";
const FILES_A_BUILD_NEVER_HOLDS = ["/config.local.json", "/local-assets/clips/manifest.json"];

const SHARED_POLICY = ["default-src 'none'", "script-src 'self'", "style-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"];
const POLICIES = {
  [APP_HOST]: [...SHARED_POLICY, "img-src 'self' blob: data:", "media-src 'self' blob: data:", "connect-src 'self' blob: data: http: https:"].join("; "),
  [ASK_HOST]: SHARED_POLICY.join("; "),
};

export function contentPolicy(host) {
  return POLICIES[host];
}

export function fileInside(folder, segments) {
  const root = resolve(folder);
  const file = join(root, ...segments);
  return file.startsWith(root + sep) ? file : null;
}

export function fileFor(address, roots) {
  const host = Object.keys(roots).find((candidate) => isShellPage(address, candidate));
  if (host === undefined) return null;
  let path;
  try {
    path = decodeURIComponent(new URL(address).pathname);
  } catch {
    return null;
  }
  const segments = (path === "/" ? INDEX : path.slice(1)).split("/");
  if (!segments.every((segment) => PLAIN_SEGMENT.test(segment) && !/^\.+$/.test(segment))) return null;
  const file = fileInside(roots[host], segments);
  return file === null ? null : { host, file };
}

async function readIfPresent(file) {
  try {
    return await readFile(file);
  } catch (error) {
    if (["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code)) return null;
    throw error;
  }
}

export async function answerFile(request, roots) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const found = fileFor(request.url, roots);
  if (found === null) return new Response(null, { status: 404 });
  const body = await readIfPresent(found.file);
  if (body === null) return new Response(null, { status: FILES_A_BUILD_NEVER_HOLDS.includes(new URL(request.url).pathname) ? 204 : 404 });
  return new Response(body, {
    headers: {
      "Content-Type": TYPES[extname(found.file).toLowerCase()] ?? FALLBACK_TYPE,
      "Content-Security-Policy": contentPolicy(found.host),
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
