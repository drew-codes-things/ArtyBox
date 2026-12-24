import type { PetBridge, PetHabit, PetSettings, PetSwitch } from "./bridge";

export interface PetSettingsParts {
  toggle: HTMLButtonElement;
  panel: HTMLElement;
  choices: HTMLElement;
  switches: Record<PetSwitch, HTMLInputElement>;
  size: HTMLSelectElement;
  limits: HTMLElement;
  problem: HTMLElement;
  away: HTMLElement;
  awayChoices: HTMLElement;
  comeBack: HTMLButtonElement;
}

export interface PetSettingsPanel {
  showAway(isAway: boolean): void;
  close(): void;
}

function paragraph(text: string): HTMLParagraphElement {
  const line = document.createElement("p");
  line.textContent = text;
  return line;
}

export async function setupPetSettings(bridge: Pick<PetBridge, "read" | "change" | "onSettings">, parts: PetSettingsParts): Promise<PetSettingsPanel> {
  const names = Object.keys(parts.switches) as PetSwitch[];
  const show = (settings: PetSettings): void => {
    for (const name of names) {
      parts.switches[name].checked = settings.switches[name];
      parts.switches[name].disabled = settings.unavailable.includes(name as PetHabit);
    }
    parts.size.value = settings.size;
    parts.limits.replaceChildren(...settings.limits.map(paragraph));
    parts.problem.textContent = settings.problem;
    parts.problem.hidden = settings.problem === "";
  };
  const change = (name: PetSwitch | "size", value: boolean | string): void => void bridge.change(name, value).then(show);
  const setOpen = (isOpen: boolean): void => {
    parts.panel.hidden = !isOpen;
    parts.toggle.setAttribute("aria-expanded", String(isOpen));
  };

  for (const name of names) parts.switches[name].addEventListener("change", () => change(name, parts.switches[name].checked));
  parts.size.addEventListener("change", () => change("size", parts.size.value));
  parts.toggle.addEventListener("click", () => setOpen(parts.panel.hidden !== false));
  parts.comeBack.addEventListener("click", () => change("isOpen", false));
  bridge.onSettings(show);
  parts.toggle.hidden = false;
  show(await bridge.read());
  return {
    showAway: (isAway) => {
      (isAway ? parts.awayChoices : parts.panel).append(parts.choices);
      parts.away.hidden = !isAway;
      if (isAway) parts.comeBack.focus();
    },
    close: () => setOpen(false),
  };
}
