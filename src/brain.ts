import type { RoomConfig } from "./config";
import { CUE_PROTOCOL_VERSION } from "./cues/protocol";
import { StreamParser, type StreamEvent } from "./stream";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  passedOn?: true;
}

export type CarriedMessage = ChatMessage & { passedOn: true };

export const CARRIED_REPLY_LABEL = "Reply in that conversation: ";

export const CHAT_PATH = "/v1/chat/completions";

export class BrainError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "BrainError";
    this.status = status;
  }
}

export const HELD_BODY_HEADER = "X-ArtyBox-Body";

function understandsPassedOn(config: RoomConfig): boolean {
  return !config.plain || config.listsArty === true;
}

function sentMessage({ role, content, passedOn }: ChatMessage, marksPassedOn: boolean): object {
  if (!passedOn || !marksPassedOn) return { role, content };
  return { role: "user", content: role === "assistant" ? CARRIED_REPLY_LABEL + content : content, passed_on: true };
}

export function chatRequest(config: RoomConfig, messages: ChatMessage[], signal: AbortSignal): [string, RequestInit] {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream", ...config.accessHeaders };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const toolChoice = config.toolsOff && !config.plain ? "none" : undefined;
  const isPrivate = config.unremembered && !config.plain ? true : undefined;
  const artyToolNames = config.plain ? undefined : true;
  const replyTags = config.plain || !config.outfitIds ? undefined : { version: CUE_PROTOCOL_VERSION, outfits: config.outfitIds, moves: config.moves || undefined };
  const marksPassedOn = understandsPassedOn(config);
  const sent = messages.map((message) => sentMessage(message, marksPassedOn));
  const body = JSON.stringify({ model: config.model, messages: sent, stream: true, turn_id: config.turnId, tool_choice: toolChoice, private: isPrivate, reply_tags: replyTags, arty_tool_names: artyToolNames });
  const heldId = config.holdBody?.(body);
  if (heldId) headers[HELD_BODY_HEADER] = heldId;
  return [config.baseUrl + CHAT_PATH, { method: "POST", headers, body, signal, cache: "no-store", redirect: "error" }];
}

const UNREACHABLE = "The server cannot be reached. Check its address and that it is running. A server at another address must also allow this page (CORS, see the README).";

function describePlainFailure(status: number): string {
  if (status === 401 || status === 403) return "The server refused the key. Use the Connection button to enter it again.";
  if (status === 503) return "The server is busy with other chats. Try again in a moment.";
  if (status >= 502) return "The server is not answering.";
  return `The server answered HTTP ${status}.`;
}

export function describeFailure(status: number, plain = false): string {
  if (plain) return describePlainFailure(status);
  if (status === 401 || status === 403) return "Arty refused the key. Use the Connection button to enter it again.";
  if (status === 503) return "Arty is busy with other chats. Try again in a moment.";
  if (status >= 502) return "Arty's server is not answering.";
  return `Arty answered HTTP ${status}.`;
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    return;
  }
}

export async function* streamChat(
  config: RoomConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): AsyncGenerator<StreamEvent> {
  const [url, init] = chatRequest(config, messages, signal);
  const response = await fetchImpl(url, init).catch((error: unknown) => {
    throw error instanceof TypeError ? new BrainError(0, UNREACHABLE) : error;
  });
  if (!response.ok) {
    await discardBody(response);
    throw new BrainError(response.status, describeFailure(response.status, config.plain));
  }
  if (!response.body) throw new BrainError(0, config.plain ? "The server sent no stream body." : "Arty sent no stream body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new StreamParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield* parser.push(decoder.decode(value, { stream: true }));
      if (parser.isEnded) {
        await reader.cancel();
        return;
      }
    }
    yield* parser.push(decoder.decode());
    yield* parser.finish();
  } finally {
    reader.releaseLock();
  }
}
