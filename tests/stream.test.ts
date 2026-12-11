import { describe, expect, it } from "vitest";
import { StreamParser } from "../src/stream";

const chunk = (delta: object, finish: string | null = null, extra: object = {}) =>
  `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }], ...extra })}\n\n`;

describe("StreamParser", () => {
  it("turns content deltas into text events", () => {
    const parser = new StreamParser();
    expect(parser.push(chunk({ role: "assistant", content: "Hi " }))).toEqual([{ type: "text", text: "Hi " }]);
  });

  it("joins an event split across network pieces", () => {
    const parser = new StreamParser();
    const whole = chunk({ content: "split" });
    expect(parser.push(whole.slice(0, 20))).toEqual([]);
    expect(parser.push(whole.slice(20))).toEqual([{ type: "text", text: "split" }]);
  });

  it("reports comment keepalives as working", () => {
    expect(new StreamParser().push(": working\n\n")).toEqual([{ type: "working" }]);
  });

  it("reports tool calls by name", () => {
    const events = new StreamParser().push(chunk({ tool_calls: [{ index: 0, function: { name: "web_search", arguments: "{}" } }] }));
    expect(events).toEqual([{ type: "tool", name: "web_search" }]);
  });

  it("reports done with the step count from the arty report", () => {
    expect(new StreamParser().push(chunk({}, "stop", { arty: { steps: 2 } }))).toEqual([{ type: "done", steps: 2 }]);
  });

  it("defaults steps to zero when the report is absent", () => {
    expect(new StreamParser().push(chunk({}, "stop"))).toEqual([{ type: "done", steps: 0 }]);
  });

  it("ignores the DONE marker", () => {
    expect(new StreamParser().push("data: [DONE]\n\n")).toEqual([]);
  });

  it("handles CRLF line endings", () => {
    const text = chunk({ content: "x" }).replace(/\n/g, "\r\n");
    expect(new StreamParser().push(text)).toEqual([{ type: "text", text: "x" }]);
  });

  it("emits an error event for malformed JSON instead of throwing", () => {
    const events = new StreamParser().push("data: {not json\n\n");
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("error");
  });

  it("surfaces an error object from the brain", () => {
    const events = new StreamParser().push(`data: ${JSON.stringify({ error: { message: "too long" } })}\n\n`);
    expect(events).toEqual([{ type: "error", message: "too long" }]);
  });

  it("finish flushes a final block without a blank line", () => {
    const parser = new StreamParser();
    expect(parser.push(`data: ${JSON.stringify({ choices: [{ delta: { content: "end" } }] })}`)).toEqual([]);
    expect(parser.finish()).toEqual([{ type: "text", text: "end" }]);
  });

  it("skips empty content and non-data lines", () => {
    expect(new StreamParser().push(`event: ping\n${chunk({ content: "" })}`)).toEqual([]);
  });

  it("treats a string error as an error event", () => {
    expect(new StreamParser().push(`data: ${JSON.stringify({ error: "overloaded" })}\n\n`)).toEqual([{ type: "error", message: "overloaded" }]);
  });

  it("describes an error object that has only a code", () => {
    const events = new StreamParser().push(`data: ${JSON.stringify({ error: { code: 500 } })}\n\n`);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "error" });
    expect((events[0] as { message: string }).message).toMatch(/500/);
  });

  it("emits an error for any other error shape", () => {
    expect(new StreamParser().push(`data: ${JSON.stringify({ error: true })}\n\n`)[0]).toMatchObject({ type: "error" });
  });

  it("stops reading at the DONE marker", () => {
    const parser = new StreamParser();
    expect(parser.push(`data: [DONE]\n\n${chunk({ content: "AFTER" })}`)).toEqual([]);
    expect(parser.push(chunk({ content: "LATER" }))).toEqual([]);
    expect(parser.finish()).toEqual([]);
  });

  it("joins several data lines of one event before parsing", () => {
    const json = JSON.stringify({ choices: [{ delta: { content: "joined" } }] });
    const half = Math.floor(json.length / 2);
    const text = `data: ${json.slice(0, half)}\ndata: ${json.slice(half)}\n\n`;
    expect(new StreamParser().push(text)).toEqual([{ type: "text", text: "joined" }]);
  });

  it("handles bare CR line endings", () => {
    const text = chunk({ content: "cr" }).replace(/\n/g, "\r");
    const parser = new StreamParser();
    expect([...parser.push(text), ...parser.finish()]).toEqual([{ type: "text", text: "cr" }]);
  });

  it("detects a CRLF boundary split between the CR and the LF", () => {
    const parser = new StreamParser();
    const text = chunk({ content: "split" }).replace(/\n/g, "\r\n");
    const cut = text.length - 1;
    expect(parser.push(text.slice(0, cut))).toEqual([]);
    expect(parser.push(text.slice(cut))).toEqual([{ type: "text", text: "split" }]);
  });
});
