import type { VRM } from "@pixiv/three-vrm";
import type { Avatar } from "../avatar";
import { StreamGate } from "./gate";
import type { Pose, StreamLights } from "./message";
import { samplePose } from "./pose";
import { Publisher, type Delivery, type LostReason, type Snapshot } from "./publisher";
import { RANGES, readSettings, saveSettings, type OutputSettings, type Range } from "./settings";

const OUTPUT_PAGE = "output.html";
const UNAVAILABLE = "Stream output needs ArtyBox opened on this computer at 127.0.0.1 or localhost, run with npm run dev or npm run preview.";
const NOTHING_TO_SHOW = "Nothing to show, so the output view is blank: load a character and turn portrait mode off.";
const RECONNECTING = "Reconnecting to the local server. The output view is blank until it answers.";
const ID_BYTES = 16;
const LOST: Record<LostReason, string> = {
  replaced: "Stream output was switched off: another ArtyBox window took it over, or the local server restarted.",
  unreachable: "Stream output was switched off: the local server stopped answering.",
};

export interface StreamElements {
  toggle: HTMLButtonElement;
  pause: HTMLButtonElement;
  panel: HTMLElement;
}

export interface StreamHost {
  avatar(): Avatar | null;
  lights(): StreamLights | undefined;
  hidesFacing(): boolean;
  holdsPicture(): boolean;
  advanceUnseen(): void;
  notify(message: string): void;
  switchedOn?(): void;
}

export interface StreamControls {
  isOn(): boolean;
  tick(): void;
  replyStarted(): void;
  spoke(text: string): void;
  clearCaption(): void;
  switchOff(): void;
  closePanel(): void;
  characterHidden(): void;
}

function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "stream-field";
  label.append(text, control);
  return label;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  made.addEventListener("click", onClick);
  return made;
}

function slider(range: Range, value: number, onInput: (value: number) => void): HTMLInputElement {
  const input = document.createElement("input");
  Object.assign(input, { type: "range", min: String(range.min), max: String(range.max), value: String(value) });
  input.addEventListener("input", () => onInput(Number(input.value)));
  return input;
}

function select<Value extends string>(options: [Value, string][], value: Value, onChange: (value: Value) => void): HTMLSelectElement {
  const made = document.createElement("select");
  for (const [id, text] of options) made.add(new Option(text, id));
  made.value = value;
  made.addEventListener("change", () => onChange(made.value as Value));
  return made;
}

