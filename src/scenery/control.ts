import { SCENERY_CHOICES, parseScenery, type SceneryChoice } from "./mood";

export const SCENERY_KEY = "artybox.scenery";

export function storedScenery(storage: Pick<Storage, "getItem">): SceneryChoice {
  return parseScenery(storage.getItem(SCENERY_KEY));
}

export function bindScenery(select: HTMLSelectElement, storage: Pick<Storage, "getItem" | "setItem">, apply: (choice: SceneryChoice) => void): void {
  for (const choice of SCENERY_CHOICES) select.add(new Option(choice.label, choice.id));
  select.value = storedScenery(storage);
  select.addEventListener("change", () => {
    const choice = parseScenery(select.value);
    storage.setItem(SCENERY_KEY, choice);
    apply(choice);
  });
}
