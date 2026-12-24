import type { RoomConfig } from "./config";
import { Health, probeBrain, type SignInHint } from "./health";

export const BRAIN_CHECK_MS = 30000;
export const SOUND_CHECK_MS = 2000;
export const ALL_WORKING = "Everything is working.";
export const STILL_CHECKING = "Checking.";

export interface HealthLightDeps {
  button: HTMLButtonElement;
  panel: HTMLElement;
  signIn: SignInHint;
  config(): RoomConfig | null;
  soundBlocked(): boolean;
  unlockAudio(): void;
  signedOut?(): void;
}

export interface HealthLight {
  health: Health;
  check(): Promise<void>;
}

const STATUS_LABELS = { checking: "Status: checking", ok: "Status: everything is working", trouble: "Status: something is not working" };

async function watchMicPermission(health: Health): Promise<void> {
  try {
    const permission = await navigator.permissions.query({ name: "microphone" as PermissionName });
    permission.addEventListener("change", () => {
      if (permission.state !== "denied" && health.micProblem() === "blocked") health.setMic(null);
    });
  } catch {
    return;
  }
}

function line(text: string): HTMLParagraphElement {
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  return paragraph;
}

export function setupHealthLight(deps: HealthLightDeps): HealthLight {
  const render = (): void => {
    const status = health.status();
    deps.button.dataset.status = status;
    deps.button.setAttribute("aria-label", STATUS_LABELS[status]);
    deps.button.title = STATUS_LABELS[status];
    const lines = health.troubles().map((trouble) => line(`${trouble.what} ${trouble.fix}`));
    deps.panel.replaceChildren(...(lines.length > 0 ? lines : [line(status === "ok" ? ALL_WORKING : STILL_CHECKING)]));
  };
  const health = new Health(deps.signIn, render);
  let latest = 0;
  const check = async (): Promise<void> => {
    const version = ++latest;
    health.setSoundBlocked(deps.soundBlocked());
    const brain = await probeBrain(deps.config(), undefined, deps.signIn);
    if (version !== latest) return;
    health.setBrain(brain);
    if (brain === "signed-out") deps.signedOut?.();
  };
  deps.button.addEventListener("click", () => {
    const open = deps.panel.hidden;
    deps.panel.hidden = !open;
    deps.button.setAttribute("aria-expanded", String(open));
    if (!open) return;
    deps.unlockAudio();
    void check();
  });
  void watchMicPermission(health);
  window.setInterval(() => health.setSoundBlocked(deps.soundBlocked()), SOUND_CHECK_MS);
  window.setInterval(() => {
    if (!document.hidden) void check();
  }, BRAIN_CHECK_MS);
  window.addEventListener("online", () => void check());
  window.addEventListener("offline", () => void check());
  render();
  return { health, check };
}