function unguessableId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(ID_BYTES)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function setupStream(elements: StreamElements, host: StreamHost): StreamControls {
  const gate = new StreamGate();
  const settings = readSettings(localStorage);
  let publisher: Publisher | null = null;
  let ticker: Worker | null = null;
  let starting = false;
  let attempt = 0;
  let sentPose: Pose | null = null;

  const status = document.createElement("p");
  status.className = "addons-status";
  status.setAttribute("role", "status");

  const say = (message: string): void => {
    if (status.textContent !== message) status.textContent = message;
  };

  function change<Key extends keyof OutputSettings>(key: Key, value: OutputSettings[Key]): void {
    settings[key] = value;
    saveSettings(localStorage, settings);
  }

  function showState(): void {
    power.textContent = gate.on ? "Switch stream output off" : "Switch stream output on";
    elements.pause.hidden = !gate.on;
    elements.pause.textContent = gate.paused ? "Show stream" : "Hide stream";
    elements.pause.setAttribute("aria-pressed", String(gate.paused));
  }

  function followVisibility(): void {
    const needed = gate.on && document.hidden;
    if (needed && !ticker) {
      ticker = new Worker(new URL("./ticker.ts", import.meta.url), { type: "module" });
      ticker.onmessage = () => host.advanceUnseen();
    } else if (!needed && ticker) {
      ticker.terminate();
      ticker = null;
    }
  }

  function switchOff(): void {
    const closing = publisher;
    publisher = null;
    starting = false;
    attempt += 1;
    gate.switchOff();
    void closing?.close();
    followVisibility();
    showState();
    say("Off. Nothing is sent to the output view.");
  }

  function describe(viewers: number, delivery: Delivery): string {
    if (gate.paused) return "Hidden. The output view shows nothing.";
    if (viewers === 0) return "On. No output view is connected yet.";
    if (!host.avatar()?.hasModel) return NOTHING_TO_SHOW;
    if (delivery.kind === "failed") return `The character could not be copied to the output view: ${delivery.reason}. Trying again.`;
    if (delivery.kind === "preparing") return "Copying the character to the output view.";
    return "Live. The output view shows the character.";
  }

  function createPublisher(): Publisher {
    const next: Publisher = new Publisher({
      fetch: (url, init) => fetch(url, init),
      base: import.meta.env.BASE_URL,
      id: unguessableId(),
      now: () => performance.now(),
      onLost: (reason) => {
        if (publisher !== next) return;
        switchOff();
        say(LOST[reason]);
        host.notify(LOST[reason]);
      },
      onViewers: (count, delivery) => {
        if (publisher === next) say(describe(count, delivery));
      },
      onReconnecting: () => {
        if (publisher === next) say(RECONNECTING);
      },
    });
    return next;
  }

  async function switchOn(): Promise<void> {
    starting = true;
    const thisAttempt = ++attempt;
    try {
      const next = createPublisher();
      const claimed = await next.claim();
      if (thisAttempt !== attempt) {
        if (claimed) void next.close();
        return;
      }
      starting = false;
      if (!claimed) {
        say(UNAVAILABLE);
        return;
      }
      publisher = next;
      gate.switchOn();
      host.switchedOn?.();
      say("On. Waiting for the character view.");
      followVisibility();
      showState();
    } catch (error) {
      switchOff();
      say(`Stream output could not start: ${(error as Error).message}. You can try again.`);
    }
  }

  function currentPose(avatar: Avatar, vrm: VRM): Pose {
    if (!sentPose || !host.holdsPicture()) sentPose = samplePose(vrm, avatar.isWaving(), host.hidesFacing());
    return sentPose;
  }

  function snapshot(): Snapshot | null {
    const avatar = host.avatar();
    const model = avatar?.modelSource;
    if (!gate.live || !avatar?.vrm || !model) return null;
    const vrm = avatar.vrm;
    return {
      look: { model, rules: avatar.visibilityRules, items: avatar.attachedLooks() },
      pose: () => currentPose(avatar, vrm),
      caption: settings.captions ? gate.caption : "",
      settings: { ...settings },
      lights: host.lights(),
    };
  }

  const power = button("", () => {
    if (gate.on) switchOff();
    else if (!starting) void switchOn();
  });
  const link = document.createElement("input");
  Object.assign(link, { type: "text", readOnly: true, value: new URL(`${import.meta.env.BASE_URL}${OUTPUT_PAGE}`, window.location.origin).href });
  link.addEventListener("focus", () => link.select());
  const captionsOn = document.createElement("input");
  Object.assign(captionsOn, { type: "checkbox", checked: settings.captions });
  captionsOn.addEventListener("change", () => change("captions", captionsOn.checked));

  const head = document.createElement("div");
  head.className = "addons-head";
  const title = document.createElement("span");
  title.className = "addons-title";
  title.textContent = "Stream output";
  head.append(title, button("Close", () => closePanel()));
  elements.panel.append(
    head,
    power,
    status,
    labelled("Browser source address", link),
    labelled("Framing", select([["close", "Close up"], ["full", "Full length"]], settings.view, (value) => change("view", value))),
    labelled("Character size", slider(RANGES.size, settings.size, (value) => change("size", value))),
    labelled("Left or right", slider(RANGES.x, settings.x, (value) => change("x", value))),
    labelled("Down or up", slider(RANGES.y, settings.y, (value) => change("y", value))),
    labelled("Captions", captionsOn),
    labelled("Caption place", select([["bottom", "Bottom"], ["top", "Top"]], settings.captionPlace, (value) => change("captionPlace", value))),
    labelled("Caption size", slider(RANGES.captionSize, settings.captionSize, (value) => change("captionSize", value))),
  );

  function closePanel(): void {
    elements.panel.hidden = true;
    elements.toggle.setAttribute("aria-expanded", "false");
  }

  elements.toggle.addEventListener("click", () => {
    elements.panel.hidden = !elements.panel.hidden;
    elements.toggle.setAttribute("aria-expanded", String(!elements.panel.hidden));
  });
  elements.pause.addEventListener("click", () => {
    gate.setPaused(!gate.paused);
    if (gate.paused) void publisher?.hideNow();
    showState();
  });
  document.addEventListener("visibilitychange", followVisibility);
  window.addEventListener("pagehide", switchOff);
  switchOff();

  return {
    isOn: () => gate.on,
    tick: () => publisher?.publish(snapshot()),
    replyStarted: () => gate.replyStarted(),
    spoke: (text) => gate.spoke(text),
    clearCaption: () => gate.clearCaption(),
    switchOff,
    closePanel,
    characterHidden: () => {
      if (!gate.on) return;
      void publisher?.hideNow();
      say(NOTHING_TO_SHOW);
    },
  };
}
