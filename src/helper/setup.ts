import type { RoomConfig } from "../config";
import { followViewport } from "../visiblearea";
import type { HeldDrawing } from "../swapgate";
import type { HelperView } from "./board";
import { fetchJobs } from "./feed";
import { createFigure } from "./figure";
import { HELPER_GAP_PX, placeHelper } from "./layout";
import { JobWatcher } from "./watcher";

export const HELPER_KEY = "artybox.helper";
const FILM_PANEL = "together";
const LIST_LEAST_PX = 48;

export interface HelperSetup {
  config(): RoomConfig | null;
  settled(): Promise<void>;
  inRoom(): boolean;
  announced?(news: string): void;
  drawing?: HeldDrawing;
}

export interface JobHelper {
  connectionChanged(): void;
}

interface HelperScreen {
  show(view: HelperView | null): void;
  announce(news: string): void;
}

function required<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html is missing #${id}`);
  return found as T;
}

function paragraph(text: string, className = ""): HTMLParagraphElement {
  const line = document.createElement("p");
  line.className = className;
  line.textContent = text;
  return line;
}

function lowestEdgeAbove(stack: DOMRect, covers: readonly HTMLElement[]): number {
  const edges = covers
    .map((cover) => cover.getBoundingClientRect())
    .filter((box) => box.bottom > box.top && box.left < stack.right && box.right > stack.left)
    .map((box) => box.bottom);
  return Math.max(0, ...edges);
}

function stopListBelowFilm(panel: HTMLElement): void {
  const scrolledTo = panel.scrollTop;
  limitListBelowFilm(panel);
  panel.scrollTop = scrolledTo;
}

function limitListBelowFilm(panel: HTMLElement): void {
  panel.style.maxHeight = "";
  const film = document.getElementById(FILM_PANEL);
  if (panel.hidden || !film) return;
  const list = panel.getBoundingClientRect();
  const filmEdge = lowestEdgeAbove(list, [film]);
  if (filmEdge > list.top) panel.style.maxHeight = `${Math.max(LIST_LEAST_PX, Math.floor(list.bottom - filmEdge - HELPER_GAP_PX))}px`;
}

function createScreen(header: HTMLElement, stack: HTMLElement, badge: HTMLElement, panel: HTMLElement, drawing?: HeldDrawing): HelperScreen {
  const root = document.createElement("div");
  root.className = "helper";
  root.setAttribute("aria-hidden", "true");
  root.hidden = true;
  const bubbles = document.createElement("div");
  bubbles.className = "helper-bubbles";
  const figure = createFigure();
  root.append(bubbles, figure.root);
  const announcer = document.createElement("p");
  announcer.className = "sr-only";
  announcer.setAttribute("role", "status");
  stack.append(root, announcer);

  let wanted = "";
  let waiting = 0;
  const openList = (open: boolean): void => {
    panel.hidden = !open;
    badge.setAttribute("aria-expanded", String(open));
    stopListBelowFilm(panel);
  };
  const offerList = (offered: boolean): void => {
    badge.hidden = !offered;
    if (!offered) openList(false);
  };
  const covers = (): HTMLElement[] => [header, document.getElementById(FILM_PANEL)].filter((cover) => cover !== null);
  const place = (): void => {
    root.style.maxHeight = "";
    badge.style.position = "absolute";
    const stackBox = stack.getBoundingClientRect();
    const placement = placeHelper(lowestEdgeAbove(stackBox, covers()), stackBox.top, (size) => {
      root.dataset.size = size;
      return root.offsetHeight;
    });
    root.dataset.size = placement.size;
    root.style.maxHeight = `${placement.room}px`;
    badge.style.position = "";
    offerList(placement.size === "none" && waiting > 0);
    stopListBelowFilm(panel);
  };
  badge.addEventListener("click", () => openList(panel.hidden === true));
  document.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Escape") openList(false);
  });
  const observer = new ResizeObserver(place);
  let unfollow = (): void => {};
  const follow = (): void => {
    for (const watched of [...covers(), stack]) observer.observe(watched);
    window.addEventListener("resize", place);
    unfollow = followViewport(window.visualViewport, place);
  };
  const stopFollowing = (): void => {
    observer.disconnect();
    window.removeEventListener("resize", place);
    unfollow();
  };

  const hide = (): void => {
    drawing?.drop();
    waiting = 0;
    stopFollowing();
    root.hidden = true;
    offerList(false);
    announcer.textContent = "";
  };
  const draw = (view: HelperView): void => {
    waiting = view.waiting;
    bubbles.replaceChildren(...view.bubbles.map((text) => paragraph(text, "helper-bubble")));
    figure.setMood(view.mood);
    root.dataset.waiting = String(waiting);
    badge.textContent = String(waiting);
    badge.setAttribute("aria-label", `${waiting} waiting for you. Show the list`);
    panel.replaceChildren(...view.jobs.map((text) => paragraph(text)));
    const appearing = root.hidden;
    root.hidden = false;
    place();
    if (appearing) follow();
  };
  const show = (view: HelperView | null): void => {
    const next = view ? JSON.stringify(view) : "";
    if (next === wanted) return;
    wanted = next;
    if (!view) hide();
    else if (drawing) drawing.want(() => draw(view));
    else draw(view);
  };
  return {
    show,
    announce: (news) => {
      announcer.textContent = news;
    },
  };
}

export function setupJobHelper({ config, settled, inRoom, announced, drawing }: HelperSetup): JobHelper {
  const toggle = required<HTMLInputElement>("job-helper");
  const screen = createScreen(required("bar"), required("bottom"), required("jobs-waiting"), required("jobs-panel"), drawing);
  const watcher = new JobWatcher({
    config,
    settled,
    watching: () => inRoom() && !document.hidden,
    fetchJobs: (active, stop) => fetchJobs(active, undefined, stop),
    show: screen.show,
    announce: (news) => {
      screen.announce(news);
      announced?.(news);
    },
    now: () => performance.now(),
  });
  toggle.checked = localStorage.getItem(HELPER_KEY) !== "0";
  toggle.addEventListener("change", () => {
    localStorage.setItem(HELPER_KEY, toggle.checked ? "1" : "0");
    watcher.setEnabled(toggle.checked);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) watcher.pause();
    else watcher.wake();
  });
  required("exit").addEventListener("click", () => watcher.pause());
  required("reenter").addEventListener("click", () => watcher.wake());
  watcher.setEnabled(toggle.checked);
  return { connectionChanged: () => watcher.reconnect() };
}
