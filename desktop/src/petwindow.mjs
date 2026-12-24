import { CHAT_MOVE_WAIT_MS, RECALL_WAIT_MS, withinTime } from "./chatmove.mjs";
import { petArea, placePet, resizePet } from "./petplace.mjs";
import { clicksPassThrough, petActivity, petOpacity, petWindowState } from "./petrules.mjs";
import { startWalk, walkingBounds, walkOn, wasMoved } from "./petwalk.mjs";

export const TICK_MS = 50;
export const NAP_TICK_MS = 500;
export const MOVE_SETTLES_MS = 1500;
const HIDE_WAIT_MS = 300;
const MS_PER_SECOND = 1000;
const QUIET_REPORT = Object.freeze({ isTalking: false, isMotionReduced: false, isDraftSent: false, solid: [] });

export const PET_LOOK = Object.freeze({
  frame: false,
  transparent: true,
  backgroundColor: "#00000000",
  hasShadow: false,
  resizable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  skipTaskbar: true,
  title: "ArtyBox pet",
});

const restInTime = (work) => withinTime(work, CHAT_MOVE_WAIT_MS, "The pet did not rest in time.");
const soonest = (work, waitMs) => withinTime(() => work, waitMs, "").catch(() => undefined);

export class PetWindow {
  #place;
  #resting = null;
  #report = QUIET_REPORT;
  #spokenToAt;
  #isShown = false;
  #isHiddenBySystem = false;
  #isOnTop = false;
  #passesClicks = false;
  #sentLook = "";
  #movedAt = null;
  #walk = null;
  #tickedAt = 0;
  #timer = null;
  #tickEveryMs = TICK_MS;

