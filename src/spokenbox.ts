export interface TextBox {
  value: string;
}

function joined(first: string, second: string): string {
  return [first, second].filter(Boolean).join(" ");
}

export class SpokenBox {
  private typed = "";
  private written: string | null = null;

  constructor(private readonly box: TextBox) {}

  show(heard: string): void {
    if (this.wasEdited()) return;
    if (this.written === null) this.typed = this.box.value.trim();
    this.write(joined(this.typed, heard));
  }

  settle(): void {
    this.written = null;
  }

  keep(heard: string): void {
    if (this.wasEdited()) this.box.value = joined(this.box.value.trim(), heard);
    else this.show(heard);
    this.written = null;
  }

  clear(): void {
    if (this.written !== null && !this.wasEdited()) this.box.value = this.typed;
    this.written = null;
  }

  send(heard: string, submit: (text: string) => void): void {
    this.clear();
    const draft = this.box.value;
    submit(heard);
    this.box.value = draft;
  }

  private wasEdited(): boolean {
    return this.written !== null && this.box.value !== this.written;
  }

  private write(text: string): void {
    this.written = text;
    this.box.value = text;
  }
}
