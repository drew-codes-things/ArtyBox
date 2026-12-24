import { VRMExpression, VRMExpressionManager } from "@pixiv/three-vrm";
import { beforeAll, describe, expect, it } from "vitest";
import { parseScene } from "../src/mirror/message";
import { applyPose, samplePose } from "../src/mirror/pose";
import { DEFAULT_SETTINGS } from "../src/mirror/settings";
import { exampleFile, installPictureLoading, installProgressEvent, makeRig, placeholderVrm, torsoOf } from "./helpers/addon-rig";

beforeAll(installProgressEvent);
beforeAll(installPictureLoading);

async function loaded() {
  const { avatar } = makeRig();
  const file = new File([(await placeholderVrm()) as Uint8Array<ArrayBuffer>], "pal.vrm");
  await avatar.loadFromFile(file);
  const expressions = new VRMExpressionManager();
  expressions.registerExpression(new VRMExpression("aa"));
  Object.assign(avatar.vrm!, { expressionManager: expressions });
  return { avatar, file };
}

describe("mirroring a character", () => {
  it("copies the pose and face of one character onto another", async () => {
    const main = (await loaded()).avatar;
    const output = (await loaded()).avatar;
    for (let frame = 0; frame < 30; frame += 1) {
      main.setMouth({ aa: 0.8, ih: 0, ou: 0, ee: 0, oh: 0 });
      main.update(1 / 30);
    }
    const pose = samplePose(main.vrm!, false);
    const message = { v: 1, visible: true, model: "m-1", rules: null, items: [], caption: "", settings: DEFAULT_SETTINGS, ...pose };
    expect(parseScene(JSON.parse(JSON.stringify(message)))).not.toBeNull();
    applyPose(output.vrm!, pose);
    expect(samplePose(output.vrm!, false)).toEqual(pose);
    expect(pose.expressions.aa).toBeCloseTo(0.8, 3);
    expect(Object.keys(pose.bones)).toContain("head");
  });

  it("leaves out where the character looks when its owner stands in the room", async () => {
    const main = (await loaded()).avatar;
    const headOf = async (look: number) => {
      main.lookYaw = look;
      for (let frame = 0; frame < 120; frame += 1) main.update(1 / 30);
      return { sent: samplePose(main.vrm!, false, true).bones.head, whole: samplePose(main.vrm!, false).bones.head };
    };
    const left = await headOf(-0.5);
    const right = await headOf(0.5);
    expect(Math.abs(left.whole[1] - right.whole[1])).toBeGreaterThan(0.3);
    for (const { sent } of [left, right]) expect(Math.abs(sent[1])).toBeLessThan(0.01);
    expect(main.vrm!.humanoid.getNormalizedBoneNode("head")!.rotation.y).toBeGreaterThan(0.3);
  });

  it("remembers the file, the outfit rules and the attached items it is showing", async () => {
    const { avatar, file } = await loaded();
    expect(avatar.modelSource).toBe(file);
    const rules = { showMeshes: [], hideMeshes: ["Torso"], showMaterials: [], hideMaterials: [], matchNodeNames: false };
    avatar.applyVisibilityRules(rules);
    expect(avatar.visibilityRules).toBe(rules);
    expect(torsoOf(avatar).visible).toBe(false);

    const blob = await exampleFile("Items/top-hat.glb").blob();
    const attach = { bone: "head", position: [0, 0.2, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: 1 };
    avatar.attachItem("hat", await avatar.loadItemScene(blob), attach);
    expect(avatar.attachedLooks()).toEqual([{ blob, attach }]);
    avatar.detachItem("hat");
    expect(avatar.attachedLooks()).toEqual([]);
    avatar.dispose();
    expect(avatar.modelSource).toBeNull();
  });
});
