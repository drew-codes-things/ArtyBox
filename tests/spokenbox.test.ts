import { describe, expect, it } from "vitest";
import { SpokenBox } from "../src/spokenbox";

function rig(typed = "") {
  const box = { value: typed };
  const sent: string[] = [];
  const spoken = new SpokenBox(box);
  const submit = (text: string) => {
    sent.push(text);
    box.value = "";
  };
  return { box, sent, spoken, submit };
}

describe("speech in the message box", () => {
  it("leaves a typed draft in place while and after speech is sent", () => {
    const { box, sent, spoken, submit } = rig("half a thought");
    spoken.show("what time");
    spoken.show("what time is it");
    expect(box.value).toBe("half a thought what time is it");
    spoken.send("what time is it", submit);
    expect(sent).toEqual(["what time is it"]);
    expect(box.value).toBe("half a thought");
  });

  it("takes dropped words out again and leaves kept words for the person", () => {
    const { box, spoken } = rig("draft");
    spoken.show("an echo");
    spoken.clear();
    expect(box.value).toBe("draft");
    spoken.keep("maybe mine");
    expect(box.value).toBe("draft maybe mine");
    spoken.show("next");
    spoken.clear();
    expect(box.value).toBe("draft maybe mine");
  });

  it("keeps a partial sentence on screen once hands-free is switched off", () => {
    const { box, spoken } = rig();
    spoken.show("half a sent");
    spoken.settle();
    spoken.show("next words");
    expect(box.value).toBe("half a sent next words");
  });

  it("does not overwrite what the person edits while speaking", () => {
    const { box, spoken } = rig();
    spoken.show("hello");
    box.value = "hello edited";
    spoken.show("hello there");
    expect(box.value).toBe("hello edited");
    spoken.keep("hello there");
    expect(box.value).toBe("hello edited hello there");
  });
});
