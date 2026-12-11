const SENTENCE_END = /[.!?…]+["')\]]*(\s+|$)/g;

export class SentenceAnnouncer {
  private announced = 0;

  push(spoken: string): string[] {
    if (spoken.length < this.announced) this.announced = 0;
    const pending = spoken.slice(this.announced);
    const sentences: string[] = [];
    let consumed = 0;
    for (const match of pending.matchAll(SENTENCE_END)) {
      const end = (match.index ?? 0) + match[0].length;
      if (end === pending.length && !/\s$/.test(match[0])) continue;
      sentences.push(pending.slice(consumed, end).trim());
      consumed = end;
    }
    this.announced += consumed;
    return sentences.filter(Boolean);
  }

  flush(spoken: string): string[] {
    const sentences = this.push(spoken);
    const rest = spoken.slice(this.announced).trim();
    this.announced = spoken.length;
    return rest ? [...sentences, rest] : sentences;
  }

  reset(): void {
    this.announced = 0;
  }
}
