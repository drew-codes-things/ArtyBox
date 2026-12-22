import type { ChatMessage } from "../brain";
import { button, node } from "./dialogs";

const SPEAKERS: Record<ChatMessage["role"], string> = { user: "You", assistant: "Reply" };

export interface TranscriptPlace {
  messages(): readonly ChatMessage[];
  toggleAfter: Element;
  panelBefore: Element;
  fallbackFocus: HTMLElement;
  bar: Element;
  closeMenu(): boolean;
}

function isOverlapping(first: Element, second: Element): boolean {
  const a = first.getBoundingClientRect();
  const b = second.getBoundingClientRect();
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export class Transcript {
  private readonly note = node("p", { className: "transcript-note" });
  private readonly list = node("ol", { className: "transcript-list", tabIndex: 0 });
  private readonly panel = node("section", { id: "transcript", className: "transcript", hidden: true });
  private readonly closer = button("Close", () => this.setOpen(false));
  private readonly toggle = button("Transcript", () => this.setOpen(this.panel.hidden === true));

  constructor(private readonly place: TranscriptPlace) {
    const title = node("h2", { id: "transcript-title", textContent: "Transcript" });
    this.panel.setAttribute("aria-labelledby", title.id);
    this.list.setAttribute("aria-label", "Messages");
    this.panel.append(node("div", { className: "transcript-head" }, [title, this.closer]), this.note, this.list);
    this.toggle.setAttribute("aria-controls", this.panel.id);
    this.toggle.setAttribute("aria-expanded", "false");
    this.toggle.hidden = true;
    place.toggleAfter.after(this.toggle);
    place.panelBefore.before(this.panel);
    document.addEventListener("focusin", ({ target }) => {
      if (this.isHiding(target as Element)) this.close();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || this.panel.hidden) return;
      event.stopPropagation();
      this.close();
    });
    this.followBar();
    new ResizeObserver(() => this.followBar()).observe(place.bar);
  }

  show(note: string): void {
    this.note.textContent = note;
    this.toggle.hidden = false;
    this.setOpen(true);
  }

  refresh(): void {
    if (this.panel.hidden) return;
    this.list.replaceChildren(...this.place.messages().map(({ role, content }) => node("li", {}, [node("strong", { textContent: SPEAKERS[role] }), node("span", { textContent: content })])));
    this.list.scrollTop = this.list.scrollHeight;
  }

  close(): void {
    this.setOpen(false);
  }

  clear(): void {
    this.setOpen(false);
    this.toggle.hidden = true;
    this.list.replaceChildren();
    this.note.textContent = "";
  }

  private followBar(): void {
    document.body.style.setProperty("--bar-bottom", `${Math.ceil(this.place.bar.getBoundingClientRect().bottom)}px`);
  }

  private isHiding(element: Element | null): boolean {
    if (this.panel.hidden || !element || element === document.body) return false;
    return !this.panel.contains(element) && !element.closest("dialog") && isOverlapping(this.panel, element);
  }

  private setOpen(open: boolean): void {
    const hadFocus = this.panel.contains(document.activeElement);
    this.panel.hidden = !open;
    this.toggle.setAttribute("aria-expanded", String(open));
    if (open) {
      document.body.dataset.transcript = "open";
      const hidMenu = this.place.closeMenu();
      this.followBar();
      this.refresh();
      if (hidMenu || this.isHiding(document.activeElement)) this.closer.focus();
      return;
    }
    delete document.body.dataset.transcript;
    if (!hadFocus) return;
    this.toggle.focus();
    if (document.activeElement !== this.toggle) this.place.fallbackFocus.focus();
  }
}
