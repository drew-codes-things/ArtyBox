import type { Avatar } from "../avatar";
import type { BackgroundId } from "../backgrounds";
import type { OrbitState } from "../orbit";
import type { RoomConfig } from "../config";
import type { WearableOutfit } from "../cues/outfitask";
import type { AddonFile } from "./files";
import {
  askForFolderAgain,
  chooseWithDirectoryPicker,
  chooseWithInput,
  folderChoiceProblem,
  forgetFolder,
  indexedDbHandleStore,
  rememberFolder,
  rememberedHandle,
  supportsDirectoryPicker,
  unreadableNotice,
  walkDirectory,
  type DirectoryHandleLike,
  type HandleStore,
  type UnreadableFile,
  type PickerWindow,
} from "./folder";
import { emptyLibrary, libraryIsEmpty, type AddonAnimation, type AddonItem, type AddonLibrary } from "./library";
import { LatestOnly } from "../latest";
import { isStarterClip, withStarterClips } from "../starterpack";
import { loadAddonLibrary } from "./loader";
import { AddonFormatError } from "./manifest";
import { renderLibrary, summaryText } from "./panel";
import { ServedAddons, unclaimedBy, withServed } from "./served";
import { DownloadStoppedError } from "./server";
import { MAX_SETUP_BYTES, SetupError, parseSetup, serializeSetup, type SavedSetup } from "./setup";
import type { VisibilityRules } from "./outfit";
import { defaultOutfitFor, outfitsFor, planSetup, visibilityRules } from "./switcher";

export interface AddonElements {
  toggle: HTMLButtonElement;
  close: HTMLButtonElement;
  panel: HTMLElement;
  choose: HTMLButtonElement;
  reopen: HTMLButtonElement;
  forget: HTMLButtonElement;
  saveSetup: HTMLButtonElement;
  loadSetup: HTMLButtonElement;
  setupFile: HTMLInputElement;
  setupNote: HTMLElement;
  status: HTMLElement;
  served: HTMLElement;
  list: HTMLElement;
}

export interface AddonHooks {
  loadAvatar(file: File, rules: VisibilityRules | null): Promise<boolean>;
  avatar(): Avatar | null;
  background(): BackgroundId;
  setBackground(id: BackgroundId): void;
  orbit(): OrbitState;
  setOrbit(orbit: OrbitState): void;
  watchCharacter(changed: () => void): void;
  server(): Promise<RoomConfig | null>;
}

export interface AddonOptions {
  nativeApp: boolean;
}

const NATIVE_SETUP_NOTE = "Saving and loading a setup is not available in the Arty app. Use ArtyBox in a web browser for that.";
const EMPTY_FOLDER_STATUS = "Nothing usable was found in that folder.";
const SETUP_FILE_NAME = "artybox-setup.json";
const SETUP_MIME = "application/json";

interface ItemLoad {
  entry: AddonItem;
  generation: number;
  stop: AbortController;
  note: string;
  done: Promise<void>;
}

