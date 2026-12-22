import { cuesFromEvent, type Cue } from "./cues/protocol";

export type StreamEvent =
  | { type: "working" }
  | { type: "text"; text: string }
  | { type: "tool"; name: string }
  | { type: "cue"; cue: Cue }
  | { type: "done"; steps: number }
  | { type: "error"; message: string };

interface ChunkDelta {
  content?: unknown;
  tool_calls?: unknown;
}

interface ChunkChoice {
  delta?: ChunkDelta;
  finish_reason?: unknown;
}

interface Chunk {
  choices?: ChunkChoice[];
  arty?: { steps?: unknown; cues?: unknown };
  error?: unknown;
}

const DONE_MARKER = "[DONE]";
const DATA_PREFIX = "data:";
const COMMENT_PREFIX = ":";
const GENERIC_ERROR = "Arty reported an error";

function toolNames(calls: unknown): string[] {
  if (!Array.isArray(calls)) return [];
  const names: string[] = [];
  for (const call of calls) {
    const name = (call as { function?: { name?: unknown } })?.function?.name;
    if (typeof name === "string" && name) names.push(name);
  }
  return names;
}

function describeError(error: unknown): string {
  if (typeof error === "string" && error) return error;
  if (error !== null && typeof error === "object") {
    const { message, code } = error as { message?: unknown; code?: unknown };
    if (typeof message === "string" && message) return message;
    if (typeof code === "string" || typeof code === "number") return `${GENERIC_ERROR} (code ${code})`;
  }
  return GENERIC_ERROR;
}

function eventsFromChunk(chunk: Chunk): StreamEvent[] {
  const events: StreamEvent[] = [];
  if (chunk.error !== undefined && chunk.error !== null && chunk.error !== false) events.push({ type: "error", message: describeError(chunk.error) });
  for (const cue of cuesFromEvent(chunk.arty?.cues)) events.push({ type: "cue", cue });
  for (const choice of chunk.choices ?? []) {
    const content = choice.delta?.content;
    if (typeof content === "string" && content) events.push({ type: "text", text: content });
    for (const name of toolNames(choice.delta?.tool_calls)) events.push({ type: "tool", name });
    if (choice.finish_reason) {
      const steps = chunk.arty?.steps;
      events.push({ type: "done", steps: typeof steps === "number" ? steps : 0 });
    }
  }
  return events;
}

function parsePayload(payload: string): StreamEvent[] {
  try {
    return eventsFromChunk(JSON.parse(payload) as Chunk);
  } catch {
    return [{ type: "error", message: "Arty sent a stream chunk this client could not read" }];
  }
}

interface BlockResult {
  events: StreamEvent[];
  ended: boolean;
}

function eventsFromBlock(block: string): BlockResult {
  const events: StreamEvent[] = [];
  const dataLines: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith(COMMENT_PREFIX)) events.push({ type: "working" });
    else if (line.startsWith(DATA_PREFIX)) dataLines.push(line.slice(DATA_PREFIX.length).trim());
  }
  const payload = dataLines.join("\n").trim();
  if (payload === DONE_MARKER) return { events, ended: true };
  if (payload) events.push(...parsePayload(payload));
  return { events, ended: false };
}

export class StreamParser {
  private buffer = "";
  private heldCarriageReturn = false;
  private ended = false;

  get isEnded(): boolean {
    return this.ended;
  }

  push(piece: string): StreamEvent[] {
    if (this.ended) return [];
    const text = (this.heldCarriageReturn ? "\r" : "") + piece;
    this.heldCarriageReturn = text.endsWith("\r");
    this.buffer += (this.heldCarriageReturn ? text.slice(0, -1) : text).replace(/\r\n?/g, "\n");
    const events: StreamEvent[] = [];
    let boundary = this.buffer.indexOf("\n\n");
    while (boundary !== -1 && !this.ended) {
      const result = eventsFromBlock(this.buffer.slice(0, boundary));
      events.push(...result.events);
      this.ended = result.ended;
      this.buffer = this.buffer.slice(boundary + 2);
      boundary = this.buffer.indexOf("\n\n");
    }
    return events;
  }

  finish(): StreamEvent[] {
    if (this.ended) return [];
    const rest = this.buffer + (this.heldCarriageReturn ? "\n" : "");
    this.buffer = "";
    this.heldCarriageReturn = false;
    this.ended = true;
    return rest.trim() ? eventsFromBlock(rest).events : [];
  }
}
