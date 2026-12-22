import { vi } from "vitest";

export class PageElement extends EventTarget {
  hidden = false;
  value = "";
  textContent = "";
  checked = false;
  dataset: Record<string, string | undefined> = {};

  focus(): void {
    (document as unknown as { activeElement: unknown }).activeElement = this;
  }

  click(): void {
    this.dispatchEvent(new Event("click"));
  }
}

export interface FakeLink {
  href: string;
  download: string;
  click: () => void;
}

export function stubPage() {
  const body = new PageElement();
  const downloads: FakeLink[] = [];
  const page = {
    activeElement: body as unknown,
    body,
    createElement: () => {
      const link: FakeLink = { href: "", download: "", click: () => void downloads.push(link) };
      return link;
    },
  };
  const view = Object.assign(new EventTarget(), { setTimeout: vi.fn() });
  const created = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
  const revoked = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.stubGlobal("HTMLElement", PageElement);
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", view);
  return { page, body, view, downloads, created, revoked };
}
