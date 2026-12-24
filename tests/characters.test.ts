import { describe, expect, it, vi } from "vitest";
import { DESKTOP_ALLOWANCE, DESKTOP_BRIDGE_NAME, STANDARD_ALLOWANCE, ownAvatarAllowance } from "../src/allowance";
import { LARGE_MODEL_LIMITS, STANDARD_MODEL_LIMITS } from "../src/addons/modelguard";
import { CHARACTER_CHOICE_KEY, CharacterStage, characterChoices, chosenCharacter } from "../src/characters";
import { DownloadLateError, FILE_TIMEOUT_MS } from "../src/download";
import { endlessBody } from "./helpers/slow-body";
import { HOSTED_CHARACTERS_PATH, characterPath, fetchCharacterList, fetchHostedVrm, hostedConfig, parseCharacterList, tooBigCharacter, type CharacterList } from "../src/hosted";
import { DESKTOP_VRM_BYTES, MAX_VRM_BYTES, vrmFileProblem } from "../src/vrmfile";
import type { KeyValueStore } from "../src/config";

const MB = 1024 * 1024;
const HUNDRED_MB = 100 * MB;
const FIRST_ID = "0123456789abcdef";
const SECOND_ID = "fedcba9876543210";
const DESKTOP_SCOPE = { [DESKTOP_BRIDGE_NAME]: { desktop: true } };

function memoryStore(): KeyValueStore {
  const entries = new Map<string, string>();
  return { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => void entries.set(key, value), removeItem: (key) => void entries.delete(key) };
}

const config = { ...hostedConfig("https://arty.example", memoryStore()), apiKey: "k-1", accessHeaders: { "CF-Access-Client-Id": "id-1" } };

type Unfiled = Omit<CharacterList["characters"][number], "file">;

function list(characters: Unfiled[], skipped: CharacterList["skipped"] = []): CharacterList {
  return { characters: characters.map((character) => ({ ...character, file: null })), skipped, manifest: null };
}

describe("ownAvatarAllowance", () => {
  it("gives the desktop app's own window 256 MB and the larger model limits", () => {
    expect(ownAvatarAllowance("native", DESKTOP_SCOPE)).toBe(DESKTOP_ALLOWANCE);
    expect(DESKTOP_ALLOWANCE.maxBytes).toBe(DESKTOP_VRM_BYTES);
    expect(DESKTOP_VRM_BYTES).toBe(256 * MB);
    expect(DESKTOP_ALLOWANCE.model).toBe(LARGE_MODEL_LIMITS);
  });

  it("keeps 64 MB for phones, the iPhone web app and plain browsers", () => {
    expect(ownAvatarAllowance("native", {})).toBe(STANDARD_ALLOWANCE);
    expect(ownAvatarAllowance("native", { ArtyBoxNative: { holdBody: () => "" } })).toBe(STANDARD_ALLOWANCE);
    expect(ownAvatarAllowance("hosted", DESKTOP_SCOPE)).toBe(STANDARD_ALLOWANCE);
    expect(ownAvatarAllowance("standalone", DESKTOP_SCOPE)).toBe(STANDARD_ALLOWANCE);
    expect(STANDARD_ALLOWANCE.maxBytes).toBe(MAX_VRM_BYTES);
    expect(STANDARD_ALLOWANCE.model).toBe(STANDARD_MODEL_LIMITS);
  });

  it("takes only a real true flag, never a size, from the desktop bridge", () => {
    for (const bridge of [{ desktop: "true" }, { desktop: 1 }, null, "desktop", { maxBytes: 1e12 }]) {
      expect(ownAvatarAllowance("native", { [DESKTOP_BRIDGE_NAME]: bridge })).toBe(STANDARD_ALLOWANCE);
    }
    expect(ownAvatarAllowance("native", { [DESKTOP_BRIDGE_NAME]: { desktop: true, maxBytes: 1e12 } }).maxBytes).toBe(DESKTOP_VRM_BYTES);
  });

  it("cannot be raised from the page after it is chosen", () => {
    expect(Object.isFrozen(STANDARD_ALLOWANCE)).toBe(true);
    expect(Object.isFrozen(DESKTOP_ALLOWANCE)).toBe(true);
    expect(() => {
      (STANDARD_ALLOWANCE as { maxBytes: number }).maxBytes = DESKTOP_VRM_BYTES;
    }).toThrow(TypeError);
    expect(STANDARD_ALLOWANCE.maxBytes).toBe(MAX_VRM_BYTES);
  });
});

