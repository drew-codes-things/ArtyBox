import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeTarget, OutfitChange } from "../src/addons/change";
import { CHANGES_KEY, chosenChange, forgetChange, saveChange } from "../src/moves/changestore";
import { EXAMPLE_MOVES } from "../src/moves/examples";
import { setupMoves } from "../src/moves/panel";
import { saveMove } from "../src/moves/store";
import { type SmallElement, installSmallPage, memoryStore } from "./helpers/small-dom";

const OWN_MOVE = { steps: [{ seconds: 0.5, knees: 1 }] };
const SHIPPED: OutfitChange = { animationId: "spin", move: null, seconds: 3, swapAt: 0.4, cover: "turn" };
const GOTH: ChangeTarget = { key: "outfit:pal/goth", label: "Outfit: Goth", original: SHIPPED };
const HAT: ChangeTarget = { key: "item:hat", label: "Item: Hat", original: null };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("saved changes", () => {
  it("take the place of the default until they are forgotten", () => {
    const storage = memoryStore();
    const own: OutfitChange = { ...SHIPPED, animationId: null, move: OWN_MOVE, cover: "fade" };
    expect(chosenChange(storage, GOTH)).toEqual(SHIPPED);
    expect(saveChange(storage, GOTH, own)).toBe(true);
    expect([chosenChange(storage, GOTH), chosenChange(storage, HAT)]).toEqual([own, null]);
    expect(forgetChange(storage, GOTH)).toBe(true);
    expect(chosenChange(storage, GOTH)).toEqual(SHIPPED);
  });

  it("can switch the default off", () => {
    const storage = memoryStore();
    saveChange(storage, GOTH, { ...SHIPPED, animationId: null, cover: "none" });
    expect(chosenChange(storage, GOTH)).toBeNull();
  });

  it("are checked again when they are read", () => {
    for (const saved of ["{", "[]", "7", "null", JSON.stringify({ [GOTH.key]: { cover: "strobe" } }), JSON.stringify({ [GOTH.key]: 3 })]) {
      expect(chosenChange(memoryStore({ [CHANGES_KEY]: saved }), GOTH), saved).toEqual(SHIPPED);
    }
  });

  it("say when the browser cannot keep them", () => {
    const blocked = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } };
    expect([saveChange(blocked, GOTH, SHIPPED), forgetChange(blocked, GOTH)]).toEqual([false, false]);
  });
});

