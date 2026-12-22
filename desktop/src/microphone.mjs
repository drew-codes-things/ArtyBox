const STOP_WAIT_MS = 1000;

export class Microphone {
  #isOn = false;
  #hasInnerFrame = false;
  #contents = null;
  #deadline = null;

  constructor({ isShown, onChange }) {
    this.isShown = isShown;
    this.onChange = onChange;
  }

  watch(contents) {
    this.#contents = contents;
    contents.on("frame-created", (_event, { frame }) => {
      if (frame === null || frame.parent !== null) this.#hasInnerFrame = true;
    });
    contents.on("did-navigate", () => {
      this.#hasInnerFrame = false;
      this.#show(false);
    });
    contents.on("render-process-gone", () => this.#show(false));
    contents.ipc.on("shell:microphone", (event, isLive) => {
      if (event.senderFrame !== contents.mainFrame) return;
      this.#show(isLive === true);
      if (this.#isOn && !this.isShown()) this.stop();
    });
  }

  isOn() {
    return this.#isOn;
  }

  mayStart() {
    return this.isShown() && !this.#hasInnerFrame;
  }

  started() {
    this.#show(true);
  }

  stop() {
    if (!this.#isOn) return;
    this.#contents.send("shell:stop-microphone");
    this.#deadline ??= setTimeout(() => this.#endPage(), STOP_WAIT_MS);
  }

  #endPage() {
    this.#deadline = null;
    if (this.#contents.isDestroyed()) return;
    this.#contents.forcefullyCrashRenderer();
    this.#contents.reload();
  }

  #show(isOn) {
    if (!isOn) {
      clearTimeout(this.#deadline);
      this.#deadline = null;
    }
    if (isOn === this.#isOn) return;
    this.#isOn = isOn;
    this.onChange(isOn);
  }
}
