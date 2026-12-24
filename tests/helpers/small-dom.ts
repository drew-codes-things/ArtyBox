import { vi } from "vitest";

type Listener = (event: SmallEvent) => void;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export class SmallEvent {
  isStopped = false;
  isCancelled = false;
  target: unknown = null;
  relatedTarget = null;

  constructor(readonly type: string, readonly key = "") {}

  stopPropagation(): void {
    this.isStopped = true;
  }

  preventDefault(): void {
    this.isCancelled = true;
  }
}

export class SmallTarget {
  protected parentTarget: SmallTarget | null = null;
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((known) => known !== listener));
  }

  hear(event: SmallEvent): void {
    for (const listener of this.listeners.get(event.type) ?? []) listener(event);
    if (!event.isStopped) this.parentTarget?.hear(event);
  }

  fire(type: string, key = ""): void {
    const event = new SmallEvent(type, key);
    event.target = this;
    this.hear(event);
  }
}

export class SmallElement extends SmallTarget {
  id = "";
  className = "";
  hidden = false;
  disabled = false;
  checked = false;
  inert = false;
  open = false;
  value = "";
  placeholder = "";
  files: File[] | null = null;
  scrollTop = 0;
  selectionStart = 0;
  selectionEnd = 0;
  scrollHeight = 0;
  box: Box = { left: 0, top: 0, right: 0, bottom: 0 };
  markup = "";
  childNodes: (SmallElement | string)[] = [];
  readonly dataset: Record<string, string> = {};
  readonly styles = new Map<string, string>();
  readonly style = { setProperty: (name: string, value: string) => void this.styles.set(name, value) };
  readonly selectedOptions: SmallElement[] = [];
  readonly attributes = new Map<string, string>();

  constructor(readonly page: SmallPage, readonly tag: string) {
    super();
  }

  get ownerDocument(): SmallPage {
    return this.page;
  }

  get tagName(): string {
    return this.tag.toUpperCase();
  }

  get children(): SmallElement[] {
    return this.childNodes.filter((child) => typeof child !== "string");
  }

  get parent(): SmallElement | null {
    return this.parentTarget instanceof SmallElement ? this.parentTarget : null;
  }

  get textContent(): string {
    return this.childNodes.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }

  set textContent(text: string) {
    this.replaceChildren(...(text ? [text] : []));
  }

  set innerHTML(markup: string) {
    this.markup += markup;
  }

  insertAdjacentHTML(_where: string, markup: string): void {
    this.markup += markup;
  }

  append(...children: (SmallElement | string)[]): void {
    this.insert(this.childNodes.length, children);
  }

  replaceChildren(...children: (SmallElement | string)[]): void {
    for (const child of this.childNodes) if (typeof child !== "string") child.parentTarget = null;
    this.childNodes = [];
    this.append(...children);
  }

  after(sibling: SmallElement): void {
    this.parent?.insert(this.parent.childNodes.indexOf(this) + 1, [sibling]);
  }

  before(sibling: SmallElement): void {
    this.parent?.insert(this.parent.childNodes.indexOf(this), [sibling]);
  }

  remove(): void {
    const { parent } = this;
    if (parent) parent.childNodes = parent.childNodes.filter((child) => child !== this);
    this.parentTarget = null;
  }

  attachTo(target: SmallTarget): void {
    this.parentTarget = target;
  }

  private insert(at: number, children: (SmallElement | string)[]): void {
    for (const child of children) if (typeof child !== "string") child.parentTarget = this;
    this.childNodes.splice(at, 0, ...children);
  }

  descendants(): SmallElement[] {
    return this.childNodes.flatMap((child) => (typeof child === "string" ? [] : [child, ...child.descendants()]));
  }

  find(matches: (element: SmallElement) => boolean): SmallElement {
    const found = this.descendants().find(matches);
    if (!found) throw new Error("no such element");
    return found;
  }

  querySelector(tag: string): SmallElement | null {
    return this.descendants().find((element) => element.tag === tag) ?? null;
  }

  contains(other: SmallElement | null): boolean {
    return other === this || (other !== null && this.descendants().includes(other));
  }

  closest(tag: string): SmallElement | null {
    return this.tag === tag ? this : (this.parent?.closest(tag) ?? null);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  getBoundingClientRect(): Box {
    return this.box;
  }

  focus(): void {
    this.page.activeElement = this;
    this.fire("focusin");
  }

  click(): void {
    this.fire("click");
  }

  add(): void {}

  setPointerCapture(): void {}

  querySelectorAll(tags = ""): SmallElement[] {
    const wanted = tags.split(",").map((tag) => tag.trim());
    return this.descendants().filter((element) => wanted.includes(element.tag));
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  showModal(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
    const closed = new SmallEvent("close");
    closed.isStopped = true;
    this.hear(closed);
  }
}

export class SmallPage extends SmallTarget {
  readonly body = new SmallElement(this, "body");
  readonly window = new SmallTarget();
  activeElement: SmallElement = this.body;
  private readonly known = new Map<string, SmallElement>();

  constructor() {
    super();
    this.body.attachTo(this);
    this.parentTarget = this.window;
  }

  createElement(tag: string): SmallElement {
    return new SmallElement(this, tag);
  }

  createElementNS(_namespace: string, tag: string): SmallElement {
    return this.createElement(tag);
  }

  createTextNode(text: string): string {
    return text;
  }

  getElementById(id: string): SmallElement {
    const found = this.known.get(id);
    if (found) return found;
    const made = Object.assign(this.createElement("div"), { id });
    this.known.set(id, made);
    this.body.append(made);
    return made;
  }
}

export const resized: (() => void)[] = [];

export function installSmallPage(): SmallPage {
  const page = new SmallPage();
  resized.length = 0;
  vi.stubGlobal("document", page);
  vi.stubGlobal("ResizeObserver", class {
    constructor(changed: () => void) {
      resized.push(changed);
    }
    observe(): void {}
    disconnect(): void {}
  });
  return page;
}

export function memoryStore(start: Record<string, string> = {}) {
  const values = new Map(Object.entries(start));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