describe("a VRM picked from disk", () => {
  it("may be 100 MB on desktop and is refused at 100 MB elsewhere", () => {
    expect(vrmFileProblem({ name: "big.vrm", size: HUNDRED_MB }, DESKTOP_ALLOWANCE.maxBytes)).toBeNull();
    expect(vrmFileProblem({ name: "big.vrm", size: HUNDRED_MB }, STANDARD_ALLOWANCE.maxBytes)).toMatch(/larger than 64 MB/);
    expect(vrmFileProblem({ name: "big.vrm", size: HUNDRED_MB })).toMatch(/larger than 64 MB/);
  });

  it("is refused over 256 MB even on desktop", () => {
    expect(vrmFileProblem({ name: "huge.vrm", size: DESKTOP_VRM_BYTES + 1 }, DESKTOP_ALLOWANCE.maxBytes)).toMatch(/larger than 256 MB/);
  });
});

describe("parseCharacterList", () => {
  it("keeps well formed characters and skipped entries", () => {
    const raw = {
      characters: [{ id: FIRST_ID, name: "First", size: 10 }, { id: SECOND_ID, name: "Second", size: HUNDRED_MB }],
      skipped: [{ name: "Huge", reason: "too big", size: 300 * MB }],
    };
    expect(parseCharacterList(raw)).toEqual(list([{ id: FIRST_ID, name: "First", size: 10 }, { id: SECOND_ID, name: "Second", size: HUNDRED_MB }], [{ name: "Huge", size: 300 * MB }]));
  });

  it("drops entries whose id is not a server id or whose fields are malformed", () => {
    const raw = {
      characters: [
        { id: "../character", name: "Path", size: 1 },
        { id: FIRST_ID.toUpperCase(), name: "Upper", size: 1 },
        { id: FIRST_ID, name: "", size: 1 },
        { id: FIRST_ID, name: "Negative", size: -1 },
        { id: FIRST_ID, name: 5, size: 1 },
        { id: SECOND_ID, name: "Fine", size: 1 },
        { id: SECOND_ID, name: "Duplicate", size: 1 },
      ],
      skipped: [{ name: "", size: 1 }, "nope", { name: "Kept", size: 2 }],
    };
    expect(parseCharacterList(raw)).toEqual(list([{ id: SECOND_ID, name: "Fine", size: 1 }], [{ name: "Kept", size: 2 }]));
  });

  it("treats anything that is not a listing as an empty one", () => {
    for (const raw of [null, [], "x", { characters: "x" }]) expect(parseCharacterList(raw)).toEqual(list([]));
  });

  it("strips hidden formatting from names and caps their length", () => {
    const parsed = parseCharacterList({ characters: [{ id: FIRST_ID, name: `a‮b${"c".repeat(200)}`, size: 1 }] });
    expect(parsed.characters[0]!.name).toBe(`ab${"c".repeat(78)}`);
  });
});

describe("fetchCharacterList", () => {
  it("asks the keyed address with the key, the access headers, no redirects and no cache", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ characters: [{ id: FIRST_ID, name: "First", size: 1 }], skipped: [] }) }));
    const result = await fetchCharacterList(config, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(HOSTED_CHARACTERS_PATH, { headers: { "CF-Access-Client-Id": "id-1", Authorization: "Bearer k-1" }, redirect: "error", cache: "no-store" });
    expect(result).toEqual({ kind: "list", list: list([{ id: FIRST_ID, name: "First", size: 1 }]) });
  });

  it("tells an older brain, a refused key and a failure apart", async () => {
    const answering = (status: number) => async () => ({ ok: status < 300, status, json: async () => ({}) });
    expect(await fetchCharacterList(config, answering(404))).toEqual({ kind: "missing" });
    expect(await fetchCharacterList(config, answering(401))).toEqual({ kind: "refused" });
    expect(await fetchCharacterList(config, answering(403))).toEqual({ kind: "refused" });
    expect(await fetchCharacterList(config, answering(503))).toEqual({ kind: "failed", status: 503 });
  });
});