function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export class AddonBrowser {
  library: AddonLibrary = emptyLibrary();
  private avatarId: string | null = null;
  private outfitId: string | null = null;
  private generation = -1;
  private readonly reads = new LatestOnly();
  private readonly outfitChoices = new LatestOnly();
  private readonly plays = new LatestOnly();
  private readonly itemLoads = new Map<string, ItemLoad>();
  private readonly loadingClips = new Map<string, Promise<void>>();
  private playProblem = "";
  private readonly store: HandleStore | null;
  private readonly served: ServedAddons;

  constructor(
    private readonly elements: AddonElements,
    private readonly hooks: AddonHooks,
    private readonly windowRef: Window & PickerWindow,
    private readonly options: Partial<AddonOptions> = {},
  ) {
    this.store = windowRef.indexedDB ? indexedDbHandleStore(windowRef.indexedDB) : null;
    this.served = new ServedAddons(() => hooks.server(), () => this.renderIfOpen());
    const unavailable = folderChoiceProblem(windowRef, windowRef.navigator.userAgent);
    if (unavailable) {
      elements.choose.disabled = true;
      elements.choose.title = unavailable;
      this.say(unavailable);
    }
    if (options.nativeApp) {
      elements.saveSetup.hidden = true;
      elements.loadSetup.hidden = true;
      elements.setupNote.textContent = NATIVE_SETUP_NOTE;
      elements.setupNote.hidden = false;
    }
    elements.panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.panel.hidden) void this.toggle(true);
    });
    elements.toggle.addEventListener("click", () => void this.toggle());
    elements.close.addEventListener("click", () => void this.toggle(true));
    elements.choose.addEventListener("click", () => void this.choose());
    elements.reopen.addEventListener("click", () => void this.reopen());
    elements.forget.addEventListener("click", () => void this.forget());
    elements.saveSetup.addEventListener("click", () => this.saveSetup());
    elements.loadSetup.addEventListener("click", () => elements.setupFile.click());
    elements.setupFile.addEventListener("change", () => void this.loadSetupFile());
    hooks.watchCharacter(() => this.characterChanged());
  }

  private characterChanged(): void {
    if (!this.hooks.avatar()?.isReady) this.served.stopDownloads();
    this.renderIfOpen();
  }

  connectionChanged(): void {
    this.releaseServed();
    this.served.forget();
    if (!this.elements.panel.hidden) void this.served.ask();
  }

  private releaseServed(): void {
    const { items, animations } = unclaimedBy(this.library, this.served.offer);
    if (items.length + animations.length === 0) return;
    const avatar = this.hooks.avatar();
    for (const { id } of items) {
      this.stopItemLoad(id);
      avatar?.detachItem(id);
    }
    const clips = new Set(animations.map((animation) => animation.id));
    avatar?.clearUserClips((id) => !clips.has(id));
  }

  private offered(): AddonLibrary {
    return withServed(this.library, this.served.offer);
  }

  private listedAnimations(): AddonAnimation[] {
    return withStarterClips(this.offered().animations);
  }

  leaveRoom(): void {
    this.plays.begin();
    this.served.stopDownloads();
    this.hooks.avatar()?.settleInIdle();
  }

  private renderIfOpen(): void {
    if (!this.elements.panel.hidden) this.render();
  }

  close(): void {
    if (this.elements.panel.hidden) return;
    this.elements.panel.hidden = true;
    this.elements.toggle.setAttribute("aria-expanded", "false");
  }

  wearableOutfit(id: string): WearableOutfit | null {
    this.forgetStaleCharacter();
    const outfit = outfitsFor(this.library, this.avatarId).find((entry) => entry.id === id);
    if (!outfit || id === this.outfitId) return null;
    return { name: outfit.name, wear: () => void this.chooseOutfit(id) };
  }

  private async toggle(forceClose = false): Promise<void> {
    const open = this.elements.panel.hidden && !forceClose;
    this.elements.panel.hidden = !open;
    this.elements.toggle.setAttribute("aria-expanded", String(open));
    if (forceClose) this.elements.toggle.focus();
    if (!open) return;
    this.render();
    void this.served.ask();
    await this.refreshRememberedButtons();
  }

  private async refreshRememberedButtons(): Promise<void> {
    const handle = this.store ? await rememberedHandle(this.store).catch(() => null) : null;
    this.elements.reopen.hidden = handle === null;
    this.elements.forget.hidden = handle === null;
  }

  private say(message: string): void {
    this.elements.status.textContent = message;
  }

  private async choose(): Promise<void> {
    try {
      if (supportsDirectoryPicker(this.windowRef)) {
        const handle = await chooseWithDirectoryPicker(this.windowRef);
        if (handle) await this.readHandle(handle, true);
        return;
      }
      const files = await chooseWithInput(this.windowRef.document);
      if (files) await this.readFiles(files);
    } catch (error) {
      this.say(`Could not read the folder: ${(error as Error).message}`);
    }
  }

  private async reopen(): Promise<void> {
    try {
      const handle = this.store ? await rememberedHandle(this.store) : null;
      if (!handle) return;
      if (!(await askForFolderAgain(handle))) {
        this.say("Permission to read the folder was not given.");
        return;
      }
      await this.readHandle(handle, false);
    } catch (error) {
      this.say(`Could not read the folder: ${(error as Error).message}`);
    }
  }

  private async forget(): Promise<void> {
    try {
      if (this.store) await forgetFolder(this.store);
      await this.refreshRememberedButtons();
      this.say("The folder was forgotten. Nothing was deleted.");
    } catch (error) {
      this.say(`Could not forget the folder: ${(error as Error).message}`);
    }
  }

  private async readHandle(handle: DirectoryHandleLike, remember: boolean): Promise<void> {
    const walk = await walkDirectory(handle);
    await this.readFiles(walk.files, walk.unreadable);
    if (remember && this.store) {
      await rememberFolder(this.store, handle).catch(() => undefined);
      await this.refreshRememberedButtons();
    }
  }

  private async readFiles(files: AddonFile[], unreadable: UnreadableFile[] = []): Promise<void> {
    const ticket = this.reads.begin();
    const withUnreadable = (status: string): string => (unreadable.length === 0 ? status : `${status} ${unreadableNotice(unreadable)}`);
    let loaded: AddonLibrary;
    try {
      loaded = await loadAddonLibrary(files);
    } catch (error) {
      if (!(error instanceof AddonFormatError)) throw error;
      if (!this.reads.claim(ticket)) return;
      this.startLibrary(emptyLibrary());
      this.say(withUnreadable(error.message));
      return;
    }
    if (!this.reads.claim(ticket)) return;
    this.startLibrary(loaded);
    this.say(withUnreadable(libraryIsEmpty(loaded) ? EMPTY_FOLDER_STATUS : summaryText(loaded)));
  }

  private releaseOldLibrary(): void {
    this.stopItemLoads();
    this.outfitChoices.begin();
    this.served.stopDownloads();
    this.loadingClips.clear();
    const avatar = this.hooks.avatar();
    if (!avatar) return;
    if (this.avatarId !== null) avatar.applyVisibilityRules(null);
    for (const id of avatar.attachedItemIds()) avatar.detachItem(id);
    const starters = new Set(withStarterClips(this.library.animations).filter(isStarterClip).map((clip) => clip.id));
    avatar.clearUserClips((id) => starters.has(id));
  }

  private startLibrary(library: AddonLibrary): void {
    this.releaseOldLibrary();
    this.library = library;
    this.avatarId = null;
    this.outfitId = null;
    this.render();
  }

  private attachedItemIds(): Set<string> {
    return new Set(this.hooks.avatar()?.attachedItemIds() ?? []);
  }

  private forgetStaleCharacter(): void {
    if (this.hooks.avatar()?.modelGeneration === this.generation) return;
    if (this.avatarId !== null) this.stopItemLoads();
    this.avatarId = null;
    this.outfitId = null;
  }

  private showServedNote(): void {
    const note = this.served.note(this.library);
    if (this.elements.served.textContent !== note) this.elements.served.textContent = note;
  }

  private render(): void {
    this.forgetStaleCharacter();
    this.showServedNote();
    renderLibrary(
      this.elements.list,
      {
        library: { ...this.offered(), animations: this.listedAnimations() },
        servedSkipped: this.served.offer.skipped,
        avatarId: this.avatarId,
        outfitId: this.outfitId,
        itemIds: new Set([...this.attachedItemIds(), ...this.loadingItemIds()]),
        characterLoaded: this.hooks.avatar()?.isReady ?? false,
        loadingAnimationIds: this.loadingAnimationIds(),
        defaultOutfitId: defaultOutfitFor(this.library, this.avatarId)?.id ?? null,
      },
      {
        useAvatar: (id) => void this.useAvatar(id),
        playAnimation: (id) => void this.playAnimation(id),
        stopAnimation: () => this.stopAnimation(),
        chooseOutfit: (id) => void this.chooseOutfit(id),
        toggleItem: (id, on) => void this.toggleItem(id, on),
      },
    );
  }

  private async useAvatar(id: string): Promise<boolean> {
    const entry = this.library.avatars.find((avatar) => avatar.id === id);
    if (!entry) return false;
    const defaultOutfit = defaultOutfitFor(this.library, id);
    const rules = defaultOutfit ? visibilityRules(defaultOutfit, this.library.version) : null;
    const adopted = await this.hooks.loadAvatar(new File([await entry.file.blob()], fileNameOf(entry.file.path)), rules);
    if (adopted) {
      this.avatarId = id;
      this.outfitId = null;
      this.stopItemLoads();
      this.generation = this.hooks.avatar()?.modelGeneration ?? -1;
      if (defaultOutfit) await this.chooseOutfit(null);
    }
    this.render();
    return adopted;
  }

  private stopAnimation(): void {
    this.plays.begin();
    this.hooks.avatar()?.stopClips();
  }

  private async playAnimation(id: string): Promise<void> {
    const avatar = this.hooks.avatar();
    const entry = this.listedAnimations().find((animation) => animation.id === id);
    if (!avatar || !entry) return;
    const ticket = this.plays.begin();
    const isStillListed = (): boolean => isStarterClip(entry) || this.offered().animations.includes(entry);
    this.clearPlayProblem();
    try {
      if (!avatar.hasUserClip(id)) await this.loadClipOnce(avatar, entry, isStillListed);
      if (this.plays.isLatest(ticket) && isStillListed()) avatar.playUserClip(id, isStarterClip(entry) ? entry.playback : undefined);
    } catch (error) {
      if (!this.plays.isLatest(ticket) || error instanceof DownloadStoppedError) return;
      this.playProblem = `Could not play ${entry.name}: ${(error as Error).message}`;
      this.say(this.playProblem);
    }
  }

  private clearPlayProblem(): void {
    if (this.playProblem !== "" && this.elements.status.textContent === this.playProblem) this.say("");
    this.playProblem = "";
  }

  private clipKey(avatar: Avatar | null, id: string): string {
    return `${avatar?.modelGeneration}:${id}`;
  }

  private loadingAnimationIds(): Set<string> {
    const avatar = this.hooks.avatar();
    const ids = this.listedAnimations().map((animation) => animation.id);
    return new Set(ids.filter((id) => this.loadingClips.has(this.clipKey(avatar, id))));
  }

  private loadClipOnce(avatar: Avatar, entry: AddonAnimation, isStillListed: () => boolean): Promise<void> {
    const key = this.clipKey(avatar, entry.id);
    const pending = this.loadingClips.get(key);
    if (pending) return pending;
    const fetchAndLoad = async (): Promise<void> => avatar.loadUserClip(entry.id, await entry.file.blob(), isStillListed);
    const load: Promise<void> = fetchAndLoad().finally(() => {
      if (this.loadingClips.get(key) === load) this.loadingClips.delete(key);
      this.renderIfOpen();
    });
    this.loadingClips.set(key, load);
    this.renderIfOpen();
    return load;
  }

  private async toggleItem(id: string, on: boolean): Promise<void> {
    const avatar = this.hooks.avatar();
    const entry = this.offered().items.find((item) => item.id === id);
    if (!avatar || !entry) return;
    if (!on) {
      this.stopItemLoad(id);
      avatar.detachItem(id);
      this.render();
      return;
    }
    await this.loadItemOnce(avatar, entry);
  }

  private loadingItemIds(): string[] {
    const generation = this.hooks.avatar()?.modelGeneration;
    return [...this.itemLoads.values()].filter((load) => load.generation === generation).map((load) => load.entry.id);
  }

  private stopItemLoads(): void {
    for (const id of [...this.itemLoads.keys()]) this.stopItemLoad(id);
  }

  private stopItemLoad(id: string): void {
    const load = this.itemLoads.get(id);
    if (!load) return;
    this.itemLoads.delete(id);
    load.stop.abort();
    this.clearLoadingNote(load);
  }

  private clearLoadingNote({ note }: ItemLoad): void {
    if (note && this.elements.status.textContent === note) this.say("");
  }

  private loadItemOnce(avatar: Avatar, entry: AddonItem): Promise<void> {
    const pending = this.itemLoads.get(entry.id);
    if (pending?.generation === avatar.modelGeneration) return pending.done;
    this.stopItemLoad(entry.id);
    const note = this.served.offer.items.includes(entry) ? `Loading ${entry.name} from the server.` : "";
    const load: ItemLoad = { entry, generation: avatar.modelGeneration, stop: new AbortController(), note, done: Promise.resolve() };
    this.itemLoads.set(entry.id, load);
    if (note) this.say(note);
    load.done = this.wearItem(avatar, load);
    return load.done;
  }

  private async wearItem(avatar: Avatar, load: ItemLoad): Promise<void> {
    const { entry, stop } = load;
    try {
      const blob = await entry.file.blob(stop.signal);
      if (stop.signal.aborted) return;
      const scene = await avatar.loadItemScene(blob);
      if (stop.signal.aborted || avatar.modelGeneration !== load.generation) avatar.discardItemScene(scene);
      else if (!avatar.attachItem(entry.id, scene, entry.attach)) this.say(`${entry.name} could not be attached: this character has no ${entry.attach.bone} bone.`);
    } catch (error) {
      if (!stop.signal.aborted && !(error instanceof DownloadStoppedError)) this.say(`Could not attach ${entry.name}: ${(error as Error).message}`);
    }
    if (stop.signal.aborted) return;
    this.itemLoads.delete(entry.id);
    this.clearLoadingNote(load);
    this.render();
  }

  private async chooseOutfit(id: string | null): Promise<void> {
    const avatar = this.hooks.avatar();
    if (!avatar) return;
    const ticket = this.outfitChoices.begin();
    const outfit = id === null ? defaultOutfitFor(this.library, this.avatarId) : outfitsFor(this.library, this.avatarId).find((entry) => entry.id === id);
    avatar.applyVisibilityRules(outfit ? visibilityRules(outfit, this.library.version) : null);
    for (const attached of avatar.attachedItemIds()) avatar.detachItem(attached);
    this.outfitId = outfit?.id ?? null;
    this.stopItemLoads();
    for (const itemId of outfit?.itemIds ?? []) {
      if (!this.outfitChoices.isLatest(ticket)) return;
      await this.toggleItem(itemId, true);
    }
    this.render();
  }

  private currentSetup(): SavedSetup {
    return {
      avatar: this.avatarId,
      outfit: this.outfitId,
      items: [...this.attachedItemIds()],
      background: this.hooks.background(),
      camera: this.hooks.orbit(),
    };
  }

  private saveSetup(): void {
    if (this.options.nativeApp) {
      this.say(NATIVE_SETUP_NOTE);
      return;
    }
    const url = URL.createObjectURL(new Blob([serializeSetup(this.currentSetup())], { type: SETUP_MIME }));
    const link = this.windowRef.document.createElement("a");
    link.href = url;
    link.download = SETUP_FILE_NAME;
    link.click();
    URL.revokeObjectURL(url);
    this.say("Setup saved. It holds only add-on ids, the background and the camera, never keys or files.");
  }

  private async loadSetupFile(): Promise<void> {
    const chosen = this.elements.setupFile.files?.[0];
    this.elements.setupFile.value = "";
    if (!chosen) return;
    if (chosen.size > MAX_SETUP_BYTES) {
      this.say(`${chosen.name} is larger than ${MAX_SETUP_BYTES / 1024} KB, so it was not read.`);
      return;
    }
    try {
      const { setup, ignored } = parseSetup(await chosen.text());
      await this.applySetup(setup, ignored);
    } catch (error) {
      if (!(error instanceof SetupError)) throw error;
      this.say(error.message);
    }
  }

  private async applySetup(setup: SavedSetup, ignored: string[]): Promise<void> {
    this.forgetStaleCharacter();
    const plan = planSetup(this.offered(), setup, this.avatarId);
    const notes = [...ignored, ...plan.notes];
    if (plan.avatarId !== null && !(await this.useAvatar(plan.avatarId))) notes.push(`The character ${plan.avatarId} could not be loaded.`);
    if (this.avatarId !== null) {
      if (plan.avatarId !== null || plan.outfitId !== null) await this.chooseOutfit(plan.outfitId);
      for (const itemId of plan.itemIds) if (!this.attachedItemIds().has(itemId)) await this.toggleItem(itemId, true);
    }
    if (setup.background !== null) this.hooks.setBackground(setup.background);
    if (setup.camera !== null) this.hooks.setOrbit(setup.camera);
    this.say(notes.length === 0 ? "Setup loaded." : `Setup loaded. ${notes.join(" ")}`);
  }
}