function rig(start: ChangeTarget[] = [GOTH, HAT], problem: string | null = null) {
  const page = installSmallPage();
  const storage = memoryStore();
  const wardrobe = { targets: start };
  const preview = vi.fn(async (_change: OutfitChange) => problem);
  const toggle = page.getElementById("gestures-toggle");
  const panel = page.getElementById("gestures-panel");
  panel.hidden = true;
  const controls = setupMoves(
    { toggle: toggle as unknown as HTMLButtonElement, panel: panel as unknown as HTMLElement },
    {
      request: async function* () {},
      ready: () => true,
      play: () => null,
      storage,
      changes: { targets: () => wardrobe.targets, animations: () => [{ id: "spin", name: "Spin" }], preview },
    },
  );
  toggle.click();
  const group = panel.find((element) => element.getAttribute("role") === "group");
  const field = (label: string): SmallElement => {
    const found = group.find((element) => element.tag === "label" && element.childNodes[0] === label);
    return found.childNodes[1] as SmallElement;
  };
  const press = async (text: string): Promise<void> => {
    group.find((element) => element.tag === "button" && element.textContent === text).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const pick = (label: string, value: string): void => {
    field(label).value = value;
    field(label).fire("change");
  };
  const values = () => ["Outfit or item", "Movement", "Length in seconds", "Swap after this percent of the length", "Cover"].map((label) => field(label).value);
  const status = group.find((element) => element.getAttribute("role") === "status");
  const labels = (label: string) => field(label).childNodes.map((option) => (option as SmallElement).textContent);
  return { page, storage, wardrobe, preview, controls, group, field, press, pick, values, status, labels, panel };
}

describe("editing a change in the Moves panel", () => {
  it("starts with what the outfit has", () => {
    const view = rig();
    expect(view.values()).toEqual([GOTH.key, "animation:spin", "3", "40", "turn"]);
    expect(view.labels("Outfit or item")).toEqual(["Outfit: Goth", "Item: Hat"]);
    view.pick("Outfit or item", HAT.key);
    expect(view.values()).toEqual([HAT.key, "none", "2", "50", "none"]);
    expect(view.status.textContent).toBe("This is the default.");
  });

  it("shows a preview without saving it", async () => {
    const view = rig();
    view.pick("Movement", "move:Bow");
    view.pick("Length in seconds", "4.5");
    view.pick("Swap after this percent of the length", "35");
    view.pick("Cover", "sparkle");
    await view.press("Preview change");
    expect(view.preview).toHaveBeenCalledWith({ animationId: null, move: EXAMPLE_MOVES[4], seconds: 4.5, swapAt: 0.35, cover: "sparkle" });
    expect(view.status.textContent).toBe("Showing the change. The clothes stay as they are.");
    expect(view.storage.getItem(CHANGES_KEY)).toBeNull();
  });

  it("says why a preview does not play", async () => {
    const view = rig([GOTH], "Not now.");
    await view.press("Preview change");
    expect(view.status.textContent).toBe("Not now.");
  });

  it("saves it, shows it again and goes back to the default", async () => {
    const view = rig();
    view.pick("Length in seconds", "5");
    view.pick("Movement", "none");
    await view.press("Save change");
    expect(view.status.textContent).toBe("Saved in this browser.");
    expect(chosenChange(view.storage, GOTH)).toEqual({ ...SHIPPED, animationId: null, seconds: 5 });
    view.pick("Outfit or item", HAT.key);
    view.pick("Outfit or item", GOTH.key);
    expect([view.values()[2], view.status.textContent]).toEqual(["5", "This is your own change."]);
    await view.press("Back to the default");
    expect(view.values()).toEqual([GOTH.key, "animation:spin", "3", "40", "turn"]);
    expect([view.storage.getItem(CHANGES_KEY), view.status.textContent]).toEqual(["{}", "Back to the default."]);
  });

  it.each([
    ["Length in seconds", "0.5", "Type a length from 1 to 10 seconds."],
    ["Length in seconds", "", "Type a length from 1 to 10 seconds."],
    ["Swap after this percent of the length", "90", "Type a swap moment from 25 to 75 percent."],
  ])("refuses %s of '%s', says why and puts the focus there", async (label, value, message) => {
    const view = rig();
    view.pick(label, value);
    for (const action of ["Save change", "Preview change"]) {
      view.page.body.focus();
      await view.press(action);
      expect([view.status.textContent, view.page.activeElement]).toEqual([message, view.field(label)]);
    }
    expect([view.preview.mock.calls.length, view.storage.getItem(CHANGES_KEY)]).toEqual([0, null]);
  });

  it("says that the browser could not keep it", async () => {
    const view = rig();
    view.storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    for (const action of ["Save change", "Back to the default"]) {
      await view.press(action);
      expect(view.status.textContent).toBe("Not saved: the storage of this browser is full or blocked.");
    }
  });

  it("keeps a movement that is in no list, and one whose saved move was deleted", async () => {
    const view = rig([{ ...GOTH, original: { ...SHIPPED, animationId: null, move: OWN_MOVE } }]);
    expect(view.values()[1]).toBe("present");
    await view.press("Preview change");
    expect(view.preview.mock.calls[0][0].move).toEqual(OWN_MOVE);
    saveMove(view.storage, "Dip", OWN_MOVE);
    for (let press = 0; press < 2; press += 1) view.page.getElementById("gestures-toggle").click();
    expect(view.values()[1]).toBe("move:Dip");
    view.panel.find((element) => element.textContent === "Delete Dip" && element.tag === "button").click();
    expect(view.values()[1]).toBe("present");
  });

  it("follows the character on screen and keeps what is being edited", () => {
    const view = rig();
    view.pick("Outfit or item", HAT.key);
    view.pick("Length in seconds", "7");
    view.controls.refreshChanges();
    expect(view.values()[2]).toBe("7");
    view.wardrobe.targets = [HAT];
    view.controls.refreshChanges();
    expect(view.values()[0]).toBe(HAT.key);
    view.wardrobe.targets = [GOTH];
    view.controls.refreshChanges();
    expect(view.values()[0]).toBe(GOTH.key);
  });

  it("says what is needed when there is nothing to edit", async () => {
    const view = rig([]);
    const note = view.group.find((element) => element.className === "addons-note");
    expect([note.hidden, view.field("Cover").parent!.parent!.hidden]).toEqual([false, true]);
    view.wardrobe.targets = [HAT];
    view.controls.refreshChanges();
    expect([note.hidden, view.field("Cover").parent!.parent!.hidden]).toEqual([true, false]);
  });

  it("names the group and every field for a screen reader and uses native controls for the keyboard", () => {
    const view = rig();
    expect(view.group.getAttribute("aria-label")).toBe("Outfit changes");
    const controls = view.group.descendants().filter(({ tag }) => ["select", "input", "button"].includes(tag));
    expect(controls).toHaveLength(8);
    for (const control of controls) {
      const name = control.tag === "button" ? control.textContent : control.closest("label")?.childNodes[0];
      expect(name).toBeTruthy();
    }
  });
});
