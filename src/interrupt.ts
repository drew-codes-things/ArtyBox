export interface Stoppable {
  stop(): void;
}

export interface SpokenSource {
  spokenText(): string;
  fullText(): string;
}

export interface InterruptTargets {
  audio: Stoppable;
  mouth: Stoppable;
  reply: Stoppable;
  speech: SpokenSource;
}

export type InterruptReason = "stop" | "exit" | "barge-in";

export interface InterruptRecord {
  reason: InterruptReason;
  spokenText: string;
  spokenChars: number;
  totalChars: number;
  at: number;
  failures: string[];
}

function attempt(label: string, action: () => void, failures: string[]): void {
  try {
    action();
  } catch (error) {
    failures.push(`${label}: ${(error as Error).message}`);
  }
}

export function interruptReply(
  targets: InterruptTargets,
  reason: InterruptReason,
  now: () => number = Date.now,
): InterruptRecord {
  const spokenText = targets.speech.spokenText();
  const totalChars = Array.from(targets.speech.fullText()).length;
  const failures: string[] = [];
  attempt("audio", () => targets.audio.stop(), failures);
  attempt("mouth", () => targets.mouth.stop(), failures);
  attempt("reply", () => targets.reply.stop(), failures);
  return { reason, spokenText, spokenChars: Array.from(spokenText).length, totalChars, at: now(), failures };
}
