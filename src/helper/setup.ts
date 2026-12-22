import type { RoomConfig } from "../config";
import { followViewport } from "../visiblearea";
import type { HelperView } from "./board";
import { fetchJobs } from "./feed";
import { createFigure } from "./figure";
import { placeHelper } from "./layout";
import { JobWatcher } from "./watcher";

export const HELPER_KEY = "artybox.helper";

export interface HelperSetup {
  config(): RoomConfig | null;
  settled(): Promise<void>;
  inRoom(): boolean;
}

function required<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html is missing #${id}`);
  return found as T;
}

function createView(header: HTMLElement, stack: HTMLElement): (view: HelperView | null) => void {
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

  let drawn = "";
  const place = (): void => {
    const placement = placeHelper(header.getBoundingClientRect().bottom, stack.getBoundingClientRect().top);
    root.dataset.size = placement.size;
    root.style.maxHeight = `${placement.room}px`;
  };
  const observer = new ResizeObserver(place);
  let unfollow = (): void => {};
  const follow = (): void => {
    observer.observe(header);
    observer.observe(stack);
    window.addEventListener("resize", place);
    unfollow = followViewport(window.visualViewport, place);
  };
  const stopFollowing = (): void => {
    observer.disconnect();
    window.removeEventListener("resize", place);
    unfollow();
  };

  return (view) => {
    const next = view ? JSON.stringify(view) : "";
    if (next === drawn) return;
    drawn = next;
    if (!view) {
      stopFollowing();
      root.hidden = true;
      announcer.textContent = "";
      return;
    }
    bubbles.replaceChildren(
      ...view.bubbles.map((text) => {
        const bubble = document.createElement("p");
        bubble.className = "helper-bubble";
        bubble.textContent = text;
        return bubble;
      }),
    );
    figure.setMood(view.mood);
    if (announcer.textContent !== view.announcement) announcer.textContent = view.announcement;
    if (!root.hidden) return;
    root.hidden = false;
    place();
    follow();
  };
}

export function setupJobHelper({ config, settled, inRoom }: HelperSetup): void {
  const toggle = required<HTMLInputElement>("job-helper");
  const watcher = new JobWatcher({
    config,
    settled,
    watching: () => inRoom() && !document.hidden,
    fetchJobs: (active) => fetchJobs(active),
    show: createView(required("bar"), required("bottom")),
    now: () => performance.now(),
  });
  toggle.checked = localStorage.getItem(HELPER_KEY) !== "0";
  toggle.addEventListener("change", () => {
    localStorage.setItem(HELPER_KEY, toggle.checked ? "1" : "0");
    watcher.setEnabled(toggle.checked);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) watcher.wake();
  });
  watcher.setEnabled(toggle.checked);
}
