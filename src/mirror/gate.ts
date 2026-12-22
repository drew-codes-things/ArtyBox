import { MAX_CAPTION_CHARS } from "./message";

export function captionTail(text: string): string {
  if (text.length <= MAX_CAPTION_CHARS) return text;
  return text.slice(-MAX_CAPTION_CHARS).replace(/^[\udc00-\udfff]/, "");
}

export class StreamGate {
  private switchedOn = false;
  private hiddenByUser = false;
  private replyMayShow = false;
  private spokenCaption = "";

  get on(): boolean {
    return this.switchedOn;
  }

  get paused(): boolean {
    return this.hiddenByUser;
  }

  get live(): boolean {
    return this.switchedOn && !this.hiddenByUser;
  }

  get caption(): string {
    return this.live ? this.spokenCaption : "";
  }

  switchOn(): void {
    this.clearCaption();
    this.switchedOn = true;
    this.hiddenByUser = false;
  }

  switchOff(): void {
    this.clearCaption();
    this.switchedOn = false;
    this.hiddenByUser = false;
  }

  setPaused(paused: boolean): void {
    this.clearCaption();
    this.hiddenByUser = paused;
  }

  replyStarted(): void {
    this.spokenCaption = "";
    this.replyMayShow = this.live;
  }

  spoke(text: string): void {
    if (this.replyMayShow && this.live) this.spokenCaption = captionTail(text);
  }

  clearCaption(): void {
    this.spokenCaption = "";
    this.replyMayShow = false;
  }
}
