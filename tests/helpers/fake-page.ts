import { vi } from "vitest";

type Listener = (event: Record<string, unknown>) => void;

export class FakeTarget {
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((known) => known !== listener));
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ preventDefault: () => undefined, ...event });
  }
}

export class FakeElement extends FakeTarget {
  textContent = "";
  value = "";
  placeholder = "";
  title = "";
  id = "";
  className = "";
  innerHTML = "";
  hidden = false;
  disabled = false;
  checked = false;
  inert = false;
  files: File[] | null = null;
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly style = { setProperty: () => undefined };
  readonly selectedOptions: FakeElement[] = [];
  readonly ownerDocument = { activeElement: null, createElementNS: (): FakeElement => new FakeElement() };
  private readonly parts = new Map<string, FakeElement>();

  constructor(private readonly createPart: (selector: string) => FakeElement = () => new FakeElement()) {
    super();
  }

  querySelector(selector: string): FakeElement {
    const found = this.parts.get(selector) ?? this.createPart(selector);
    this.parts.set(selector, found);
    return found;
  }

  part(name: string): FakeElement {
    return this.querySelector(`[data-part="${name}"]`);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  click(): void {
    this.dispatch("click");
  }

  contains(): boolean {
    return false;
  }

  querySelectorAll(): FakeElement[] {
    return [];
  }

  focus(): void {}
  append(): void {}
  add(): void {}
  replaceChildren(): void {}
  setPointerCapture(): void {}

  getBoundingClientRect(): { bottom: number } {
    return { bottom: 0 };
  }
}

export class FakePlayer extends FakeElement {
  src = "";
  volume = 0.7;
  muted = false;
  currentTime = 0;
  paused = true;
  ended = false;
  loads = 0;

  play(): Promise<void> {
    if (!this.paused) return Promise.resolve();
    this.paused = false;
    this.dispatch("play");
    this.dispatch("playing");
    return Promise.resolve();
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatch("pause");
  }

  load(): void {
    this.loads += 1;
    this.paused = true;
  }

  override removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }
}

export class FakeAudioContext {
  static readonly opened: FakeAudioContext[] = [];
  state = "running";
  closed = false;
  readonly destination = {};

  constructor() {
    FakeAudioContext.opened.push(this);
  }

  createAnalyser() {
    return { fftSize: 0, connect: () => undefined, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.1) };
  }

  createGain() {
    return { gain: { value: 1 }, connect: () => undefined };
  }

  createMediaStreamSource() {
    return { connect: () => undefined };
  }

  resume(): Promise<void> {
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}

function fakeStorage(initial: Record<string, string> = {}) {
  const entries = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
  };
}

export function panelElement(): FakeElement {
  return new FakeElement((selector) => (selector === '[data-part="player"]' ? new FakePlayer() : new FakeElement()));
}

export function installPage(stored: Record<string, string> = {}) {
  const elements = new Map<string, FakeElement>();
  const panels: FakeElement[] = [];
  const header = new FakeElement();
  const element = (id: string): FakeElement => {
    const found = elements.get(id) ?? new FakeElement();
    elements.set(id, found);
    return found;
  };
  const document = Object.assign(new FakeTarget(), {
    hidden: false,
    body: new FakeElement(),
    getElementById: element,
    querySelector: () => header,
    createElement: () => {
      const made = panelElement();
      panels.push(made);
      return made;
    },
    createTextNode: (text: string) => text,
  });
  const window = Object.assign(new FakeTarget(), {
    location: { search: "", origin: "http://page" },
    innerHeight: 800,
    visualViewport: null,
    matchMedia: () => Object.assign(new FakeTarget(), { matches: false }),
    prompt: () => null,
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args),
    clearInterval: (id: number) => clearInterval(id),
    clearTimeout: (id: number) => clearTimeout(id),
  });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("localStorage", fakeStorage(stored));
  vi.stubGlobal("sessionStorage", fakeStorage());
  vi.stubGlobal("navigator", { language: "en-GB" });
  vi.stubGlobal("Option", FakeElement);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} });
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  FakeAudioContext.opened.length = 0;
  return { document, window, element, panels };
}
