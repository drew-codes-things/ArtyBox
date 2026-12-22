import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhotoMode, type PhotoElements, type PhotoStage } from "../src/photomode";
import { PageElement, stubPage } from "./helpers/photo-page";

let page: ReturnType<typeof stubPage>;

beforeEach(() => {
  page = stubPage();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const NAMES = ["open", "panel", "pose", "expression", "backdrop", "color", "colorField", "save", "close", "status"] as const;

function rig(options: { hasModel?: boolean; noStage?: boolean } = {}) {
  const elements = Object.fromEntries(NAMES.map((name) => [name, new PageElement()])) as Record<(typeof NAMES)[number], PageElement>;
  elements.panel.hidden = true;
  elements.color.value = "#112233";
  const orbit = { yaw: 1, pitch: 0, zoom: 2 };
  const avatar = { hasModel: options.hasModel ?? true, holdForPhoto: vi.fn(), releasePhoto: vi.fn() };
  const room = {
    orbitState: vi.fn(() => orbit),
    setPhotoBackdrop: vi.fn(),
    snapshot: vi.fn(async () => new Blob(["png"])),
    dropPictures: vi.fn(),
  };
  const deps = {
    stage: vi.fn(() => (options.noStage ? null : ({ avatar, room } as unknown as PhotoStage))),
    restoreOrbit: vi.fn(),
    notice: vi.fn(),
  };
  const photo = new PhotoMode(elements as unknown as PhotoElements, deps);
  const choose = (name: "pose" | "expression" | "backdrop" | "color", value: string): void => {
    elements[name].value = value;
    elements[name].dispatchEvent(new Event("input"));
  };
  const save = async (): Promise<void> => {
    elements.save.click();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { photo, elements, avatar, room, deps, orbit, choose, save };
}

describe("entering photo mode", () => {
  it.each([{ noStage: true }, { hasModel: false }])("needs a character on screen (%o)", (options) => {
    const { photo, elements, deps } = rig(options);
    elements.open.click();
    expect(photo.active).toBe(false);
    expect(elements.panel.hidden).toBe(true);
    expect(deps.notice).toHaveBeenCalledWith(expect.stringMatching(/needs the 3D view/));
  });

  it("starts from the current look, holds the character and takes focus", () => {
    const { elements, avatar, room } = rig();
    elements.pose.value = "wave";
    elements.expression.value = "sad";
    elements.backdrop.value = "clear";
    elements.status.textContent = "old";
    elements.open.click();
    expect([elements.pose.value, elements.expression.value, elements.backdrop.value, elements.status.textContent]).toEqual(["current", "current", "scene", ""]);
    expect(elements.panel.hidden).toBe(false);
    expect(elements.colorField.hidden).toBe(true);
    expect(page.body.dataset).toMatchObject({ photo: "on", backdrop: "scene" });
    expect(avatar.holdForPhoto).toHaveBeenLastCalledWith({ pose: "current", expression: "current" });
    expect(room.setPhotoBackdrop).toHaveBeenLastCalledWith("scene", "#112233");
    expect(page.page.activeElement).toBe(elements.pose);
  });

  it("keeps the first session when entered again", () => {
    const { photo, elements, room, deps } = rig();
    elements.open.click();
    photo.enter();
    expect(room.orbitState).toHaveBeenCalledTimes(1);
    expect(deps.stage).toHaveBeenCalledTimes(1);
  });

  it("applies each choice and shows the colour only for a plain backdrop", () => {
    const { elements, avatar, room, choose } = rig();
    elements.open.click();
    choose("pose", "cheer");
    choose("expression", "happy");
    choose("backdrop", "plain");
    expect(avatar.holdForPhoto).toHaveBeenLastCalledWith({ pose: "cheer", expression: "happy" });
    expect(room.setPhotoBackdrop).toHaveBeenLastCalledWith("plain", "#112233");
    expect(elements.colorField.hidden).toBe(false);
  });

  it("ignores choices while photo mode is off", () => {
    const { avatar, choose } = rig();
    choose("pose", "cheer");
    expect(avatar.holdForPhoto).not.toHaveBeenCalled();
    expect(page.body.dataset.backdrop).toBeUndefined();
  });
});

describe("leaving photo mode", () => {
  it("puts back the pose, the scene, the camera and the focus", () => {
    const { photo, elements, avatar, room, deps, orbit } = rig();
    const opener = elements.open;
    opener.focus();
    opener.click();
    elements.backdrop.value = "clear";
    expect(photo.leave()).toBe(true);
    expect(avatar.releasePhoto).toHaveBeenCalledTimes(1);
    expect(room.setPhotoBackdrop).toHaveBeenLastCalledWith("scene", "#112233");
    expect(deps.restoreOrbit).toHaveBeenCalledWith(orbit);
    expect(elements.panel.hidden).toBe(true);
    expect(page.body.dataset).toEqual({});
    expect(page.page.activeElement).toBe(opener);
    expect(photo.active).toBe(false);
  });

  it("leaves from the Done button and does nothing when already out", () => {
    const { photo, elements, avatar } = rig();
    expect(photo.leave()).toBe(false);
    expect(avatar.releasePhoto).not.toHaveBeenCalled();
    elements.open.click();
    elements.close.click();
    expect(photo.active).toBe(false);
    expect(avatar.releasePhoto).toHaveBeenCalledTimes(1);
  });

  it("brings the interface back even when restoring throws", () => {
    const { photo, elements, avatar } = rig();
    elements.open.click();
    avatar.releasePhoto.mockImplementation(() => {
      throw new Error("lost");
    });
    expect(() => photo.leave()).toThrow("lost");
    expect(elements.panel.hidden).toBe(true);
    expect(page.body.dataset).toEqual({});
  });

  it("does not try to focus something that is not an element", () => {
    const { photo, elements } = rig();
    const focus = vi.fn();
    page.page.activeElement = { focus };
    elements.open.click();
    photo.leave();
    expect(focus).not.toHaveBeenCalled();
  });

  it("closes itself on a page error, and stops listening once closed", () => {
    const { photo, elements, deps } = rig();
    elements.open.click();
    page.view.dispatchEvent(new Event("error"));
    expect(photo.active).toBe(false);
    expect(deps.notice).toHaveBeenLastCalledWith(expect.stringMatching(/went wrong/));
    page.view.dispatchEvent(new Event("error"));
    elements.open.click();
    photo.leave();
    page.view.dispatchEvent(new Event("error"));
    expect(deps.notice).toHaveBeenCalledTimes(1);
  });

  it("closes itself when the character cannot be held", () => {
    const { photo, elements, avatar, deps } = rig();
    avatar.holdForPhoto.mockImplementation(() => {
      throw new Error("no rig");
    });
    elements.open.click();
    expect(photo.active).toBe(false);
    expect(deps.notice).toHaveBeenCalledWith(expect.stringMatching(/went wrong/));
  });
});

describe("saving a photo", () => {
  it("says on the page that a photo was given up when photo mode closed first", async () => {
    const { photo, elements, room, deps, save } = rig();
    let giveUp = (_error: Error): void => undefined;
    room.snapshot.mockImplementation(() => new Promise((_resolve, reject) => void (giveUp = reject)));
    room.dropPictures.mockImplementation(() => giveUp(new Error("closed first")));
    elements.open.click();
    await save();
    photo.leave();
    await new Promise((resolve) => setImmediate(resolve));
    expect(page.downloads).toHaveLength(0);
    expect(deps.notice).toHaveBeenLastCalledWith("Could not save the photo: closed first");
  });

  it("says only that the download was handed to the browser", async () => {
    const { elements, save } = rig();
    elements.open.click();
    await save();
    expect(page.downloads).toHaveLength(1);
    expect(page.downloads[0]).toMatchObject({ href: "blob:photo", download: expect.stringMatching(/^artybox-photo-.*\.png$/) });
    expect(elements.status.textContent).not.toMatch(/saved/i);
    expect(elements.status.textContent).toMatch(/sent to the browser.*downloads folder/i);
    expect(page.revoked).not.toHaveBeenCalled();
    page.view.setTimeout.mock.calls[0][0]();
    expect(page.revoked).toHaveBeenCalledWith("blob:photo");
  });

  it("gives pictures taken within the same second different names", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 22, 9, 5, 3));
      const { elements, save } = rig();
      elements.open.click();
      await save();
      await save();
      await save();
      vi.setSystemTime(new Date(2026, 11, 22, 9, 5, 4));
      await save();
      expect(page.downloads.map((link) => link.download)).toEqual([
        "artybox-photo-20261222-090503.png",
        "artybox-photo-20261222-090503-2.png",
        "artybox-photo-20261222-090503-3.png",
        "artybox-photo-20261222-090504.png",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the picture's address long enough for the browser to take it", async () => {
    const { elements, save } = rig();
    elements.open.click();
    await save();
    expect(page.view.setTimeout).toHaveBeenCalledWith(expect.any(Function), expect.any(Number));
    expect(page.view.setTimeout.mock.calls[0][1]).toBeGreaterThanOrEqual(10_000);
  });

  it("takes the old message away while the next picture is still being made", async () => {
    const { elements, room, save } = rig();
    elements.open.click();
    await save();
    room.snapshot.mockReturnValue(new Promise(() => undefined));
    await save();
    expect(elements.status.textContent).toBe("");
  });

  it("reports why there is no picture and downloads nothing", async () => {
    const { elements, room, save } = rig();
    elements.open.click();
    room.snapshot.mockRejectedValue(new Error("the picture came out empty"));
    await save();
    expect(page.downloads).toHaveLength(0);
    expect(elements.status.textContent).toBe("Could not save the photo: the picture came out empty");
  });

  it("does nothing while photo mode is off", async () => {
    const { elements, room, save } = rig();
    await save();
    expect(room.snapshot).not.toHaveBeenCalled();
    expect(elements.status.textContent).toBe("");
  });
});
