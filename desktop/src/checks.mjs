import { isShellPage, serverOrigin } from "./rules.mjs";

export const MAX_ADDRESS = 2048;
export const MAX_KEY = 8192;
export const MAX_QUESTION = 500;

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

export function requireOwnPage(event, contents, host) {
  const frame = event.senderFrame;
  if (!frame || frame !== contents.mainFrame || !isShellPage(frame.url, host)) throw new Error("Only the ArtyBox page may ask for this");
}
