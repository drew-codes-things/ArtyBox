import { stripHiddenFormatting } from "../addons/format";
import type { CarriedMessage, ChatMessage } from "../brain";
import { TagStripper } from "../cues/tags";
import { MAX_HISTORY_MESSAGES } from "../conversation";

export const CONTINUE_VERSION = 1;

export const CONTINUE_LIMITS = {
  offeredMessages: 500,
  messageCharacters: 20_000,
  offeredCharacters: 1_000_000,
  keptMessages: MAX_HISTORY_MESSAGES - 1,
  totalCharacters: 200_000,
  titleCharacters: 120,
} as const;

export type ParsedOffer = { kind: "offer"; title: string; messages: CarriedMessage[]; omitted: number } | { kind: "refused"; reason: string };

const NEWER_VERSION = "That page uses a newer version of Continue in ArtyBox than this ArtyBox understands. Update ArtyBox, then try again.";
const NOT_UNDERSTOOD = "ArtyBox did not understand what the page sent.";
const TOO_MANY = `The page sent too many messages (the limit is ${CONTINUE_LIMITS.offeredMessages}).`;
const TOO_LONG = "The page sent text that is too long.";
const NOTHING_USABLE = "There is no conversation in it that ArtyBox can use.";

const LINE_ENDS = /\r\n?/g;
const UNWANTED_CONTROLS = /[^\P{Cc}\n\t]/gu;
const LONE_SURROGATES = /\p{Cs}/gu;
const BLANKS_AND_CONTROLS = /[\s\p{Cc}]+/gu;
const RAW_TITLE_CHARACTERS = CONTINUE_LIMITS.titleCharacters * 8;

function refused(reason: string): ParsedOffer {
  return { kind: "refused", reason };
}

function withoutHidden(text: string): string {
  return stripHiddenFormatting(text.replace(LONE_SURROGATES, ""));
}

function withoutTags(text: string): string {
  const tags = new TagStripper();
  return tags.push(text).text + tags.finish().text;
}

function cleanContent(raw: string): string {
  const plain = withoutHidden(raw.replace(LINE_ENDS, "\n")).replace(UNWANTED_CONTROLS, "");
  return withoutTags(plain).trim();
}

function cleanTitle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const line = withoutHidden(raw.slice(0, RAW_TITLE_CHARACTERS)).replace(BLANKS_AND_CONTROLS, " ").trim();
  return withoutHidden([...line].slice(0, CONTINUE_LIMITS.titleCharacters).join(""));
}

function readMessage(item: unknown): ChatMessage | null {
  if (item === null || typeof item !== "object") return null;
  const { role, content } = item as { role?: unknown; content?: unknown };
  if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
  return { role, content };
}

function readMessages(list: unknown[]): ChatMessage[] | string {
  const read: ChatMessage[] = [];
  let characters = 0;
  for (const item of list) {
    const message = readMessage(item);
    if (!message) continue;
    characters += message.content.length;
    if (message.content.length > CONTINUE_LIMITS.messageCharacters || characters > CONTINUE_LIMITS.offeredCharacters) return TOO_LONG;
    read.push(message);
  }
  return read;
}

function newestThatFit(read: ChatMessage[]): { messages: CarriedMessage[]; omitted: number } {
  const newestFirst: CarriedMessage[] = [];
  let characters = 0;
  let next = read.length - 1;
  for (; next >= 0 && newestFirst.length < CONTINUE_LIMITS.keptMessages; next -= 1) {
    const content = cleanContent(read[next].content);
    if (!content) continue;
    if (characters + content.length > CONTINUE_LIMITS.totalCharacters) break;
    characters += content.length;
    newestFirst.push({ role: read[next].role, content, passedOn: true });
  }
  const messages = newestFirst.reverse();
  let omitted = next + 1;
  while (messages.length > 0 && messages[0].role !== "user") {
    messages.shift();
    omitted += 1;
  }
  return { messages, omitted };
}

export function parseOffer(data: Record<string, unknown>): ParsedOffer {
  const { version, messages, title } = data;
  if (typeof version === "number" && version > CONTINUE_VERSION) return refused(NEWER_VERSION);
  if (version !== CONTINUE_VERSION || !Array.isArray(messages)) return refused(NOT_UNDERSTOOD);
  if (messages.length > CONTINUE_LIMITS.offeredMessages) return refused(TOO_MANY);
  const read = readMessages(messages);
  if (typeof read === "string") return refused(read);
  const kept = newestThatFit(read);
  if (kept.messages.length === 0) return refused(NOTHING_USABLE);
  return { kind: "offer", title: cleanTitle(title), ...kept };
}
