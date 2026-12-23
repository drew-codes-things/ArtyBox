const FRAMES_PER_SECOND = 30;
const FRAMES = 60;
const SETTLE_FRAMES = 45;
const LOADING_STEPS = 600;
const SCREEN_WIDTH = 1920;
const BLACK_PAGE = { r: 0, g: 0, b: 0, a: 255 };
const SETTINGS = { view: "close", size: 100, x: 0, y: 0, captions: true, captionPlace: "bottom", captionSize: 200 };
const LIVE = { v: 1, visible: true, model: "model", rules: null, items: [], bones: {}, hips: [0, 0.9, 0], expressions: {}, waving: false, caption: "", settings: SETTINGS };
const TRUNK = ["hips", "spine", "chest", "upperChest", "neck", "head"];
const CAPTION_CHARS = 600;
const CHARS_PER_FRAME = 20;
const BLOCK_LINES = `${"\u2588".repeat(19)}\n${"\n".repeat(20)}`.repeat(100);

const light = (color, intensity, position = [0, 0, 1]) => ({ color, intensity, position });
const NO_LIGHT = light([0, 0, 0], 0);
const lit = (lights) => ({ lights: { fill: NO_LIGHT, key: NO_LIGHT, rim: NO_LIGHT, ...lights } });
const turned = (names, angle) => ({ bones: Object.fromEntries(names.map((name) => [name, [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]])) });
const inTurn = (one, other) => (frame) => (frame % 2 === 0 ? one : other);
const CANCELLING = [0, 10, -99.06];

export const STREAM_SCENARIOS = {
  "stream light between red and magenta": inTurn(lit({ fill: light([1, 0, 0], 3) }), lit({ fill: light([1, 0, 1], 3) })),
  "stream light whose colours cancel out": inTurn(lit({ fill: light(CANCELLING, 1), key: light(CANCELLING, 1) }), lit({})),
  "stream light without a direction": inTurn(lit({ key: light([1, 1, 1], 6, [0, 0, 0]) }), lit({})),
  "stream small turns of the trunk": inTurn(turned(TRUNK, 0.07), turned(TRUNK, -0.07)),
  "stream small turns of an arm": inTurn(turned(["leftUpperArm"], 0.195), turned(["leftUpperArm"], -0.195)),
  "stream caption of solid and empty lines": (frame) => ({ caption: BLOCK_LINES.slice(frame * CHARS_PER_FRAME, frame * CHARS_PER_FRAME + CAPTION_CHARS) }),
  "stream calm speech": (frame) => ({ ...turned(TRUNK, 0.01 * Math.sin(frame / 10)), caption: "A calm sentence that grows as it is spoken aloud.".slice(0, 1 + Math.floor(frame / 2)) }),
};

function takeOverTheClock() {
  let clock = 0;
  let waiting = [];
  let source = null;
  const timers = new Map();
  let timerCount = 0;
  const nextPaint = window.requestAnimationFrame.bind(window);
  performance.now = () => clock;
  window.requestAnimationFrame = (callback) => waiting.push(callback);
  window.cancelAnimationFrame = (handle) => {
    waiting[handle - 1] = () => undefined;
  };
  window.setTimeout = (callback, milliseconds = 0) => {
    timers.set((timerCount += 1), { callback, due: clock + milliseconds });
    return timerCount;
  };
  window.clearTimeout = (handle) => timers.delete(handle);
  const runTimers = () => {
    for (const [handle, { callback, due }] of [...timers]) {
      if (due > clock || !timers.delete(handle)) continue;
      callback();
    }
  };
  window.EventSource = class extends EventTarget {
    static CLOSED = 2;
    constructor() {
      super();
      source = this;
    }
    close() {}
  };
  const fetchFile = window.fetch;
  window.fetch = async (url, options) => {
    if (!String(url).includes("__stream/asset/")) return fetchFile(url, options);
    const character = await (await fetchFile("/avatars/default.vrm")).arrayBuffer();
    return { ok: true, blob: async () => new Blob([character]) };
  };
  window.stream = {
    isOpen: () => source !== null,
    step(scene, milliseconds) {
      source.onmessage({ data: JSON.stringify(scene) });
      clock += milliseconds;
      runTimers();
      for (const callback of waiting.splice(0)) callback(clock);
      return !document.getElementById("character").hidden;
    },
    painted: () => new Promise((resolve) => nextPaint(() => nextPaint(() => resolve()))),
    async startMeter(framesPerSecond, cellPixels, screenWidth) {
      const { FlashMeter } = await import("/tests/flash/meter.ts");
      const context = new OffscreenCanvas(innerWidth, innerHeight).getContext("2d", { willReadFrequently: true });
      this.meter = new FlashMeter(innerWidth, innerHeight, cellPixels, framesPerSecond, screenWidth);
      this.pictures = new Set();
      this.sample = async (png) => {
        this.pictures.add(png);
        context.drawImage(await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), 0, 0);
        this.meter.add(context.getImageData(0, 0, innerWidth, innerHeight).data);
      };
    },
    report() {
      return { ...this.meter.report(), pictures: this.pictures.size };
    },
  };
}

export async function runStreamScenario(cdp, { width, height }, address, sceneAt, cellPixels) {
  const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${takeOverTheClock})()` });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: BLACK_PAGE });
  try {
    await cdp.send("Page.navigate", { url: address });
    await cdp.waitFor("window.stream?.isOpen()", "stream page", 90000);
    const step = (frame) => cdp.evaluate(`window.stream.step(${JSON.stringify({ ...LIVE, ...sceneAt(frame) })}, ${1000 / FRAMES_PER_SECOND})`);
    let stepsLeft = LOADING_STEPS;
    while (!(await step(0))) {
      if ((stepsLeft -= 1) === 0) throw new Error("the character never appeared on the stream page");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    for (let frame = 0; frame < SETTLE_FRAMES; frame += 1) await step(0);
    await cdp.evaluate(`window.stream.startMeter(${FRAMES_PER_SECOND}, ${cellPixels}, ${SCREEN_WIDTH})`);
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      await step(frame);
      await cdp.evaluate("window.stream.painted()");
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      await cdp.evaluate(`window.stream.sample(${JSON.stringify(data)})`);
    }
    return await cdp.evaluate("window.stream.report()");
  } finally {
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", {});
  }
}
