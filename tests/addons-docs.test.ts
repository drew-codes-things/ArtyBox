import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADDON_LIMITS, FILE_TYPES } from "../src/addons/format";
import { FILE_TIMEOUT_MS } from "../src/download";
import { MAX_SERVER_LIST_BYTES, OWN_PAGE_HEADER, SERVER_LIBRARY_PATH, SERVER_LIST_TIMEOUT_MS, parseServerOffer } from "../src/addons/server";

describe("the server part of docs/addons.md", () => {
  const whole = readFileSync(join(import.meta.dirname, "..", "docs", "addons.md"), "utf8");
  const DOC = whole.slice(whole.indexOf("## On the server"));

  it("has an example that the client reads in full", () => {
    const example = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(DOC)![1]!) as unknown;
    const offer = parseServerOffer(example, async () => new Blob())!;
    expect(offer.items.map((entry) => entry.credit)).toEqual(["Licence: CC BY 4.0, by Robin"]);
    expect(offer.animations.map((entry) => entry.credit)).toEqual(["Licence: CC0, by Robin"]);
    expect(offer.skipped).toEqual([{ kind: "file", label: "castle.glb", reason: "It is larger than 256 MB." }]);
  });

  it("states the routes, the header and the numbers the code uses", () => {
    for (const route of [`| \`GET ${SERVER_LIBRARY_PATH}\` |`, `| \`GET ${SERVER_LIBRARY_PATH}/{id}\` |`]) expect(DOC).toContain(route);
    expect(DOC).toContain(`\`${OWN_PAGE_HEADER}: 1\``);
    expect(DOC).toContain(`at most ${FILE_TYPES.item.maxBytes / (1024 * 1024)} MB for an item`);
    expect(DOC).toContain(`at most ${FILE_TYPES.animation.maxBytes / (1024 * 1024)} MB for an animation`);
    expect(DOC).toContain(`longer than ${FILE_TIMEOUT_MS / 60000} minutes`);
    expect(DOC).toContain(`reads at most ${MAX_SERVER_LIST_BYTES / (1024 * 1024)} MB`);
    expect(DOC).toContain(`the first ${ADDON_LIMITS.maxFilesScanned} entries`);
    expect(DOC).toContain(`at most ${SERVER_LIST_TIMEOUT_MS / 1000} seconds`);
    expect(DOC).toContain(`At most ${ADDON_LIMITS.maxEntriesPerKind} items`);
  });

  it("no longer calls the client switched off", () => {
    expect(whole).not.toContain("switched off");
  });
});
