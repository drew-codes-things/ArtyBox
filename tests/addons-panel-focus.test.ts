import { describe, expect, it } from "vitest";
import { renderLibrary, type PanelActions, type PanelView } from "../src/addons/panel";
import { emptyLibrary } from "../src/addons/library";
import { DEFAULT_ATTACH } from "../src/addons/manifest";
import { fakeFile } from "./helpers/addon-files";

interface Node {
  tag: string;
  textContent: string;
  disabled: boolean;
  children: Node[];
  attributes: Map<string, string>;
  ownerDocument: { activeElement: Node | null; createElement(tag: string): Node };
  append(...nodes: Node[]): void;
  replaceChildren(...nodes: Node[]): void;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  addEventListener(): void;
  querySelectorAll(): Node[];
  focus(): void;
}

function fakeContainer(): Node {
  const documentRef: Node["ownerDocument"] = { activeElement: null, createElement: (tag) => make(tag) };
  const make = (tag: string): Node => {
    const node: Node = {
      tag,
      textContent: "",
      disabled: false,
      children: [],
      attributes: new Map(),
      ownerDocument: documentRef,
      append: (...nodes) => void node.children.push(...nodes),
      replaceChildren: (...nodes) => void (node.children = nodes),
      setAttribute: (name, value) => void node.attributes.set(name, value),
      getAttribute: (name) => node.attributes.get(name) ?? null,
      addEventListener: () => undefined,
      querySelectorAll: () => node.children.flatMap((child) => [...(child.tag === "button" && child.attributes.has("data-play") ? [child] : []), ...child.querySelectorAll()]),
      focus: () => void (documentRef.activeElement = node),
    };
    return node;
  };
  return make("div");
}

function view(loading: string[]): PanelView {
  const animations = ["bow", "clap"].map((id) => ({ id, name: id, file: fakeFile(`${id}.vrma`, "x") }));
  return {
    library: { ...emptyLibrary(), animations },
    servedSkipped: [],
    avatarId: null,
    outfitId: null,
    itemIds: new Set(),
    characterLoaded: true,
    loadingAnimationIds: new Set(loading),
    defaultOutfitId: null,
  };
}

const actions: PanelActions = { useAvatar: () => {}, playAnimation: () => {}, stopAnimation: () => {}, chooseOutfit: () => {}, toggleItem: () => {} };

describe("the Play buttons", () => {
  it("show a loading state and keep the keyboard focus when redrawn", () => {
    const container = fakeContainer();
    const draw = (loading: string[]) => renderLibrary(container as unknown as HTMLElement, view(loading), actions);
    draw([]);
    container.querySelectorAll()[1].focus();
    draw(["clap"]);
    const [bow, clap] = container.querySelectorAll();
    expect(bow.textContent).toBe("Play bow");
    expect(clap.textContent).toBe("Loading clap");
    expect(clap.getAttribute("aria-busy")).toBe("true");
    expect(container.ownerDocument.activeElement).toBe(clap);
  });
});

describe("add-ons from the server", () => {
  const texts = (node: Node): string[] => [node.textContent, ...node.children.flatMap((child) => (typeof child === "string" ? [child] : texts(child)))];

  it("show their licence, and their skipped files under a heading of their own", () => {
    const container = fakeContainer();
    const own = view([]);
    const crown = { id: "crown", name: "Crown", credit: "Licence: CC0", file: fakeFile("crown.glb", "x"), thumbnail: null, attach: DEFAULT_ATTACH };
    const spin = { id: "spin", name: "Spin", credit: "Licence: not given", file: fakeFile("spin.vrma", "x") };
    const library = { ...own.library, items: [crown], animations: [spin], skipped: [{ kind: "file" as const, label: "a.txt", reason: "No." }] };
    renderLibrary(container as unknown as HTMLElement, { ...own, library, servedSkipped: [{ kind: "file", label: "big.glb", reason: "Too big." }] }, actions);
    const shown = texts(container).filter(Boolean);
    expect(shown).toEqual(["Animations", "Play Spin", "Licence: not given", "Stop animation", "Items", " Crown", "Licence: CC0", "Skipped", "a.txt: No.", "Skipped on the server", "big.glb: Too big."]);
  });
});
