import { describe, expect, it } from "vitest";
import { DESKTOP_BRIDGE_NAME } from "../src/allowance";
import { appNameOf } from "../src/appname";
import { SHELL_BRIDGE_NAME } from "../src/shell";

const COMPUTER = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) Chrome/140 Mobile";
const SHELL = { [SHELL_BRIDGE_NAME]: { ask: () => null, openServer: async () => null, saveKey: async () => true } };
const ANDROID_APP = { ArtyBoxNative: { holdBody: () => "" } };
const ARTY_DESKTOP = { [DESKTOP_BRIDGE_NAME]: { desktop: true } };

const on = (userAgent: string, bridges: object = {}) => ({ ...bridges, navigator: { userAgent } });

describe("the app the page runs in", () => {
  it("is the web in a browser, on a computer and on a phone", () => {
    for (const userAgent of [COMPUTER, IPHONE, ANDROID]) expect(appNameOf("standalone", on(userAgent))).toBe("web");
    for (const userAgent of [COMPUTER, ANDROID]) expect(appNameOf("hosted", on(userAgent))).toBe("web");
  });

  it("is the desktop in the ArtyBox window and in the window of the Arty desktop app", () => {
    expect(appNameOf("standalone", on(COMPUTER, SHELL))).toBe("desktop");
    expect(appNameOf("native", on(COMPUTER, ARTY_DESKTOP))).toBe("desktop");
  });

  it("is Android inside the Android app, also one that holds no bodies", () => {
    expect(appNameOf("native", on(COMPUTER, ANDROID_APP))).toBe("android");
    expect(appNameOf("native", on(ANDROID))).toBe("android");
  });

  it("is the iPhone when Arty serves the page to one, as its app there is a web page", () => {
    expect(appNameOf("hosted", on(IPHONE))).toBe("iphone");
    expect(appNameOf("native", on(IPHONE))).toBe("iphone");
  });
});
