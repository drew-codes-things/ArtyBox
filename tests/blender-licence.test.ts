import { afterAll, describe, expect, it } from "vitest";
import { modelFileProblem } from "../src/addons/modelguard";
import { WorkFolder, asOldVrm, figureWith, python, runPython, runTool, vrm1 } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import type { Json } from "./helpers/made-models";

giveRoomOnABusyMachine();
const folder = new WorkFolder();
afterAll(() => folder.remove());

const LONGEST_LINE = 110;
const longText = (word: string): string => Array.from({ length: 300 }, (_, index) => `${word}${index}`).join(" ");
const longLink = (name: string): string => `https://example.invalid/${name}/${"terms-".repeat(80)}end`;
const makers = Array.from({ length: 60 }, (_, index) => `Maker number ${index}`);
const asset = { copyright: longText("holder"), extras: { license: longText("extra"), author: "Someone else" } };

const CURRENT = {
  name: longText("name"),
  version: "2",
  authors: makers,
  copyrightInformation: longText("copyright"),
  contactInformation: "mail the maker",
  references: [longLink("reference"), "a book"],
  thirdPartyLicenses: longText("third"),
  licenseUrl: longLink("licence"),
  otherLicenseUrl: longLink("other"),
  avatarPermission: "onlyAuthor",
  commercialUsage: "personalNonProfit",
  creditNotation: "required",
  allowRedistribution: false,
  modification: "allowModification",
  conditions: { place: ["nowhere", { but: longText("nested") }] },
};

const OLDER = {
  title: longText("title"),
  version: "1",
  author: longText("author"),
  contactInformation: longText("contact"),
  reference: longLink("reference"),
  allowedUserName: "OnlyAuthor",
  violentUssageName: "Disallow",
  sexualUssageName: "Disallow",
  commercialUssageName: "Disallow",
  otherPermissionUrl: longLink("permission"),
  licenseName: "CC_BY",
  otherLicenseUrl: longLink("other"),
};

const current = figureWith((json: Json) => {
  Object.assign(json.asset, asset);
  vrm1(json).meta = CURRENT;
});
const older = figureWith((json: Json) => {
  Object.assign(json.asset, asset);
  asOldVrm(json, OLDER);
});

function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(textsIn) : [];
}

const unwrapped = (text: string): string => text.replace(/\n +/g, " ");

describe.skipIf(!python).each<[string, Uint8Array, Json]>([
  ["VRM 1.0", current, CURRENT],
  ["VRM 0.x", older, OLDER],
])("licence, makers, copyright and conditions of %s", (_, bytes, meta) => {
  const source = folder.put(`terms-${meta.version}.vrm`, bytes);
  const everything = [...textsIn(meta), ...textsIn(asset)];

  it("are shown in full, in lines that are not too long", () => {
    const { text, errors } = runTool("check.py", source);
    expect(errors).toBe("");
    for (const part of everything) expect(unwrapped(text)).toContain(part);
    for (const name of Object.keys(meta)) expect(text).toContain(`\n    ${name}:`);
    const tooLong = text.split("\n").filter((line) => line.length > LONGEST_LINE && line.trim().includes(" ") && !line.includes("https://"));
    expect(tooLong).toEqual([]);
  });

  it("go into an item in full", () => {
    const run = runTool("outfit.py", source, folder.at("terms.glb"), "--part", "Jacket");
    expect(run).toMatchObject({ errors: "", status: 0 });
    const { asset: written } = folder.model("terms.glb").json;
    for (const part of everything) expect(written.copyright).toContain(part);
    for (const name of Object.keys(meta).filter((key) => !["name", "authors", "title", "author"].includes(key))) expect(written.copyright).toContain(`${name}: `);
    folder.removeFile("terms.glb");
  });
});

describe.skipIf(!python)("a licence", () => {
  it("is quoted in full when it stops a copy, in lines that are not too long", () => {
    const licenseName = longText("condition");
    const run = runTool("lighter.py", folder.put("long.vrm", figureWith((json) => asOldVrm(json, { licenseName }))), folder.at("no.vrm"), "--keep-textures");
    expect(run).toMatchObject({ errors: "", status: 1 });
    expect(run.text.replaceAll("\n", " ")).toContain(licenseName);
    for (const line of run.text.split("\n")) expect(line.length).toBeLessThanOrEqual(LONGEST_LINE);
  });

  it("is taken from both VRM parts, and an item with it still opens in ArtyBox", () => {
    const both = figureWith((json) => {
      const part = vrm1(json);
      asOldVrm(json, { ...OLDER, name: "Old name" });
      part.meta = CURRENT;
      json.extensions.VRMC_vrm = part;
      json.extensionsUsed.push("VRMC_vrm");
    });
    expect(runTool("outfit.py", folder.put("both.vrm", both), folder.at("both.glb"), "--part", "Jacket").status).toBe(0);
    const { copyright } = folder.model("both.glb").json.asset;
    for (const part of [...textsIn(CURRENT), ...textsIn(OLDER), "Old name"]) expect(copyright).toContain(part);
    expect(modelFileProblem(folder.bytes("both.glb"))).toBeNull();
  });

  it("kept in the notes for photo programs is shown and goes into an item too", () => {
    const rights = longText("rights");
    const source = folder.put("notes.vrm", figureWith((json) => {
      json.asset.extensions = { KHR_xmp_json_ld: { packet: 0 } };
      json.extensions.KHR_xmp_json_ld = { packets: [{ "dc:rights": rights }] };
    }));
    expect(unwrapped(runTool("check.py", source).text)).toContain(rights);
    expect(runTool("outfit.py", source, folder.at("notes.glb"), "--part", "Jacket").status).toBe(0);
    expect(folder.model("notes.glb").json.asset.copyright).toContain(rights);
  });

  it("nested too deep to be shown is refused in plain words", () => {
    const source = folder.put("deep.vrm", figureWith((json) => (vrm1(json).meta.conditions = { place: "nowhere" })));
    const run = runPython("import json, check, toolrun\ndef refuse(*_, **__): raise RecursionError\njson.dumps = refuse\nprint(toolrun.outcome(check.parser(), check.check, [sys.argv[1]]))", source);
    expect(run).toMatchObject({ errors: "", text: "(['Its licence is nested too deep to be shown in full.', 'Nothing was written.'], 1)\n" });
  });
});
