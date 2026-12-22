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

export function confirmOneAtATime(ask) {
  let isAsking = false;
  return async (message, accept) => {
    if (isAsking) return false;
    isAsking = true;
    try {
      return (await ask({ message, initial: "", accept })) !== null;
    } finally {
      isAsking = false;
    }
  };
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
    const isAllowed = await this.confirm(`ArtyBox wants to connect to this server. Your messages and the key you enter for it go there. Allow it?\n\n${origin}`, "Allow");
    this.#waitsForPress = !isAllowed;
    if (isAllowed) this.allow(origin);
    return isAllowed;
  }
}

export function createLinkOpener({ pass, holdsKey, confirm, open }) {
  return async (address) => {
    const link = outsideLink(address);
    if (link === null || !pass.take() || holdsKey(link)) return;
    if (await confirm(`Open this address in your browser?\n\n${link}`, "Open")) await open(link);
  };
}
