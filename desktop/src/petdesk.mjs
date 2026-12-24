import { CHAT_MOVE_WAIT_MS, ChatMover, withinTime } from "./chatmove.mjs";

const EMPTY_CHAT = Object.freeze({ messages: [], listens: false, isMuted: false, model: "", key: null });

export class PetDesk {
  #home = "full";
  #listener = "full";
  #chat = EMPTY_CHAT;
  #isStranded = false;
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
    if (this.isWanted() && this.#pet === null) await this.#open();
    else if (!this.isWanted() && this.#pet !== null) await this.#close();
    if (this.#pet !== null) await this.#followPet();
    if (this.#isStranded) await this.#landInFull();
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
    const { place, problems } = await this.mover.move(this.#giver("full", this.full), this.#taker("pet", pet));
    if (place === "moved") {
      this.#home = "pet";
      return;
    }
    this.#dropPet();
    this.setWanted(false);
    this.tellProblem(`The chat stayed in the full window. ${problems.join(" ")}`);
    if (place === "unknown") this.#carryOnInFull();
    if (place === "nowhere") await this.#landInFull();
  }

  async #close() {
    const { place, problems } = await this.mover.move(this.#giver("pet", this.#pet), this.#taker("full", this.full));
    if (place === "restored") {
      this.setWanted(true);
      this.tellProblem(`The chat stayed with the pet. ${problems.join(" ")}`);
      return;
    }
    this.#dropPet();
    if (place === "moved") {
      this.#home = "full";
      this.#isStranded = false;
      return;
    }
    this.tellProblem(`The chat was put back without its last words. ${problems.join(" ")}`);
    await this.#landInFull();
  }

  #carryOnInFull() {
    this.#listener = "full";
    this.full.carryOn();
  }

  async #landInFull() {
    this.#home = null;
    this.#listener = "full";
    this.#isStranded = true;
    await withinTime(() => this.full.receive({ ...this.#chat, listens: false }), this.waitMs, "The chat could not be put back yet.");
    this.#isStranded = false;
    this.#home = "full";
  }

  #dropPet() {
    this.#pet?.destroy();
    this.#pet = null;
  }

  #start(name, place) {
    return async (chat) => {
      this.#listener = name;
      await place.receive(chat);
      this.#home = name;
    };
  }

  #giver(name, place) {
    return {
      start: this.#start(name, place),
      stop: async () => {
        this.#listener = null;
        this.#chat = await place.handOver();
        this.#home = null;
        return this.#chat;
      },
    };
  }

  #taker(name, place) {
    return {
      start: this.#start(name, place),
      stop: async () => {
        this.#listener = null;
        await place.discard();
      },
    };
  }
}
