import { outsideLink } from "./rules.mjs";

const CLICK_KEEPS_MS = 2000;
const KEY_PRESSES = ["keyDown", "rawKeyDown"];

export function isClick({ type, button, key }) {
  if (type === "mouseUp") return button === "left";
  return type === "gestureTap" || (KEY_PRESSES.includes(type) && key === "Enter");
}

export function isPress(input) {
  return isClick(input) || (KEY_PRESSES.includes(input.type) && input.key === " ");
}

export class ClickPass {
  #clickedAt = -Infinity;

  constructor(now = Date.now) {
    this.now = now;
  }

  hear(input) {
    if (isClick(input)) this.#clickedAt = this.now();
  }

  take() {
    const isFresh = this.now() - this.#clickedAt <= CLICK_KEEPS_MS;
    this.#clickedAt = -Infinity;
    return isFresh;
  }
}

const never = () => new Promise(() => undefined);

export class QuestionDesk {
  #open = null;

  constructor(show) {
    this.show = show;
  }

  async #ask(question, isUrgent) {
    if (this.#open !== null && (this.#open.isUrgent || !isUrgent)) return null;
    this.#open?.closer.abort();
    const own = { isUrgent, isAbandoned: false, closer: new AbortController() };
    this.#open = own;
    try {
      const answer = await this.show(question, own.closer.signal);
      if (!own.isAbandoned) return answer;
    } finally {
      if (this.#open === own) this.#open = null;
    }
    return never();
  }

  askForPage(question) {
    return this.#ask(question, false);
  }

  async confirmServer(message, address) {
    return (await this.#ask({ message, address, accept: "Allow" }, true)) !== null;
  }

  async confirmLink(message, address) {
    return (await this.#ask({ message, address, accept: "Open" }, false)) !== null;
  }

  abandon() {
    if (this.#open === null) return;
    this.#open.isAbandoned = true;
    this.#open.closer.abort();
  }
}

export class ServerDoor {
  #waitsForPress = false;

  constructor({ allowed, allow, confirm }) {
    this.allowed = allowed;
    this.allow = allow;
    this.confirm = confirm;
  }

  hear(input) {
    if (isPress(input)) this.#waitsForPress = false;
  }

  isOpenTo(origin) {
    return this.allowed().includes(origin);
  }

  async admits(origin) {
    if (this.isOpenTo(origin)) return true;
    if (this.#waitsForPress) return false;
    const isAllowed = await this.confirm("ArtyBox wants to connect to this server. Your messages and the key you enter for it go there. Allow it?", origin);
    this.#waitsForPress = !isAllowed;
    if (isAllowed) this.allow(origin);
    return isAllowed;
  }
}

export function createLinkOpener({ pass, holdsKey, confirm, open }) {
  return async (address) => {
    const link = outsideLink(address);
    if (link === null || !pass.take() || holdsKey(link)) return;
    if (await confirm("Open this address in your browser?", link)) await open(link);
  };
}
