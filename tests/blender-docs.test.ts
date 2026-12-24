import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOL_NAMES, python, runTool } from "./helpers/blender-tools";

const ROOT = join(import.meta.dirname, "..");
const BLENDER_OPTIONS = ["--background", "--python"];
const guide = readFileSync(join(ROOT, "docs", "blender.md"), "utf8");

describe("the guide to the Blender tools", () => {
  it("names only tools that exist, and all three", () => {
    const named = new Set([...guide.matchAll(/tools\/blender\/([\w-]+\.py)/g)].map(([, name]) => name!));
    expect([...named].sort()).toEqual([...TOOL_NAMES]);
    for (const name of named) expect(existsSync(join(ROOT, "tools", "blender", name))).toBe(true);
  });

  it.skipIf(!python)("names only options that exist, and all of them", () => {
    const helps = TOOL_NAMES.map((name) => runTool(name, "--help").text.replaceAll("--python", "").replaceAll("--background", "")).join("\n");
    const options = (text: string): string[] => [...new Set([...text.matchAll(/--[a-z][a-z-]+/g)].map(([option]) => option))].filter((option) => !BLENDER_OPTIONS.includes(option) && option !== "--help").sort();
    expect(options(guide)).toEqual(options(helps));
  });

  it("is named in the README and leaves the Unity half to later in three lines", () => {
    expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain("(docs/blender.md)");
    expect(guide.split("the Unity half\n")[1]!.trim().split("\n")).toHaveLength(3);
  });
});
