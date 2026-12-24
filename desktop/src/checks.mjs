import { PET_SIZES } from "./petplace.mjs";
import { PET_SWITCHES } from "./petrules.mjs";
import { isShellPage, serverOrigin } from "./rules.mjs";

export const MAX_ADDRESS = 2048;
export const MAX_KEY = 8192;
export const MAX_QUESTION = 500;
export const MAX_CHAT_MESSAGES = 200;
export const MAX_CHAT_TEXT = 1_000_000;
export const MAX_DRAFT = 20_000;
export const MAX_MODEL = 256;
export const MAX_SOLID_BOXES = 8;
export const MAX_PROBLEM = 500;
export const MAX_STORED_ENTRIES = 100;
export const MAX_STORED_TEXT = 5_000_000;
const SPEAKERS = ["user", "assistant"];

function boundedText(value, limit, name) {
  if (typeof value !== "string") throw new TypeError(`${name} must be text`);
  if (value.length > limit) throw new RangeError(`${name} is longer than ${limit} characters`);
  return value;
}

export function checkedOrigin(address) {
  const origin = serverOrigin(boundedText(address, MAX_ADDRESS, "The address"));
  if (origin === null) throw new TypeError("The address must be a full http or https address");
  return origin;
}

export function checkedKey(key) {
  return boundedText(key, MAX_KEY, "The key");
}

export function checkedQuestion(message, initial) {
  if (boundedText(message, MAX_QUESTION, "The question") === "") throw new TypeError("The question must not be empty");
  return { message, initial: boundedText(initial, MAX_ADDRESS, "The suggested answer") };
}

export function checkedAnswer(answer) {
  return answer === null ? null : boundedText(answer, MAX_KEY, "The answer");
}

function checkedFlag(value, name) {
  if (typeof value !== "boolean") throw new TypeError(`${name} must be yes or no`);
  return value;
}

function checkedList(value, limit, name) {
  if (!Array.isArray(value)) throw new TypeError(`${name} must be a list`);
  if (value.length > limit) throw new RangeError(`${name} has more than ${limit} entries`);
  return value;
}

export function checkedProblem(problem) {
  return boundedText(problem, MAX_PROBLEM, "The reason");
}

function checkedMessage(message) {
  if (!SPEAKERS.includes(message?.role)) throw new TypeError("A chat message needs a known speaker");
  const checked = { role: message.role, content: boundedText(message.content, MAX_CHAT_TEXT, "A chat message") };
  return message.passedOn === true ? { ...checked, passedOn: true } : checked;
}

export function checkedChat(chat) {
  return {
    messages: checkedList(chat?.messages, MAX_CHAT_MESSAGES, "The chat").map(checkedMessage),
    listens: checkedFlag(chat.listens, "Listening"),
    isMuted: checkedFlag(chat.isMuted, "Muted"),
    model: boundedText(chat.model, MAX_MODEL, "The model"),
    key: chat.key === null ? null : checkedKey(chat.key),
    draft: boundedText(chat.draft, MAX_DRAFT, "The unsent text"),
    isDraftCut: checkedFlag(chat.isDraftCut, "Cut text"),
  };
}

function checkedBox(box) {
  const { x, y, width, height } = box ?? {};
  if (![x, y, width, height].every(Number.isFinite)) throw new TypeError("A solid part must be a box");
  return { x, y, width, height };
}

export function checkedPetReport(report) {
  return {
    isTalking: checkedFlag(report?.isTalking, "Talking"),
    isMotionReduced: checkedFlag(report.isMotionReduced, "Reduced motion"),
    isDraftSent: checkedFlag(report.isDraftSent, "Sent text"),
    solid: checkedList(report.solid, MAX_SOLID_BOXES, "The solid parts").map(checkedBox),
  };
}

export function checkedPetChange(name, value) {
  if (name === "size" && typeof value === "string" && Object.hasOwn(PET_SIZES, value)) return { size: value };
  if (!PET_SWITCHES.includes(name)) throw new TypeError("The pet has no such setting");
  return { [name]: checkedFlag(value, "A pet switch") };
}

export function checkedStored(stored) {
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) throw new TypeError("The stored settings must be named");
  const entries = checkedList(Object.entries(stored), MAX_STORED_ENTRIES, "The stored settings");
  return Object.fromEntries(entries.map(([name, value]) => [boundedText(name, MAX_ADDRESS, "A setting's name"), boundedText(value, MAX_STORED_TEXT, "A setting")]));
}

export function isOwnPage(event, contents, host) {
  const frame = event.senderFrame;
  return Boolean(frame) && frame === contents.mainFrame && isShellPage(frame.url, host);
}

export function requireOwnPage(event, contents, host) {
  if (!isOwnPage(event, contents, host)) throw new Error("Only the ArtyBox page may ask for this");
}
