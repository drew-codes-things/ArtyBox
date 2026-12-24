export const CHAT_MOVE_WAIT_MS = 8000;
export const RECALL_WAIT_MS = 2000;

export async function withinTime(work, waitMs, failure) {
  let timer;
  const tooLate = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(failure)), waitMs);
  });
  try {
    return await Promise.race([work(), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

export class ChatMover {
  #isMoving = false;

  constructor({ waitMs = CHAT_MOVE_WAIT_MS } = {}) {
    this.waitMs = waitMs;
  }

  async move(from, to) {
    if (this.#isMoving) return { place: "unchanged", problems: ["The chat is already moving."] };
    this.#isMoving = true;
    try {
      return await this.#moveOnce(from, to);
    } finally {
      this.#isMoving = false;
    }
  }

  async #moveOnce(from, to) {
    const taken = await this.#attempt(() => from.stop(), "The chat did not stop in time.");
    if (taken.problem) return { place: "unknown", problems: [taken.problem] };
    const chat = taken.value;
    const moved = await this.#attempt(() => to.start(chat), "The chat did not start in time.");
    if (!moved.problem) return { place: "moved", problems: [] };
    const latest = await this.#recall(to, chat);
    const cleared = await this.#attempt(() => to.stop(), "The failed chat did not stop in time.");
    if (cleared.problem) return { place: "nowhere", problems: [moved.problem, cleared.problem] };
    const restored = await this.#attempt(() => from.start(latest), "The chat could not be put back in time.");
    if (!restored.problem) return { place: "restored", problems: [moved.problem] };
    return { place: "nowhere", problems: [moved.problem, restored.problem] };
  }

  async #recall(place, chat) {
    const recalled = await this.#attempt(() => place.recall(), "The failed window did not say what was said.", Math.min(RECALL_WAIT_MS, this.waitMs));
    return recalled.problem ? chat : { ...recalled.value, listens: chat.listens };
  }

  async #attempt(work, lateMessage, waitMs = this.waitMs) {
    try {
      return { value: await withinTime(work, waitMs, lateMessage), problem: null };
    } catch (error) {
      return { value: null, problem: error instanceof Error ? error.message : String(error) };
    }
  }
}
