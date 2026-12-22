import { describe, expect, it } from "vitest";
import { touchRig } from "./helpers/touch-rig";

describe("a lost pointer capture", () => {
  it("keeps working after a press loses the pointer without ending", () => {
    const { avatar, fire, tap, head } = touchRig();
    fire("pointerdown", head, 1);
    fire("lostpointercapture", head, 1);
    tap(head, 2);
    expect(avatar.react).toHaveBeenCalledTimes(1);
  });

  it("still counts a tap whose capture is released after the pointer went up", () => {
    const { avatar, fire, tap, head } = touchRig();
    tap(head);
    fire("lostpointercapture", head);
    tap(head);
    expect(avatar.react).toHaveBeenCalledTimes(2);
  });
});