describe("characterPath", () => {
  it("builds the address only from a server id", () => {
    expect(characterPath(FIRST_ID)).toBe(`${HOSTED_CHARACTERS_PATH}/${FIRST_ID}`);
    for (const id of ["../character", "", `${FIRST_ID}/x`, FIRST_ID.toUpperCase()]) expect(() => characterPath(id)).toThrow();
  });
});

describe("fetching a character from the owner's folder", () => {
  const sized = (size: number, pull: (controller: ReadableStreamDefaultController<Uint8Array>) => void) =>
    vi.fn(async () => new Response(new ReadableStream({ pull }, { highWaterMark: 0 }), { headers: { "content-length": String(size) } }));

  it("takes 100 MB on desktop", async () => {
    const fetchImpl = sized(HUNDRED_MB, (controller) => {
      controller.enqueue(new Uint8Array(HUNDRED_MB));
      controller.close();
    });
    const result = await fetchHostedVrm(config, fetchImpl, { path: characterPath(FIRST_ID), maxBytes: DESKTOP_ALLOWANCE.maxBytes });
    expect(result.kind).toBe("file");
    if (result.kind === "file") expect(result.file.size).toBe(HUNDRED_MB);
  });

  it("refuses 100 MB on a phone or a browser before downloading it", async () => {
    const body = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.enqueue(new Uint8Array(HUNDRED_MB)));
    const result = await fetchHostedVrm(config, sized(HUNDRED_MB, body), { path: characterPath(FIRST_ID), maxBytes: STANDARD_ALLOWANCE.maxBytes });
    expect(result).toEqual({ kind: "tooBig", size: HUNDRED_MB });
    expect(body).not.toHaveBeenCalled();
  });

  it("still refuses a body larger than the limit when the length was not given", async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(MAX_VRM_BYTES + 1)));
    expect(await fetchHostedVrm(config, fetchImpl, { path: characterPath(FIRST_ID), maxBytes: MAX_VRM_BYTES })).toEqual({ kind: "tooBig", size: null });
  });

  it("stops at the limit in a file that never ends", async () => {
    const endless = endlessBody(MB);
    let signal: AbortSignal | null = null;
    const result = await fetchHostedVrm(config, async (_url, init) => endless.response((signal = init.signal)), { path: characterPath(FIRST_ID), maxBytes: 4 * MB });
    expect(result).toEqual({ kind: "tooBig", size: null });
    expect(endless.sent()).toBe(5 * MB);
    expect(signal!.aborted).toBe(true);
  });

  it("gives up on a file that is still coming after ten minutes", async () => {
    vi.useFakeTimers();
    try {
      const outcome = vi.fn();
      void fetchHostedVrm(config, async (_url, init) => endlessBody(1, 1000).response(init.signal)).catch(outcome);
      await vi.advanceTimersByTimeAsync(FILE_TIMEOUT_MS - 1);
      expect(outcome).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toHaveBeenCalledWith(new DownloadLateError(FILE_TIMEOUT_MS));
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the size of a character that is too big only when it is known", () => {
    expect(tooBigCharacter(HUNDRED_MB, MAX_VRM_BYTES)).toBe("That character is 100 MB, more than this device loads (64 MB).");
    expect(tooBigCharacter(null, MAX_VRM_BYTES)).toBe("That character is more than this device loads (64 MB).");
  });
});

