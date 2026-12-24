import { CHAT_MOVE_WAIT_MS, ChatMover, withinTime } from "./chatmove.mjs";

export const EMPTY_CHAT = Object.freeze({ messages: [], listens: false, isMuted: false, model: "", key: null, draft: "", isDraftCut: false });

export class PetDesk {
  #home = "full";
  #listener = "full";
  #chat = EMPTY_CHAT;
  #isStranded = false;
  #landing = null;
  #turn = 0;
  #pet = null;
  #work = Promise.resolve();

  constructor({ full, openPet, isWanted, isQuitting, setWanted, tellProblem, waitMs = CHAT_MOVE_WAIT_MS }) {
    this.full = full;
    this.openPet = openPet;
    this.isWanted = isWanted;
    this.isQuitting = isQuitting;
    this.setWanted = setWanted;
    this.tellProblem = tellProblem;
    this.waitMs = waitMs;
    this.mover = new ChatMover({ waitMs });
  }

  mayListen(name) {
    return this.#listener === name;
  }

  isHere(name) {
    return this.#home === name;
  }

  refresh() {
    this.#work = this.#work.then(() => this.#settle()).catch((error) => this.tellProblem(error.message));
    return this.#work;
  }

  draftIsSent() {
    if (this.#chat.draft !== "") Object.assign(this.#chat, { draft: "", isDraftCut: false });
  }

  petIsGone(pet) {
    this.#work = this.#work
      .then(async () => {
        if (this.#pet !== pet || this.isQuitting()) return;
        this.setWanted(false);
        this.#dropPet();
        this.tellProblem("The pet stopped working, so the chat went back to the full window.");
        await this.#landInFull();
      })
      .catch((error) => this.tellProblem(error.message));
    return this.#work;
  }

  async #settle() {
    if (this.isQuitting()) return;
    if (this.#isStranded) await this.#landInFull();
    if (this.isWanted() && this.#pet === null) await this.#open();
    else if (!this.isWanted() && this.#pet !== null) await this.#close();
    if (this.#pet !== null) await this.#followPet();
  }

  async #followPet() {
    try {
      this.#chat = (await this.#pet.follow()) ?? this.#chat;
    } catch (error) {
      this.#dropPet();
      this.setWanted(false);
      this.tellProblem(error.message);
      await this.#landInFull();
    }
  }

  async #open() {
    let pet;
    try {
      pet = await this.openPet();
    } catch (error) {
      this.setWanted(false);
      this.tellProblem(`The pet could not open. ${error.message}`);
      return;
    }
    this.#pet = pet;
    const { place, problems } = await this.#moveAskingTwice(this.#giver("full", this.full), this.#taker("pet", pet));
    if (place === "moved") {
      this.#home = "pet";
      return;
    }
    this.#dropPet();
    this.setWanted(false);
    this.tellProblem(`The chat stayed in the full window. ${problems.join(" ")}`);
    if (place === "unknown") await this.#keepInFull();
    if (place === "nowhere") await this.#landInFull();
  }

  async #close() {
    const { place, problems } = await this.#moveAskingTwice(this.#giver("pet", this.#pet), this.#taker("full", this.full));
    if (place === "restored") {
      this.setWanted(true);
      this.tellProblem(`The chat stayed with the pet. ${problems.join(" ")}`);
      return;
    }
    const areLastWordsLost = place === "unknown" && this.#pet.given() === null;
    const latest = this.#chat;
    this.#dropPet();
    if (place === "nowhere") this.#chat = latest;
    if (place === "moved") {
      this.#home = "full";
      this.#isStranded = false;
      return;
    }
    this.tellProblem(`The chat was put back${areLastWordsLost ? " without its last words" : ""}. ${problems.join(" ")}`);
    await this.#landInFull();
  }

  async #moveAskingTwice(from, to) {
    const first = await this.mover.move(from, to);
    return first.place === "unknown" ? this.mover.move(from, to) : first;
  }

  async #keepInFull() {
    const given = this.full.given();
    if (given !== null) {
      this.#chat = given;
      return this.#landInFull();
    }
    this.#turn += 1;
    this.#listener = "full";
    this.full.carryOn();
  }

  async #landInFull() {
    this.#turn += 1;
    this.#home = null;
    this.#listener = "full";
    this.#isStranded = true;
    this.#landing ??= this.#giveBackToFull().finally(() => (this.#landing = null));
    await withinTime(() => this.#landing, this.waitMs, "The chat could not be put back yet.");
  }

  async #giveBackToFull() {
    await this.full.receive({ ...this.#chat, listens: false });
    this.#isStranded = false;
    this.#home = "full";
  }

  #dropPet() {
    if (this.#pet === null) return;
    this.#chat = this.#pet.given() ?? this.#chat;
    this.#pet.destroy();
    this.#pet = null;
  }

  #start(name, place) {
    return async (chat) => {
      this.#turn += 1;
      const turn = this.#turn;
      this.#listener = name;
      await place.receive(chat);
      if (turn === this.#turn) this.#home = name;
    };
  }

  #giver(name, place) {
    return {
      start: this.#start(name, place),
      stop: async () => {
        this.#turn += 1;
        const turn = this.#turn;
        this.#listener = null;
        const chat = await place.handOver();
        if (turn !== this.#turn) throw new Error("The chat came too late.");
        this.#chat = chat;
        this.#home = null;
        return this.#chat;
      },
    };
  }

  #taker(name, place) {
    return {
      start: this.#start(name, place),
      recall: async () => {
        this.#turn += 1;
        const turn = this.#turn;
        this.#listener = null;
        const chat = await place.recall();
        if (turn === this.#turn) this.#chat = chat;
        return chat;
      },
      stop: async () => {
        this.#turn += 1;
        this.#listener = null;
        await place.discard();
      },
    };
  }
}
