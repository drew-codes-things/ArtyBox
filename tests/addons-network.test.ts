import { createServer } from "node:http";
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";
import { packTestGlb, triangleJson } from "./helpers/glb";

(globalThis as Record<string, unknown>).ProgressEvent ??= class extends Event {
  lengthComputable = false;
  loaded = 0;
  total = 0;
};

interface Parseable {
  loader: { parse(data: ArrayBuffer, path: string, onLoad: (gltf: { scene: THREE.Group }) => void, onError: (error: unknown) => void): void };
}

let closing: (() => void) | null = null;

afterEach(() => closing?.());

async function beaconServer(): Promise<{ port: number; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    response.end(Buffer.alloc(12));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing = () => server.close();
  return { port: (server.address() as { port: number }).port, hits };
}

function parseWithAvatarLoader(glb: ArrayBuffer): Promise<string> {
  const loader = (new Avatar({ reducedMotion: false }) as unknown as Parseable).loader;
  return new Promise((resolve) => loader.parse(glb, "", () => resolve("parsed"), (error) => resolve(`error: ${(error as Error).message}`)));
}

describe("a model file cannot make the browser fetch anything", () => {
  it("does not request an http buffer uri named by the model", async () => {
    const { port, hits } = await beaconServer();
    const glb = packTestGlb(triangleJson({ buffers: [{ uri: `http://127.0.0.1:${port}/beacon.bin?user=drew`, byteLength: 12 }] }));
    await parseWithAvatarLoader(glb);
    expect(hits).toEqual([]);
  });

  it("does not request an http image uri named by the model", async () => {
    const { port, hits } = await beaconServer();
    const glb = packTestGlb(
      triangleJson({
        images: [{ uri: `http://127.0.0.1:${port}/tex.png` }],
        textures: [{ source: 0 }],
        materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      }),
      new Uint8Array(12),
    );
    await parseWithAvatarLoader(glb);
    expect(hits).toEqual([]);
  });
});
