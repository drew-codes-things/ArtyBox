import { HandsFree, type HandsFreeDeps, type HandsFreeState } from "./handsfree";
import { BrowserMic } from "./micinput";
import { PushToTalk, recognitionConstructor } from "./recognition";

export const HANDSFREE_LABELS: Record<HandsFreeState, string> = {
  off: "Hands-free: off",
  opening: "Hands-free: starting",
  listening: "Mic on: listening",
  hearing: "Mic on: hearing you",
};

type PageHooks = Pick<HandsFreeDeps, "isReplying" | "replyText" | "talkOver" | "send" | "onTranscript" | "onProblem" | "onWorking">;

export interface HandsFreeButtonDeps extends PageHooks {
  button: HTMLButtonElement;
  unlockAudio(): void;
  onSwitch(on: boolean): void;
}

export interface HandsFreeSwitch {
  isOn(): boolean;
  off(): void;
}

export function setupHandsFree(deps: HandsFreeButtonDeps): HandsFreeSwitch {
  const Recognition = recognitionConstructor();
  if (!Recognition) return { isOn: () => false, off: () => undefined };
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
  deps.button.hidden = false;
  deps.button.addEventListener("click", () => {
    if (handsFree.isOn()) return off();
    if (document.hidden) return;
    deps.unlockAudio();
    void handsFree.start();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) off();
  });
  window.addEventListener("pagehide", off);
  return { isOn: () => handsFree.isOn(), off };
}
