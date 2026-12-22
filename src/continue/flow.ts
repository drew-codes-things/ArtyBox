import type { CarriedMessage } from "../brain";
import type { KeyValueStore } from "../config";
import type { IncomingOffer } from "./handover";
import { parseOffer } from "./offer";
import { trustedOrigins, trustOrigin } from "./trusted";

export type Choice = "once" | "always" | "no";

export interface Question {
  origin: string;
  title: string;
  count: number;
  omitted: number;
  replaces: boolean;
  canTrust: boolean;
}

export interface FlowDeps {
  store: KeyValueStore;
  isPresent(): boolean;
  isOpen(): boolean;
  ask(question: Question): Promise<Choice>;
  take(messages: CarriedMessage[], origin: string, omitted: number): void;
  notify(message: string): void;
}

export function messageCount(count: number): string {
  return count === 1 ? "1 message" : `${count} messages`;
}

export function olderCount(count: number): string {
  return count === 1 ? "1 older message" : `${count} older messages`;
}

function summary(origin: string, count: number, omitted: number): string {
  const left = omitted > 0 ? ` ${olderCount(omitted)} ${omitted === 1 ? "was" : "were"} left out.` : "";
  return `Continued a conversation from ${origin}: ${messageCount(count)}.${left}`;
}

async function agreed(question: Omit<Question, "replaces">, deps: FlowDeps): Promise<boolean> {
  let replaces = deps.isOpen();
  if (!question.canTrust && !replaces) return true;
  for (;;) {
    const choice = await deps.ask({ ...question, replaces });
    if (choice === "no") return false;
    if (!replaces && deps.isOpen()) {
      replaces = true;
      continue;
    }
    if (choice === "always") trustOrigin(deps.store, question.origin);
    return true;
  }
}

export async function considerOffer({ origin, data, reply }: IncomingOffer, deps: FlowDeps): Promise<void> {
  if (!deps.isPresent()) {
    reply("refused");
    return;
  }
  const parsed = parseOffer(data);
  if (parsed.kind === "refused") {
    deps.notify(`Conversation from ${origin} not taken. ${parsed.reason}`);
    reply("refused");
    return;
  }
  const { title, messages, omitted } = parsed;
  const canTrust = !trustedOrigins(deps.store).includes(origin);
  if (!(await agreed({ origin, title, count: messages.length, omitted, canTrust }, deps))) {
    reply("refused");
    return;
  }
  deps.take(messages, origin, omitted);
  reply("taken");
  deps.notify(summary(origin, messages.length, omitted));
}