  constructor({ window, page, support, fullScreen, switches, savePlace, place, areas, senses, mayShow, onChange, now = Date.now }) {
    Object.assign(this, { window, page, support, fullScreen, switches, savePlace, areas, senses, mayShow, onChange, now });
    this.#place = place;
    this.#spokenToAt = now();
    for (const name of ["hide", "minimize"]) window.on(name, () => this.#hiddenBySystem(true));
    for (const name of ["show", "restore"]) window.on(name, () => this.#hiddenBySystem(false));
    window.once("closed", () => this.#stopTicking());
  }

  isShown() {
    return this.#isShown && this.window.isVisible() && !this.window.isMinimized();
  }

  hear(report) {
    this.#report = report;
    if (report.isTalking) this.#spokenToAt = this.now();
    if (report.isTalking && this.#isNapping()) this.#tick();
  }

  async receive(chat) {
    if (!this.#state().draws) {
      this.#resting = chat;
      return;
    }
    this.#show();
    await this.page.receive(chat, true);
  }

  async handOver() {
    const chat = this.#resting ?? (await this.page.handOver());
    this.#resting = null;
    return chat;
  }

  given() {
    return this.#resting ?? this.page.given();
  }

  recall() {
    return this.page.take();
  }

  async discard() {
    this.destroy();
  }

  destroy() {
    if (this.window.isDestroyed()) return;
    this.keepPlace();
    this.fullScreen.stop();
    this.#stopTicking();
    this.window.destroy();
  }

  keepPlace() {
    this.savePlace(this.#place);
  }

  async follow() {
    const { isOnTop, draws } = this.#state();
    if (isOnTop !== this.#isOnTop) {
      this.#isOnTop = isOnTop;
      this.window.setAlwaysOnTop(isOnTop);
    }
    if (!draws && this.#resting === null) await this.#rest();
    if (draws && this.#resting !== null) await this.#wake();
    return this.#resting;
  }

  comeBackOnScreen() {
    this.#putAt(placePet(this.#place, this.areas()));
  }

  resize(name) {
    this.#walk = null;
    this.#putAt(resizePet(this.#place, name, this.areas()));
    this.keepPlace();
  }

  #state() {
    return petWindowState({ switches: this.switches(), isHidden: this.#isHiddenBySystem, fullScreen: this.fullScreen.state(), support: this.support });
  }

  async #rest() {
    const taking = this.page.handOver();
    await soonest(taking, HIDE_WAIT_MS);
    this.#hide();
    this.#resting = await restInTime(() => taking).catch(() => restInTime(() => this.page.handOver()));
  }

  async #wake() {
    const chat = this.#resting;
    this.#show();
    const give = (given) => withinTime(() => this.page.receive(given, true), CHAT_MOVE_WAIT_MS, "The pet did not wake in time.");
    try {
      await give(chat);
    } catch (error) {
      if (!chat.listens) throw error;
      this.#resting = await withinTime(() => this.recall(), RECALL_WAIT_MS, "").catch(() => chat);
      await give({ ...this.#resting, listens: false });
    }
    this.#resting = null;
  }

  #hiddenBySystem(isHidden) {
    if (!this.#isShown && isHidden) return;
    if (isHidden === this.#isHiddenBySystem) return;
    this.#isHiddenBySystem = isHidden;
    this.onChange();
  }

  #show() {
    this.#isShown = true;
    this.#sentLook = "";
    this.#tickedAt = this.now();
    if (this.#timer === null) this.#tickEvery(TICK_MS);
    if (this.mayShow) this.window.showInactive();
  }

  #hide() {
    this.#isShown = false;
    this.#stopTicking();
    if (!this.#isHiddenBySystem) this.window.hide();
  }

  #tickEvery(ms) {
    clearInterval(this.#timer);
    this.#tickEveryMs = ms;
    this.#timer = setInterval(() => this.#tick(), ms);
  }

  #isNapping() {
    return this.#timer !== null && this.#tickEveryMs === NAP_TICK_MS;
  }

  #stopTicking() {
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #tick() {
    const now = this.now();
    const elapsedMs = this.#isNapping() ? 0 : now - this.#tickedAt;
    this.#tickedAt = now;
    if (this.support.canPlaceItself) this.#noticeMove(now);
    if (this.#report.isTalking) this.#spokenToAt = now;
    const activity = petActivity({
      switches: this.switches(),
      support: this.support,
      reducedMotion: this.#report.isMotionReduced,
      isTalking: this.#report.isTalking,
      idleSeconds: this.senses.idleSeconds(),
      secondsSinceSpokenTo: (now - this.#spokenToAt) / MS_PER_SECOND,
    });
    const nextTickMs = activity === "nap" ? NAP_TICK_MS : TICK_MS;
    if (nextTickMs !== this.#tickEveryMs) this.#tickEvery(nextTickMs);
    const direction = this.#step(activity, elapsedMs);
    this.#sendLook({ activity: direction === 0 && activity === "walk" ? "stand" : activity, direction, opacity: this.#meetMouse() });
  }

  #noticeMove(now) {
    const { x, y } = this.window.getBounds();
    if (wasMoved(this.#place, { x, y })) {
      this.#movedAt = now;
      this.#walk = null;
      this.#place = { ...this.#place, x, y };
      return;
    }
    if (this.#movedAt === null || now - this.#movedAt < MOVE_SETTLES_MS) return;
    this.#movedAt = null;
    const settled = placePet(this.#place, this.areas());
    if (wasMoved(this.#place, settled)) this.#putAt(settled);
    this.keepPlace();
  }

  #step(activity, elapsedMs) {
    const areas = this.areas();
    const area = petArea(this.#place, areas) ?? areas[0];
    if (activity !== "walk" || this.#movedAt !== null || area === undefined) {
      this.#walk = null;
      return 0;
    }
    this.#walk = walkOn(this.#walk ?? startWalk(this.#place), this.#place, area, elapsedMs);
    const next = walkingBounds(this.#walk, this.#place, area);
    if (next.x !== this.#place.x || next.y !== this.#place.y) this.#putAt(next);
    return this.#walk.direction;
  }

  #meetMouse() {
    const { support } = this;
    const switches = this.switches();
    const mouse = this.senses.mouse();
    const solid = this.#report.solid.map((box) => ({ ...box, x: box.x + this.#place.x, y: box.y + this.#place.y }));
    const passes = clicksPassThrough({ switches, support, solid, mouse });
    if (passes !== this.#passesClicks) {
      this.#passesClicks = passes;
      this.window.setIgnoreMouseEvents(passes);
    }
    return petOpacity({ switches, support, bounds: this.#place, mouse });
  }

  #sendLook(look) {
    const text = JSON.stringify(look);
    if (text === this.#sentLook) return;
    this.#sentLook = text;
    this.window.webContents.send("pet:look", look);
  }

  #putAt(place) {
    this.#place = place;
    this.window.setBounds(place);
  }
}
