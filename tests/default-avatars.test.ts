import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUNDLED_AVATARS } from "../build/bundled-avatars";
import { modelFileProblem } from "../src/addons/modelguard";
import { DEFAULT_VRM_URL, PLACEHOLDER_VRM_URL } from "../src/config";
import { MAX_VRM_BYTES } from "../src/vrmfile";

const PUBLIC_DIR = join(import.meta.dirname, "..", "public");
const PLACEHOLDER_SCRIPT = "../scripts/make-placeholder-vrm.mjs";
const GLB_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const USAGE_LIMITS: [string, string][] = [
  ["allowAntisocialOrHateUsage", "antisocial or hate"],
  ["allowExcessivelyViolentUsage", "excessively violent"],
  ["allowExcessivelySexualUsage", "excessively sexual"],
  ["allowPoliticalOrReligiousUsage", "political or religious"],
];

function bundledBytes(path: string): Uint8Array {
  return new Uint8Array(readFileSync(join(PUBLIC_DIR, path)));
}

function vrmMeta(bytes: Uint8Array): Record<string, unknown> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(GLB_HEADER_BYTES, true);
  const jsonStart = GLB_HEADER_BYTES + CHUNK_HEADER_BYTES;
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(jsonStart, jsonStart + jsonLength))) as {
    extensions?: { VRMC_vrm?: { meta?: Record<string, unknown> } };
  };
  return json.extensions?.VRMC_vrm?.meta ?? {};
}

describe("the bundled default characters", () => {
  it("are the default character and the placeholder, in that order", () => {
    expect(BUNDLED_AVATARS.map((avatar) => avatar.path)).toEqual(["avatars/default.vrm", "avatars/placeholder.vrm"]);
    expect(DEFAULT_VRM_URL).toBe(`/${BUNDLED_AVATARS[0].path}`);
    expect(PLACEHOLDER_VRM_URL).toBe(`/${BUNDLED_AVATARS[1].path}`);
  });

  for (const avatar of BUNDLED_AVATARS) {
    describe(avatar.path, () => {
      const bytes = bundledBytes(avatar.path);

      it("matches its pinned sha256", () => {
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(avatar.sha256);
      });

      it("passes the model guard", () => {
        expect(modelFileProblem(bytes)).toBeNull();
      });

      it("fits under the character size cap", () => {
        expect(bytes.length).toBeLessThanOrEqual(MAX_VRM_BYTES);
      });

      it("lets everyone use, redistribute and change it", () => {
        const meta = vrmMeta(bytes);
        expect(meta.avatarPermission).toBe("everyone");
        expect(meta.allowRedistribution).toBe(true);
        expect(meta.modification).toBe("allowModificationRedistribution");
        expect(meta.commercialUsage).toBe("corporation");
      });
    });
  }

  it("names in NOTICE the licence each file declares, and the use the default's licence forbids", () => {
    const notice = readFileSync(join(import.meta.dirname, "..", "NOTICE"), "utf8").replace(/\s+/g, " ");
    for (const avatar of BUNDLED_AVATARS) {
      const meta = vrmMeta(bundledBytes(avatar.path));
      const fileName = avatar.path.split("/").pop()!;
      const entry = notice.slice(notice.indexOf(`- ${fileName}`)).split(" - ")[0]!;
      expect(String(meta.licenseUrl)).toMatch(/vrm\.dev\/licenses\/1\.0/);
      expect(entry).toContain("VRM Public License 1.0");
      expect(entry).not.toContain("Apache");
      for (const [flag, words] of USAGE_LIMITS) {
        if (meta[flag] !== true) expect(entry).toMatch(new RegExp(`not allow.*${words}`));
      }
    }
  });

  it("ships the placeholder exactly as the generator makes it", async () => {
    const module = (await import(PLACEHOLDER_SCRIPT)) as { buildPlaceholderVrm(): Uint8Array };
    expect(Buffer.from(module.buildPlaceholderVrm()).equals(Buffer.from(bundledBytes(BUNDLED_AVATARS[1].path)))).toBe(true);
  });
});
