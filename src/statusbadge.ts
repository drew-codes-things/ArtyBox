import type * as THREE from "three";
import type { Activity, ActivityTracker } from "./activity";
import type { Avatar } from "./avatar";
import { placeBadge } from "./badgeplace";
import { headOnScreen } from "./bodyshapes";

const STATUS_BADGE_KEY = "artybox.status-badge";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const BADGE_ICONS: Record<Activity, string> = {
  thinking: "M4 11.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M10.5 11.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M17 11.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0",
  reading: "M12 7C9.5 5 6.5 5 3 6v12c3.5-1 6.5-1 9 1c2.5-2 5.5-2 9-1V6c-3.5-1-6.5-1-9 1zM12 7v12",
  searching: "M4 10a6 6 0 1 0 12 0a6 6 0 1 0-12 0M14.5 14.5L20 20",
  writing: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  computer: "M3 5h18v11H3zM9 20h6M12 16v4",
  working: "M8.5 12a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.800 2.800M15.6 15.6l2.800 2.800M18.4 5.6l-2.800 2.800M8.4 15.6l-2.800 2.800",
};

const HEADER_PARTS = ".title > *, .tools > *, .status";
const HEADER_GAP = 4;

function partBox(part: Element): DOMRect {
  if (!part.classList.contains("status")) return part.getBoundingClientRect();
  const text = part.ownerDocument.createRange();
  text.selectNodeContents(part);
  return text.getBoundingClientRect();
}

function headerClearance(header: HTMLElement, left: number, right: number): number {
  const covering = [...header.querySelectorAll(HEADER_PARTS)].map(partBox).filter((box) => box.width > 0 && box.right > left && box.left < right);
  return Math.max(0, ...covering.map((box) => box.bottom)) + HEADER_GAP;
}

export class StatusBadge {
  private enabled: boolean;
  private drawn: Activity | null = null;
  private wanted: Activity | null = null;
  private look = 0;
  private readonly path: SVGPathElement;

  constructor(
    private readonly node: HTMLElement,
    private readonly header: HTMLElement,
    private readonly tracker: ActivityTracker,
    setting: HTMLInputElement,
    storage: Storage,
  ) {
    const svg = node.ownerDocument.createElementNS(SVG_NAMESPACE, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    this.path = node.ownerDocument.createElementNS(SVG_NAMESPACE, "path");
    svg.append(this.path);
    node.append(svg);
    this.enabled = storage.getItem(STATUS_BADGE_KEY) !== "0";
    setting.checked = this.enabled;
    setting.addEventListener("change", () => {
      this.enabled = setting.checked;
      storage.setItem(STATUS_BADGE_KEY, this.enabled ? "1" : "0");
      if (!this.enabled) this.hide();
    });
  }

  hide(): void {
    this.wanted = null;
    this.setHidden(true);
  }

  wantedLook(now: number): number {
    const activity = this.enabled ? this.tracker.current(now) : null;
    if (!activity) this.hide();
    else if (activity !== this.wanted) {
      this.wanted = activity;
      this.look += 1;
    }
    return this.look;
  }

  private setHidden(hidden: boolean): void {
    if (this.node.hidden !== hidden) this.node.hidden = hidden;
  }

  frame(now: number, avatar: Avatar, camera: THREE.Camera, canvas: HTMLCanvasElement): void {
    const activity = this.tracker.current(now);
    if (!this.enabled || !activity) {
      this.hide();
      return;
    }
    const box = canvas.getBoundingClientRect();
    const head = headOnScreen(avatar, camera, box);
    if (!head) {
      this.setHidden(true);
      return;
    }
    if (this.drawn !== activity) {
      this.drawn = activity;
      this.node.dataset.activity = activity;
      this.path.setAttribute("d", BADGE_ICONS[activity]);
    }
    this.setHidden(false);
    const size = this.node.offsetWidth;
    const bounds = { width: box.width, height: box.bottom, topAt: (left: number) => headerClearance(this.header, left, left + size) };
    const spot = placeBadge(head, size, bounds);
    this.node.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
  }
}
