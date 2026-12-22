import type { Avatar } from "./avatar";
import type { OrbitState } from "./orbit";
import { parseBackdrop, parsePhotoExpression, parsePhotoPose, photoFileName, type PhotoBackdrop } from "./photo";

const REVOKE_AFTER_MS = 10000;
const DOWNLOAD_REQUESTED = "Photo sent to the browser to download. Look in your downloads folder. If it is not there, check that this page may download files.";
const NEEDS_CHARACTER = "Photo mode needs the 3D view with a character on screen.";

export interface PhotoStage {
  avatar: Avatar;
  room: {
    orbitState(): OrbitState;
    setPhotoBackdrop(backdrop: PhotoBackdrop, plainColor: string): void;
    snapshot(): Promise<Blob>;
  };
}

export interface PhotoElements {
  open: HTMLButtonElement;
  panel: HTMLElement;
  pose: HTMLSelectElement;
  expression: HTMLSelectElement;
  backdrop: HTMLSelectElement;
  color: HTMLInputElement;
  colorField: HTMLElement;
  save: HTMLButtonElement;
  close: HTMLButtonElement;
  status: HTMLElement;
}

export interface PhotoDeps {
  stage(): PhotoStage | null;
  restoreOrbit(orbit: OrbitState): void;
  notice(message: string): void;
}

interface Session {
  stage: PhotoStage;
  orbit: OrbitState;
  focus: Element | null;
}

function download(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = photoFileName(new Date());
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

export class PhotoMode {
  private session: Session | null = null;

  private readonly fail = (): void => {
    this.leave();
    this.deps.notice("Photo mode closed because something went wrong.");
  };

  constructor(
    private readonly elements: PhotoElements,
    private readonly deps: PhotoDeps,
  ) {
    elements.open.addEventListener("click", () => this.enter());
    elements.close.addEventListener("click", () => this.leave());
    elements.save.addEventListener("click", () => void this.save());
    for (const choice of [elements.pose, elements.expression, elements.backdrop, elements.color]) {
      choice.addEventListener("input", () => this.apply());
    }
  }

  get active(): boolean {
    return this.session !== null;
  }

  enter(): void {
    if (this.session) return;
    const stage = this.deps.stage();
    if (!stage?.avatar.hasModel) {
      this.deps.notice(NEEDS_CHARACTER);
      return;
    }
    this.session = { stage, orbit: stage.room.orbitState(), focus: document.activeElement };
    this.elements.pose.value = "current";
    this.elements.expression.value = "current";
    this.elements.backdrop.value = "scene";
    this.elements.status.textContent = "";
    this.elements.panel.hidden = false;
    document.body.dataset.photo = "on";
    window.addEventListener("error", this.fail);
    this.apply();
    this.elements.pose.focus();
  }

  leave(): boolean {
    const session = this.session;
    if (!session) return false;
    this.session = null;
    window.removeEventListener("error", this.fail);
    try {
      session.stage.avatar.releasePhoto();
      session.stage.room.setPhotoBackdrop("scene", this.elements.color.value);
      this.deps.restoreOrbit(session.orbit);
    } finally {
      delete document.body.dataset.photo;
      delete document.body.dataset.backdrop;
      this.elements.panel.hidden = true;
      if (session.focus instanceof HTMLElement) session.focus.focus();
    }
    return true;
  }

  private apply(): void {
    if (!this.session) return;
    const backdrop = parseBackdrop(this.elements.backdrop.value);
    this.elements.colorField.hidden = backdrop !== "plain";
    document.body.dataset.backdrop = backdrop;
    try {
      this.session.stage.avatar.holdForPhoto({ pose: parsePhotoPose(this.elements.pose.value), expression: parsePhotoExpression(this.elements.expression.value) });
      this.session.stage.room.setPhotoBackdrop(backdrop, this.elements.color.value);
    } catch (error) {
      console.error(`Photo mode failed: ${(error as Error).message}`);
      this.fail();
    }
  }

  private async save(): Promise<void> {
    if (!this.session) return;
    this.elements.status.textContent = "";
    try {
      download(await this.session.stage.room.snapshot());
      this.elements.status.textContent = DOWNLOAD_REQUESTED;
    } catch (error) {
      this.elements.status.textContent = `Could not save the photo: ${(error as Error).message}`;
    }
  }
}
