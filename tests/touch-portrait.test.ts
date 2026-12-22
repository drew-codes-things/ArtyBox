import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("the touch buttons in portrait mode", () => {
  it("are gone, since there is nothing to touch", () => {
    const css = readFileSync(join(import.meta.dirname, "..", "src", "style.css"), "utf8");
    expect(css).toMatch(/body\[data-mode="portrait"\] \.touch-keys\s*\{\s*display:\s*none/);
  });
});
