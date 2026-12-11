import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("format.ts constants", () => {
  it("ends every top-level constant with a semicolon", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "src", "addons", "format.ts"), "utf8");
    const oneLineConstants = source.split("\n").filter((line) => /^export const \w+ = [^{[(]*$/.test(line));
    expect(oneLineConstants.length).toBeGreaterThan(0);
    expect(oneLineConstants.filter((line) => !line.endsWith(";"))).toEqual([]);
  });
});
