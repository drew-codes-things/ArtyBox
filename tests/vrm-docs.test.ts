import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const COMMAND_SCRIPT = "../scripts/check-command.mjs";
const { runCheck } = (await import(COMMAND_SCRIPT)) as { runCheck(args: string[]): { lines: string[] } };

describe("the how-to", () => {
  const guide = readFileSync(join(ROOT, "docs", "vrm-by-code.md"), "utf8");

  it("names only scripts and options that exist", () => {
    for (const [path] of guide.matchAll(/scripts\/[\w-]+\.mjs/g)) expect(existsSync(join(ROOT, path))).toBe(true);
    const usage = runCheck(["--help"]).lines.join("\n");
    for (const [option] of guide.matchAll(/--[a-z]+/g)) expect(usage).toContain(option);
  });

  it("says the figure is made up and nowhere calls it a real character", () => {
    expect(guide).toMatch(/test figure is a made-up shape/);
    const readmes = ["README.md", "docs/addons.md", "examples/addons/README.md"].map((path) => readFileSync(join(ROOT, path), "utf8"));
    for (const text of [guide, ...readmes]) expect(text).not.toMatch(/real (character|person)/i);
  });
});
