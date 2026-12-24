import { vi } from "vitest";

type Listener = (event: Record<string, unknown>) => void;

export class FakeTarget {
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((kept) => kept !== listener));
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ type, preventDefault: () => undefined, ...event });
  }
}

export class FakeElement extends FakeTarget {
  children: (FakeElement | string)[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, unknown> = { setProperty: () => undefined };
  readonly classList = { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false };
  readonly options: FakeElement[] = [];
  className = "";
  readonly ownerDocument = { activeElement: null, createElementNS: (): FakeElement => new FakeElement() };
  hidden = false;
  disabled = false;
  checked = false;
  readOnly = false;
  inert = false;
  value = "";
  type = "";
  title = "";
  placeholder = "";
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  private text = "";

  constructor(readonly tagName = "div") {
    super();
  }

  get textContent(): string {
    return this.text + this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }

  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }

  get selectedOptions(): FakeElement[] {
    return this.options.filter((option) => option.value === this.value);
  }

  contains(): boolean {
    return false;
  }

  querySelectorAll(): FakeElement[] {
    return [];
  }

  append(...nodes: (FakeElement | string)[]): void {
    this.children.push(...nodes);
  }

  appendChild(node: FakeElement): FakeElement {
    this.append(node);
    return node;
  }

  replaceChildren(...nodes: (FakeElement | string)[]): void {
    this.text = "";
    this.children = [...nodes];
  }

  add(option: FakeElement): void {
    this.options.push(option);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  click(): void {
    this.dispatch("click");
  }

  focus(): void {}

  select(): void {}

  setPointerCapture(): void {}

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => (typeof child === "string" ? [] : [child, ...child.descendants()]));
  }
}

export function installFakeDom() {
  const byId = new Map<string, FakeElement>();
  const element = (id: string): FakeElement => {
    const found = byId.get(id) ?? new FakeElement();
    byId.set(id, found);
    return found;
  };
  const document = Object.assign(new FakeTarget(), {
    hidden: false,
    body: new FakeElement("body"),
    getElementById: element,
    createElement: (tag: string) => new FakeElement(tag),
    createTextNode: (text: string) => text,
  });
  const window = Object.assign(new FakeTarget(), {
    location: { origin: "http://127.0.0.1:5173", search: "", href: "http://127.0.0.1:5173/" },
    innerWidth: 1280,
    innerHeight: 720,
    visualViewport: null,
    navigator: { userAgent: "test" },
    matchMedia: () => Object.assign(new FakeTarget(), { matches: false }),
    prompt: () => null,
    setTimeout: (callback: () => void, delay?: number) => setTimeout(callback, delay),
    clearTimeout: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
    setInterval: (callback: () => void, delay?: number) => setInterval(callback, delay),
    clearInterval: (handle: ReturnType<typeof setInterval>) => clearInterval(handle),
  });
  const storage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
  };
  class Option extends FakeElement {
    constructor(text = "", value = text) {
      super("option");
      this.textContent = text;
      this.value = value;
    }
  }
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("Option", Option);
  return { document, window, element };
}