describe("the character picker", () => {
  const listed = list(
    [{ id: FIRST_ID, name: "First", size: 10 }, { id: SECOND_ID, name: "Second", size: HUNDRED_MB }],
    [{ name: "Huge", size: 300 * MB }],
  );

  it("names why a character cannot be chosen on this device", () => {
    expect(characterChoices(listed, STANDARD_ALLOWANCE.maxBytes)).toEqual([
      { value: FIRST_ID, label: "First", disabled: false },
      { value: SECOND_ID, label: "Second (too big for this device)", disabled: true },
      { value: "", label: "Huge (too big)", disabled: true },
    ]);
  });

  it("lets desktop choose the 100 MB character", () => {
    expect(characterChoices(listed, DESKTOP_ALLOWANCE.maxBytes)[1]).toEqual({ value: SECOND_ID, label: "Second", disabled: false });
  });

  it("brings back the saved choice when it still fits, otherwise the first that fits", () => {
    expect(chosenCharacter(listed, DESKTOP_ALLOWANCE.maxBytes, SECOND_ID)?.id).toBe(SECOND_ID);
    expect(chosenCharacter(listed, STANDARD_ALLOWANCE.maxBytes, SECOND_ID)?.id).toBe(FIRST_ID);
    expect(chosenCharacter(listed, STANDARD_ALLOWANCE.maxBytes, "gone")?.id).toBe(FIRST_ID);
    expect(chosenCharacter(listed, STANDARD_ALLOWANCE.maxBytes, null)?.id).toBe(FIRST_ID);
    expect(chosenCharacter(list([{ id: SECOND_ID, name: "Second", size: HUNDRED_MB }]), STANDARD_ALLOWANCE.maxBytes, null)).toBeNull();
  });

  it("is remembered on the device under its own key", () => {
    expect(CHARACTER_CHOICE_KEY).toBe("artybox.character");
  });
});

describe("the picker follows the character on stage", () => {
  function stage(): { stage: CharacterStage; shown: string[]; saved: string[] } {
    const shown: string[] = [];
    const saved: string[] = [];
    return { stage: new CharacterStage({ showPick: (id) => shown.push(id), savePick: (id) => saved.push(id) }), shown, saved };
  }

  it("shows and saves a folder character once it is on stage", () => {
    const { stage: picks, shown, saved } = stage();
    picks.started(1);
    picks.adopted(1, { kind: "folder", id: "a" });
    expect(shown).toEqual(["a"]);
    expect(saved).toEqual(["a"]);
  });

  it("puts the picker back to the shown character when the newest pick fails", () => {
    const { stage: picks, shown, saved } = stage();
    picks.started(1);
    picks.adopted(1, { kind: "folder", id: "a" });
    picks.started(2);
    picks.failed(2);
    expect(shown).toEqual(["a", "a"]);
    expect(saved).toEqual(["a", "a"]);
  });

  it("clears the picker, and keeps the saved pick, when an imported file is on stage and a later pick fails", () => {
    const { stage: picks, shown, saved } = stage();
    picks.started(1);
    picks.adopted(1, { kind: "folder", id: "a" });
    picks.started(2);
    picks.adopted(2, { kind: "other" });
    picks.started(3);
    picks.failed(3);
    expect(shown).toEqual(["a", "", ""]);
    expect(saved).toEqual(["a"]);
  });

  it("writes nothing when a stale load takes the empty stage while a newer pick is still loading", () => {
    const { stage: picks, shown, saved } = stage();
    picks.started(1);
    picks.started(2);
    picks.adopted(1, { kind: "folder", id: "a" });
    expect(shown).toEqual([]);
    expect(saved).toEqual([]);
    picks.adopted(2, { kind: "folder", id: "b" });
    expect(shown).toEqual(["b"]);
    expect(saved).toEqual(["b"]);
  });

  it("shows the stale load that took the stage after the newest pick had already failed", () => {
    const { stage: picks, shown, saved } = stage();
    picks.started(1);
    picks.started(2);
    picks.failed(2);
    picks.adopted(1, { kind: "folder", id: "a" });
    expect(shown).toEqual(["a"]);
    expect(saved).toEqual(["a"]);
  });

  it("ignores the failure of a pick that a newer one replaced", () => {
    const { stage: picks, shown, saved } = stage();
    picks.started(1);
    picks.adopted(1, { kind: "folder", id: "a" });
    picks.started(2);
    picks.started(3);
    picks.failed(2);
    expect(shown).toEqual(["a"]);
    expect(saved).toEqual(["a"]);
  });
});
