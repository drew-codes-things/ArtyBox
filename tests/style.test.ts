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
    expect(CSS).toMatch(/@media \(max-height: 600px\)\s*\{\s*\.captions\s*\{\s*max-height:\s*7rem/);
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

  it("keeps what loads and what failed in view, wherever the list is scrolled to", () => {
    const head = /<div class="addons-head">[\s\S]*?<\/div>/.exec(/<section id="addons"[\s\S]*?<\/section>/.exec(HTML)![0])![0];
    expect(head).toMatch(/<p id="addons-status" class="addons-status" role="status" aria-live="polite">/);
    expect(ruleBody(".addons-head")).toMatch(/flex-wrap:\s*wrap/);
    const status = ruleBody(".addons-head .addons-status");
    expect(status).toMatch(/flex-basis:\s*100%/);
    expect(status).toMatch(/max-height:[^;]+;[\s\S]*overflow-y:\s*auto/);
    expect(status).not.toMatch(/display:\s*none/);
  });
});

describe("feelings setting", () => {
  it("comes after the add-ons button, so it does not push that button under the open panel on a phone", () => {
    expect(HTML.indexOf('id="face-guess"')).toBeGreaterThan(HTML.indexOf('id="connection"'));
  });
});

describe("memory", () => {
  it("has a button in the menu that is hidden until a brain offers its memory", () => {
    const menu = HTML.slice(HTML.indexOf('id="tools-more"'), HTML.indexOf('id="status"'));
    expect(menu).toMatch(/<button type="button" id="memory-toggle"[^>]*aria-controls="memory-panel"[^>]* hidden>/);
    expect(HTML).toMatch(/<section id="memory-panel" class="addons"[^>]* hidden>/);
  });

  it("is told by the page whenever the connection changes and when the menu opens", () => {
    const main = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8");
    expect(main.match(/jobHelper\?\.connectionChanged\(\);\n\s*memory\.connectionChanged\(\);/g)).toHaveLength(4);
    expect(main).toMatch(/if \(isKeyRefusal\(error\) && !mayPromptForKey\(AUTH_MODE\)\) \{\n\s*handsFree\?\.off\(\);\n\s*memory\.closePanel\(\);/);
    expect(main).toMatch(/continuing\.menuOpened\(\);\n\s*memory\.lookAgain\(\);/);
  });

  it("keeps the line breaks of a fact and breaks long words", () => {
    expect(ruleBody(".memory-text")).toMatch(/white-space: pre-wrap;\s*overflow-wrap: anywhere/);
    for (const selector of [".memory-origin", ".memory-subject", ".memory-question p"]) expect(ruleBody(selector)).toMatch(/overflow-wrap: anywhere/);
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
    expect(hidden).toEqual([".bar", ".addons", ".status-badge", ".notice", ".captions", ".composer", ".touch-keys", ".health-panel", ".outfit-ask", ".handsfree", ".handsfree-note", ".heard-line", ".helper", "#camera-director"]);
  });
});

describe("the room view", () => {
  it("leaves out the photo button, the touch buttons and the badge", () => {
    const hidden = /body\[data-room="ar"\] :is\(([^)]*)\)\s*\{\s*display:\s*none/.exec(CSS)?.[1].split(", ");
    expect(hidden).toEqual(["#camera-controls", "#camera-toggle", "#stream-toggle", "#room-view", "#photo-open", "#touch-keys", ".status-badge"]);
  });
});

describe("status light and its explanation", () => {
  it("stays round on a small screen and opens below the top bar, so Exit stays reachable", () => {
    const block = mobileBlock();
    expect(block).toMatch(/\.health\s*\{\s*width:\s*40px;\s*height:\s*40px/);
    expect(block).toMatch(/\.health-panel\s*\{\s*top:\s*15\.5rem/);
  });
});

describe("job helper", () => {
  it("never takes a click or a drag and sits above the bottom stack, not over it", () => {
    const body = ruleBody(".helper");
    expect(body).toMatch(/pointer-events:\s*none/);
    expect(body).toMatch(/bottom:\s*calc\(100% \+ 8px\)/);
  });

  it("stands still with reduced motion and is not drawn behind the exit screen", () => {
    expect(CSS).toMatch(/body:has\(#reduced-motion:checked\) \.helper-figure \{ animation: none; \}/);
    expect(CSS).toMatch(/body:has\(#exited:not\(\[hidden\]\)\) \.helper \{ display: none; \}/);
    expect(HTML).toMatch(/id="job-helper"/);
  });

  it("keeps to the left third of a phone so the face stays free", () => {
    expect(mobileBlock()).toMatch(/\.helper \{ left: 0\.5rem; width: calc\(33vw - 0\.5rem\); \}/);
  });

  it("has a count and a list the page can open", () => {
    expect(HTML).toMatch(/id="jobs-waiting"[^>]*aria-controls="jobs-panel"[^>]*hidden/);
    expect(HTML).toMatch(/id="jobs-panel"[^>]*hidden/);
    const messageRow = HTML.slice(HTML.indexOf('id="composer"'), HTML.indexOf("</form>"));
    expect(messageRow).toMatch(/<button type="button" id="jobs-waiting"/);
  });

  it("lets the message row break wherever it is narrow so Stop and the message box always fit", () => {
    expect(ruleBody(".composer")).toMatch(/flex-wrap: wrap;/);
    expect(ruleBody(".composer input")).toMatch(/flex: 1 1 8rem;\s*min-width: 8rem;/);
  });

  it("puts the camera buttons away on a small screen while a film would cover them", () => {
    expect(CSS).toMatch(/@media \(max-width: 600px\), \(max-height: 480px\) \{\s*body\[data-together="open"\] \.camera-controls \{ display: none; \}/);
  });

  it("opens the job list above the message row, wherever that row ends, so it never covers its own button", () => {
    const messageRow = HTML.slice(HTML.indexOf('id="composer"'), HTML.indexOf("</form>"));
    expect(messageRow).toMatch(/id="jobs-panel"/);
    expect(ruleBody(".composer")).toMatch(/position: relative/);
    expect(ruleBody(".jobs-panel")).toMatch(/position: absolute;\s*left: 0;\s*bottom: calc\(100% \+ 8px\)/);
    expect(ruleBody(".jobs-panel")).not.toMatch(/\dvh/);
    const layerOf = (rule: string): number => Number(ruleBody(rule).match(/z-index: (\d+)/)?.[1]);
    expect(layerOf(".bottom:has(#jobs-panel:not([hidden]))")).toBeGreaterThan(layerOf(".together"));
    const withFilmAndList = 'body[data-together="open"] .bottom:has(#jobs-panel:not([hidden]))';
    expect(ruleBody(withFilmAndList)).toMatch(/pointer-events: none/);
    expect(ruleBody(`${withFilmAndList} > .captions`)).toMatch(/visibility: hidden/);
  });

  it("is told by the page whenever the connection changes", () => {
    const main = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8");
    expect(main.match(/jobHelper\?\.connectionChanged\(\);/g)).toHaveLength(4);
  });
});

describe("the pet's window", () => {
  const PET = 'body[data-view="pet"]';
  const rules = [...CSS.matchAll(/(?:^|\n)(body\[data-view="pet"\][^{]*)\{([^}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const hiding = rules.filter(({ body }) => /display:\s*none/.test(body)).map(({ selector }) => selector);
  const underClosedLight = hiding.filter((selector) => selector.includes('#health[aria-expanded="true"]'));

  it("stays see-through behind the character, without the pattern of a see-through photo", () => {
    expect(ruleBody('#stage[data-backdrop="clear"]')).toMatch(/background:\s*repeating-conic-gradient/);
    expect(ruleBody(`${PET} #stage, ${PET} #portrait`)).toMatch(/background:\s*transparent/);
  });

  it("hides the microphone button only while no microphone is open", () => {
    expect(underClosedLight).toEqual([`${PET}:not(:has(#health[aria-expanded="true"])) :is(#captions, #handsfree[data-state="off"])`]);
    const others = hiding.filter((selector) => !underClosedLight.includes(selector));
    for (const selector of others) expect(selector.replace(/:not\([^()]*\)/g, "")).not.toMatch(/#handsfree|#bottom(?! >)/);
    expect(others).toContain(`${PET} #bottom > :not(#notice, #captions, #composer, #handsfree, .helper, .sr-only)`);
  });

  it("marks every state with an open microphone and keeps the mark at the lower edge", () => {
    expect(ruleBody(`${PET} #handsfree`)).toMatch(/order:\s*1;\s*flex:\s*none/);
    expect(ruleBody(`${PET} #handsfree:not([data-state="off"])`)).toMatch(/background:\s*var\(--panel-solid\)/);
    expect(ruleBody(`${PET} #handsfree:not([data-state="off"])::before`)).toMatch(/content:.*color:\s*var\(--danger\)/);
    expect(ruleBody(`${PET} #bottom`)).toMatch(/justify-content:\s*flex-end;\s*overflow:\s*hidden/);
  });

  it("shows words that were not sent and jobs that wait, without the light", () => {
    expect(hiding).toContain(`${PET} #composer:not(:has(#message:not(:placeholder-shown)))`);
    expect(hiding).toContain(`${PET} .helper:is([data-waiting="0"], :not([data-waiting]))`);
    expect(ruleBody(`${PET} .helper`)).toMatch(/position:\s*static;\s*visibility:\s*visible/);
  });
});
