import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(import.meta.dirname, "..", "src", "style.css"), "utf8");
const HTML = readFileSync(join(import.meta.dirname, "..", "index.html"), "utf8");

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.[\]()*+?^$|\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(CSS);
  if (!match) throw new Error(`style.css has no rule for ${selector}`);
  return match[1];
}

function mobileBlock(): string {
  const start = CSS.indexOf("@media (max-width: 600px)");
  if (start < 0) throw new Error("style.css has no small screen block");
  return CSS.slice(start, CSS.indexOf("\n}\n", start));
}

describe("caption box", () => {
  const body = ruleBody(".captions");

  it("grows with its text up to a limit instead of holding a fixed small height", () => {
    expect(body).not.toMatch(/min-height/);
    expect(body).toMatch(/max-height:/);
    expect(body).toMatch(/flex:\s*0 0 auto/);
    expect(body).toMatch(/overflow-y:\s*auto/);
  });

  it("is readable on a phone and is not shrunk again by the small screen rules", () => {
    expect(body).toMatch(/font-size:\s*clamp\(1\.05rem/);
    expect(mobileBlock()).not.toMatch(/\.captions/);
  });

  it("does not size its limit from viewport units, which an Android WebView can resolve to zero", () => {
    expect(body).not.toMatch(/\d(?:vh|dvh|svh|lvh|vmin|vmax)/);
    expect(body).toMatch(/max-height:\s*14rem/);
  });

  it("gets a lower limit on short screens", () => {
    expect(CSS).toMatch(/@media \(max-height: 560px\)\s*\{\s*\.captions\s*\{\s*max-height:\s*7rem/);
  });

  it("is hidden when it holds no text", () => {
    expect(CSS).toMatch(/\.captions:empty\s*\{\s*display:\s*none/);
  });
});

describe("hold to talk button", () => {
  const body = ruleBody(".ptt");

  it("cannot select text, open the touch callout menu or be panned", () => {
    expect(body).toMatch(/user-select:\s*none/);
    expect(body).toMatch(/-webkit-user-select:\s*none/);
    expect(body).toMatch(/-webkit-touch-callout:\s*none/);
    expect(body).toMatch(/touch-action:\s*none/);
  });
});

describe("top bar on a small screen", () => {
  it("collapses the secondary controls behind a menu button and keeps the AI notice visible", () => {
    const block = mobileBlock();
    expect(block).toMatch(/\.tools-more\s*\{\s*display:\s*none/);
    expect(block).toMatch(/\.bar\[data-menu="open"\] \.tools-more\s*\{\s*display:\s*flex/);
    expect(block).not.toMatch(/\.badge\s*\{[^}]*display:\s*none/);
    expect(HTML).toMatch(/id="ai-badge"/);
  });

  it("keeps full length, mute and exit in the always visible group", () => {
    const primary = /<div class="tools">([\s\S]*?)<\/div>/.exec(HTML)![1];
    for (const id of ["tools-toggle", "camera-toggle", "mute", "exit"]) expect(primary).toContain(`id="${id}"`);
  });
});

describe("add-ons panel", () => {
  it("is opaque and above the top bar so the controls underneath cannot show through", () => {
    const body = ruleBody(".addons");
    expect(body).toMatch(/background:\s*var\(--panel-solid\)/);
    expect(body).toMatch(/z-index:\s*\d+/);
    expect(CSS).toMatch(/--panel-solid:\s*rgb\(/);
  });

  it("sits below the wrapped top bar and its open menu on a small screen, so the toggle stays reachable", () => {
    const top = /\.addons\s*\{[^}]*top:\s*([\d.]+)rem/.exec(mobileBlock());
    expect(top).not.toBeNull();
    expect(Number(top![1])).toBeGreaterThanOrEqual(15.5);
  });

  it("holds a close button that stays in view while the panel scrolls", () => {
    const panel = /<section id="addons"[\s\S]*?<\/section>/.exec(HTML)![0];
    expect(panel).toMatch(/<button type="button" id="addons-close"/);
    expect(ruleBody(".addons-head")).toMatch(/position:\s*sticky/);
  });
});

describe("feelings setting", () => {
  it("comes after the add-ons button, so it does not push that button under the open panel on a phone", () => {
    expect(HTML.indexOf('id="face-guess"')).toBeGreaterThan(HTML.indexOf('id="connection"'));
  });
});

describe("camera buttons", () => {
  it("sit in the bottom stack above the caption, so a caption of any length cannot cover them", () => {
    const stack = /<main class="bottom"[\s\S]*?<\/main>/.exec(HTML)![0];
    const controls = stack.indexOf('id="camera-controls"');
    expect(controls).toBeGreaterThan(-1);
    expect(controls).toBeLessThan(stack.indexOf('id="captions"'));
  });

  it("are a row in the flow on a small screen, not fixed over the caption", () => {
    expect(mobileBlock()).toMatch(/\.camera-controls\s*\{[^}]*position:\s*static/);
    expect(mobileBlock()).toMatch(/\.camera-controls\s*\{[^}]*flex-direction:\s*row/);
  });
});

describe("status badge, touch buttons and photo mode", () => {
  it("lets a tap on the badge reach the character", () => {
    expect(ruleBody(".status-badge")).toMatch(/pointer-events:\s*none/);
  });

  it("hides the touch buttons only while none of them has focus", () => {
    expect(ruleBody(".touch-keys:not(:focus-within)")).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(CSS).not.toMatch(/\n\.touch-keys\s*\{/);
  });

  it("hides the whole interface in photo mode", () => {
    const hidden = /body\[data-photo="on"\] :is\(([^)]*)\)\s*\{\s*display:\s*none !important/.exec(CSS)?.[1].split(", ");
    expect(hidden).toEqual([".bar", ".addons", ".status-badge", ".notice", ".captions", ".composer", ".touch-keys", ".health-panel", ".outfit-ask", ".handsfree", ".handsfree-note"]);
  });
});

describe("status light and its explanation", () => {
  it("stays round on a small screen and opens below the top bar, so Exit stays reachable", () => {
    const block = mobileBlock();
    expect(block).toMatch(/\.health\s*\{\s*width:\s*40px;\s*height:\s*40px/);
    expect(block).toMatch(/\.health-panel\s*\{\s*top:\s*15\.5rem/);
  });
});
