import { describe, expect, it } from "vitest";
import { unsafePathReason } from "../src/addons/format";

describe("unsafePathReason", () => {
  it("accepts plain relative paths", () => {
    expect(unsafePathReason("Avatars/arty.vrm")).toBeNull();
    expect(unsafePathReason("a b/c-d_e.glb")).toBeNull();
  });

  it.each([
    ["../outside.vrm", "parent"],
    ["Avatars/../../outside.vrm", "parent"],
    ["/etc/passwd", "absolute"],
    ["\\\\server\\share\\a.vrm", "UNC"],
    ["//server/share/a.vrm", "absolute"],
    ["C:/Users/a.vrm", "drive"],
    ["c:a.vrm", "drive"],
    ["https://example.com/a.vrm", "URL"],
    ["file:///a.vrm", "URL"],
    ["data:text/plain,hi", "URL"],
    ["Avatars\\a.vrm", "backslash"],
    ["", "empty"],
    ["./a.vrm", "dot"],
    ["a//b.vrm", "empty"],
    ["a/\u0000b.vrm", "control"],
  ])("refuses %s", (path, word) => {
    const reason = unsafePathReason(path);
    expect(reason).not.toBeNull();
    expect(reason!.toLowerCase()).toContain(word.toLowerCase());
  });

  it("refuses a path over the length cap", () => {
    expect(unsafePathReason(`${"a".repeat(241)}.vrm`)).toMatch(/longer than 240/);
  });

  it("refuses non-string values", () => {
    expect(unsafePathReason(42)).toMatch(/text/);
    expect(unsafePathReason(undefined)).toMatch(/text/);
  });
});
