import { checkedChat } from "./checks.mjs";

export class PageChat {
  #ready = Promise.withResolvers();
  #isReady = false;
  #asked = null;
  #count = 0;
  #turn = 0;
  #hasTaken = false;

  constructor({ contents, microphone }) {
    this.contents = contents;
    this.microphone = microphone;
    contents.on("did-navigate", () => this.#pageIsGone());
    contents.on("render-process-gone", () => this.#pageIsGone());
  }

  ready() {
    return this.#ready.promise;
  }

  pageIsReady() {
    this.#isReady = true;
    this.#ready.resolve();
  }

  answer(id, result) {
    if (this.#asked?.id !== id) return;
    const { accept, resolve, reject } = this.#asked;
    this.#asked = null;
    try {
      if (typeof result?.problem === "string") throw new Error(result.problem);
      resolve(accept(result));
    } catch (error) {
      reject(error);
    }
  }

  async take() {
    await this.#waitForPage();
    this.#hasTaken = true;
    return this.#ask({ kind: "take" }, (result) => checkedChat(result?.chat));
  }

  async handOver() {
    const chat = await this.take();
    await this.microphone.endPageThatHadIt();
    return chat;
  }

  async receive(chat, isShown) {
    await this.#waitForPage();
    await this.#ask({ kind: "give", chat, isShown }, () => undefined);
    this.#hasTaken = false;
  }

  carryOn() {
    this.#turn += 1;
    if (!this.#hasTaken) return;
    this.#hasTaken = false;
    this.contents.send("pet:chat", { kind: "carry-on" });
  }

  discard() {
    this.#turn += 1;
    return this.microphone.endPage();
  }

  async #waitForPage() {
    this.#turn += 1;
    const turn = this.#turn;
    await this.#ready.promise;
    if (turn !== this.#turn) throw new Error("The chat was asked for something else.");
  }

  #ask(command, accept) {
    this.#asked?.reject(new Error("The chat was asked for something else."));
    this.#count += 1;
    this.#asked = { id: this.#count, accept, ...Promise.withResolvers() };
    this.contents.send("pet:chat", { id: this.#count, ...command });
    return this.#asked.promise;
  }

  #pageIsGone() {
    this.#hasTaken = false;
    this.#asked?.reject(new Error("The window was loaded again."));
    this.#asked = null;
    if (!this.#isReady) return;
    this.#isReady = false;
    this.#ready = Promise.withResolvers();
  }
}
