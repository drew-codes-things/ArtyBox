import { describe, expect, it } from "vitest";
import { chromeBinary } from "../scripts/cdp.mjs";

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

describe("chromeBinary", () => {
  it("uses the Chrome app bundle on macOS", () => {
    expect(chromeBinary({}, "darwin")).toBe(MAC_CHROME);
  });

  it("uses google-chrome elsewhere", () => {
    expect(chromeBinary({}, "linux")).toBe("google-chrome");
    expect(chromeBinary({}, "win32")).toBe("google-chrome");
  });

  it("lets CHROME_BIN win on every platform", () => {
    expect(chromeBinary({ CHROME_BIN: "/opt/chromium" }, "darwin")).toBe("/opt/chromium");
    expect(chromeBinary({ CHROME_BIN: "/opt/chromium" }, "linux")).toBe("/opt/chromium");
  });

  it("ignores an empty CHROME_BIN", () => {
    expect(chromeBinary({ CHROME_BIN: "" }, "darwin")).toBe(MAC_CHROME);
  });
});
