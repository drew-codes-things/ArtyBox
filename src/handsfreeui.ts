import { HandsFree, type HandsFreeDeps, type HandsFreeState } from "./handsfree";
import { BrowserMic } from "./micinput";
import { PushToTalk, recognitionConstructor } from "./recognition";

export const HANDSFREE_LABELS: Record<HandsFreeState, string> = {
  off: "Hands-free: off",
  opening: "Hands-free: starting",
  listening: "Mic on: listening",
  hearing: "Mic on: hearing you",
};

export const NOTE_SEEN_KEY = "artybox.handsfree-note-seen";

type PageHooks = Pick<HandsFreeDeps, "isReplying" | "replyText" | "talkOver" | "send" | "hold" | "filmAudible" | "onMuted" | "onTranscript" | "onProblem" | "onWorking">;

export interface HandsFreeButtonDeps extends PageHooks {
  button: HTMLButtonElement;
  note: HTMLElement;
  unlockAudio(): void;
  onSwitch(on: boolean): void;
}

export interface HandsFreeSwitch {
  isOn(): boolean;
  on(): Promise<boolean>;
  off(): void;
  skipFilmLine(): void;
}

export function setupHandsFree(deps: HandsFreeButtonDeps): HandsFreeSwitch {
  const Recognition = recognitionConstructor();
  if (!Recognition) return { isOn: () => false, on: async () => false, off: () => undefined, skipFilmLine: () => undefined };
  const handsFree = new HandsFree({
    ...deps,
    createMic: () => new BrowserMic(),
    createRecognizer: (handlers) => new PushToTalk(Recognition, handlers),
    onState: (state) => {
      deps.button.textContent = HANDSFREE_LABELS[state];
      deps.button.dataset.state = state;
      deps.button.setAttribute("aria-pressed", String(state !== "off"));
      deps.onSwitch(state !== "off");
    },
  });
  const off = (): void => handsFree.stop();
  const on = async (): Promise<boolean> => {
    if (document.hidden) return false;
    deps.unlockAudio();
    deps.note.hidden = true;
    localStorage.setItem(NOTE_SEEN_KEY, "1");
    await handsFree.start();
    return handsFree.isOn();
  };
  deps.button.hidden = false;
  deps.note.hidden = localStorage.getItem(NOTE_SEEN_KEY) !== null;
  deps.button.addEventListener("click", () => {
    if (handsFree.isOn()) return off();
    void on();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) off();
  });
  window.addEventListener("pagehide", off);
  return { isOn: () => handsFree.isOn(), on, off, skipFilmLine: () => handsFree.skipFilmLine() };
}
