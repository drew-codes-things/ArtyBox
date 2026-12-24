export class Microphone {
  #isOn = false;
  #ending = null;
  #hasInnerFrame = false;
  #contents = null;

  constructor({ isShown, onChange, onPageEnded, onPageLost = () => undefined }) {
    this.isShown = isShown;
    this.onChange = onChange;
    this.onPageEnded = onPageEnded;
    this.onPageLost = onPageLost;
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
    return this.isShown() && !this.#hasInnerFrame && this.#ending === null;
  }

  started() {
    this.#show(true);
  }

  endPageThatHadIt() {
    return this.#isOn ? this.endPage() : Promise.resolve();
  }

  endPage() {
    if (this.#ending !== null) return this.#ending.promise;
    if (this.#contents.isDestroyed()) return Promise.resolve();
    this.#ending = Promise.withResolvers();
    this.#contents.forcefullyCrashRenderer();
    return this.#ending.promise;
  }

  #processGone() {
    this.#show(false);
    if (this.#ending === null) {
      this.onPageLost();
      return;
    }
    const { resolve } = this.#ending;
    this.#ending = null;
    this.onPageEnded();
    this.#contents.reload();
    resolve();
  }

  #show(isOn) {
    if (isOn === this.#isOn) return;
    this.#isOn = isOn;
    this.onChange(isOn);
  }
}
