import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../src/brain";
import { Transcript, type TranscriptPlace } from "../src/continue/transcript";
import { installSmallPage, type SmallElement, type SmallPage } from "./helpers/small-dom";

const MARKUP = '<img src=x onerror="window.injected = 1"><b>bold</b>';
const PANEL = { left: 100, top: 300, right: 900, bottom: 600 };

let page: SmallPage;
beforeEach(() => {
  page = installSmallPage();
});
afterEach(() => vi.unstubAllGlobals());

function open(messages: ChatMessage[] = [{ role: "user", content: MARKUP }, { role: "assistant", content: MARKUP }]) {
  const place = {
    messages: () => messages,
    toggleAfter: page.getElementById("connection"),
    panelBefore: page.getElementById("captions"),
    fallbackFocus: page.getElementById("message"),
  };
  const transcript = new Transcript(place as unknown as TranscriptPlace);
  transcript.show(`Continued from ${MARKUP}`);
  const panel = page.body.find((element) => element.id === "transcript");
  const list = panel.querySelector("ol") as SmallElement;
  const toggle = page.body.find(({ tag, textContent }) => tag === "button" && textContent === "Transcript");
  return { transcript, panel, list, toggle };
}

describe("the transcript", () => {
  it("shows markup as the text it is", () => {
    const { panel, list } = open();
    expect(list.descendants().filter(({ tag }) => tag === "span").map(({ textContent }) => textContent)).toEqual([MARKUP, MARKUP]);
    expect(panel.descendants().map(({ markup }) => markup).join("")).toBe("");
    expect(new Set(list.descendants().map(({ tag }) => tag))).toEqual(new Set(["li", "strong", "span"]));
  });

  it("holds nothing once cleared, and its button is gone", () => {
    const { transcript, panel, toggle } = open();
    transcript.clear();
    expect(panel.hidden).toBe(true);
    expect(toggle.hidden).toBe(true);
    expect(panel.textContent).not.toContain("bold");
    expect(page.body.dataset).not.toHaveProperty("transcript");
  });

  it("closes on Escape and keeps that Escape from the rest of the page", () => {
    const { panel } = open();
    const heard = vi.fn();
    page.window.addEventListener("keydown", heard);
    page.getElementById("message").fire("keydown", "a");
    expect(panel.hidden).toBe(false);
    page.getElementById("message").fire("keydown", "Escape");
    expect(panel.hidden).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    page.getElementById("message").fire("keydown", "Escape");
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("closes when the focus moves to something it covers", () => {
    const { panel } = open();
    panel.box = PANEL;
    const switchOf = page.getElementById("handsfree");
    switchOf.box = { left: 400, top: 580, right: 500, bottom: 620 };
    switchOf.focus();
    expect(panel.hidden).toBe(true);
  });
});
