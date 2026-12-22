export class Microphone {
  #isOn = false;
  #isEnding = false;
  #hasInnerFrame = false;
  #contents = null;

  constructor({ isShown, onChange, onPageEnded }) {
    this.isShown = isShown;
    this.onChange = onChange;
    this.onPageEnded = onPageEnded;
  }

  watch(contents) {
    this.#contents = contents;
    contents.on("frame-created", (_event, { frame }) => {
      if (frame === null || frame.parent !== null) this.#hasInnerFrame = true;
    });
    contents.on("did-navigate", () => {
      this.#hasInnerFrame = false;
    });
    contents.on("render-process-gone", () => this.#processGone());
  }

  isOn() {
    return this.#isOn;
  }

  mayStart() {
    return this.isShown() && !this.#hasInnerFrame && !this.#isEnding;
  }

  started() {
    this.#show(true);
  }

  endPageThatHadIt() {
    if (!this.#isOn || this.#isEnding || this.#contents.isDestroyed()) return;
    this.#isEnding = true;
    this.#contents.forcefullyCrashRenderer();
  }

  #processGone() {
    this.#show(false);
    if (!this.#isEnding) return;
    this.#isEnding = false;
    this.onPageEnded();
    this.#contents.reload();
  }

  #show(isOn) {
    if (isOn === this.#isOn) return;
    this.#isOn = isOn;
    this.onChange(isOn);
  }
}
