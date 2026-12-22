import { BrainError } from "./brain";
import type { RoomConfig } from "./config";
import type { HandsFreeProblem } from "./handsfree";
import { fetchModelListing, type ModelFetch } from "./models";
import type { VoiceAnswer } from "./voice";

export type BrainHealth = "ok" | "no-address" | "unreachable" | "signed-out";
export type VoiceHealth = "ok" | "down" | "absent";
export type SignInHint = "connection" | "app";

export interface Trouble {
  what: string;
  fix: string;
}

const REFUSED = [401, 403];
const NO_LIST = [404, 405, 501];

export async function probeBrain(config: RoomConfig | null, fetchImpl?: ModelFetch): Promise<BrainHealth> {
  if (!config) return "no-address";
  try {
    await fetchModelListing(config, fetchImpl);
    return "ok";
  } catch (error) {
    if (error instanceof SyntaxError) return "ok";
    const status = error instanceof BrainError ? error.status : 0;
    if (REFUSED.includes(status)) return "signed-out";
    return NO_LIST.includes(status) ? "ok" : "unreachable";
  }
}

const BRAIN_TROUBLES: Record<Exclude<BrainHealth, "ok">, Trouble> = {
  "no-address": { what: "No brain address is set.", fix: "Use the Connection button to enter it." },
  unreachable: { what: "The brain cannot be reached.", fix: "Check that it is running and that this device is online, or reload the page if you have to sign in first." },
  "signed-out": { what: "You are signed out: the brain refused the key.", fix: "Use the Connection button to enter the key again." },
};

const APP_SIGN_IN_FIX = "Close ArtyBox and open it again from the Arty app.";

const MIC_TROUBLES: Record<HandsFreeProblem, Trouble> = {
  blocked: { what: "The microphone is blocked.", fix: "Allow the microphone for this page in the browser's settings, then switch hands-free on again." },
  missing: { what: "No microphone was found.", fix: "Plug one in or pick one in your system settings, then try again." },
  busy: { what: "The microphone could not be opened.", fix: "Close other apps that are using it, then try again." },
  lost: { what: "The microphone was disconnected.", fix: "Plug it back in, then switch hands-free on again." },
  failed: { what: "The microphone did not start.", fix: "Check that this page is opened over https or on this computer, then try again." },
  service: { what: "The browser's speech recognition service is not working.", fix: "Check your internet connection and try again, or type instead." },
};

const VOICE_TROUBLES: Record<Exclude<VoiceHealth, "ok">, Trouble> = {
  down: { what: "The voice service is not answering, so replies show as captions only.", fix: "Check that Arty's voice service is running. This clears when a sentence is spoken again." },
  absent: { what: "This brain has no voice, so replies show as captions only.", fix: "Set up Arty's voice service, or carry on reading the captions." },
};

const SOUND_TROUBLE: Trouble = { what: "The browser is blocking sound.", fix: "Press this light or send a message to let sound play, and check this page's sound setting." };

export function micTrouble(problem: HandsFreeProblem): Trouble {
  return MIC_TROUBLES[problem];
}

export class Health {
  private brain: BrainHealth | null = null;
  private voice: VoiceHealth = "ok";
  private mic: HandsFreeProblem | null = null;
  private soundBlocked = false;

  constructor(
    private readonly signIn: SignInHint,
    private readonly changed: () => void = () => undefined,
  ) {}

  setBrain(brain: BrainHealth): void {
    this.update(() => {
      this.brain = brain;
    });
  }

  setVoice(voice: VoiceHealth): void {
    this.update(() => {
      this.voice = voice;
    });
  }

  heardVoiceAnswer(kind: VoiceAnswer["kind"]): void {
    if (kind === "audio" || kind === "language") this.setVoice("ok");
    else this.setVoice(kind === "absent" ? "absent" : "down");
  }

  setMic(problem: HandsFreeProblem | null): void {
    this.update(() => {
      this.mic = problem;
    });
  }

  micProblem(): HandsFreeProblem | null {
    return this.mic;
  }

  setSoundBlocked(blocked: boolean): void {
    this.update(() => {
      this.soundBlocked = blocked;
    });
  }

  status(): "checking" | "ok" | "trouble" {
    if (this.troubles().length > 0) return "trouble";
    return this.brain === null ? "checking" : "ok";
  }

  troubles(): Trouble[] {
    const found: Trouble[] = [];
    if (this.brain && this.brain !== "ok") found.push(this.brainTrouble(this.brain));
    if (this.mic) found.push(micTrouble(this.mic));
    if (this.voice !== "ok") found.push(VOICE_TROUBLES[this.voice]);
    if (this.soundBlocked) found.push(SOUND_TROUBLE);
    return found;
  }

  private brainTrouble(brain: Exclude<BrainHealth, "ok">): Trouble {
    const trouble = BRAIN_TROUBLES[brain];
    return brain === "signed-out" && this.signIn === "app" ? { ...trouble, fix: APP_SIGN_IN_FIX } : trouble;
  }

  private update(change: () => void): void {
    const before = JSON.stringify([this.status(), this.troubles()]);
    change();
    if (JSON.stringify([this.status(), this.troubles()]) !== before) this.changed();
  }
}
