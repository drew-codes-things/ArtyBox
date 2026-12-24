import type { Object3D } from "three";
import type { Avatar } from "../avatar";
import type { BackgroundId } from "../backgrounds";
import type { OrbitState } from "../orbit";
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
import { itemTarget, outfitTarget, type ChangeTarget, type OutfitChange } from "./change";
import { emptyLibrary, libraryIsEmpty, type AddonAnimation, type AddonItem, type AddonLibrary, type AddonOutfit } from "./library";
import { LatestOnly } from "../latest";
import { isStarterClip, starterClipById, withStarterClips } from "../starterpack";
import { loadAddonLibrary } from "./loader";
import { AddonFormatError } from "./manifest";
import { renderLibrary, summaryText } from "./panel";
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
  chosenChange?(target: ChangeTarget): OutfitChange | null;
  wardrobeChanged?(): void;
}

export interface AddonOptions {
  nativeApp: boolean;
}

const NATIVE_SETUP_NOTE = "Saving and loading a setup is not available in the Arty app. Use ArtyBox in a web browser for that.";
const EMPTY_FOLDER_STATUS = "Nothing usable was found in that folder.";
const SETUP_FILE_NAME = "artybox-setup.json";
const LONGEST_CLIP_WAIT_MS = 3000;
const NO_CHARACTER_TO_PREVIEW = "Load a character first.";
const CHANGES_AT_ONCE = "Not shown: a change happens at once with reduced motion, while the character speaks and while it is out of view.";
const NOTHING_TO_PREVIEW = "There is no movement or cover to show, so the change happens at once.";
const SETUP_MIME = "application/json";

interface LoadedItem {
  entry: AddonItem;
  scene: Object3D;
}

interface OutfitChoice {
  isAnimated: boolean;
  isFirst: boolean;
}

const PICKED: OutfitChoice = { isAnimated: true, isFirst: false };
const FROM_SETUP: OutfitChoice = { isAnimated: false, isFirst: false };
const WORN_ON_ARRIVAL: OutfitChoice = { isAnimated: false, isFirst: true };

function within(milliseconds: number, work: Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("it took too long")), milliseconds);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export class AddonBrowser {
  library: AddonLibrary = emptyLibrary();
  private avatarId: string | null = null;
  private outfitId: string | null = null;
  private nextOutfit: { id: string | null } | null = null;
  private generation = -1;
  private readonly reads = new LatestOnly();
  private readonly outfitChoices = new LatestOnly();
  private readonly plays = new LatestOnly();
  private readonly previews = new LatestOnly();
  private readonly servedChoices = new LatestOnly();
  private readonly itemRequests = new LatestOnly();
  private readonly wantedItems = new Map<string, number>();
  private readonly loadingClips = new Map<string, Promise<void>>();
  private libraryNumber = 0;
  private playProblem = "";
  private readonly store: HandleStore | null;

  constructor(
    private readonly elements: AddonElements,
    private readonly hooks: AddonHooks,
    private readonly windowRef: Window & PickerWindow,
    private readonly options: Partial<AddonOptions> = {},
  ) {
    this.store = windowRef.indexedDB ? indexedDbHandleStore(windowRef.indexedDB) : null;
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
    hooks.watchCharacter(() => this.renderIfOpen());
  }

  leaveRoom(): void {
    this.plays.begin();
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
    const staysWorn = id === this.outfitId && id === this.shownOutfitId();
    const isBeingPutOn = this.hooks.avatar()?.isChanging && id === this.nextOutfit?.id;
    if (!outfit || staysWorn || isBeingPutOn) return null;
    return { name: outfit.name, wear: () => void this.chooseOutfit(id) };
  }

  changeTargets(): ChangeTarget[] {
    this.forgetStaleCharacter();
    if (!this.hooks.avatar()?.hasModel) return [];
    return [...outfitsFor(this.library, this.avatarId).map(outfitTarget), ...this.library.items.map(itemTarget)];
  }

  changeAnimations(): AddonAnimation[] {
    return withStarterClips(this.library.animations);
  }

  async playServedChange(target: ChangeTarget, swap: () => void): Promise<void> {
    const avatar = this.hooks.avatar();
    if (!avatar) return;
    const ticket = this.servedChoices.begin();
    const generation = avatar.modelGeneration;
    const change = await this.readyChange(avatar, this.chosenChange(target));
    if (this.servedChoices.isLatest(ticket) && avatar.modelGeneration === generation) avatar.playChange(change, swap);
  }

  async previewChange(change: OutfitChange): Promise<string | null> {
    const avatar = this.hooks.avatar();
    if (!avatar?.hasModel) return NO_CHARACTER_TO_PREVIEW;
    const ticket = this.previews.begin();
    const ready = await this.readyChange(avatar, change);
    if (!this.previews.isLatest(ticket)) return null;
    if (!avatar.canAnimateChange()) return CHANGES_AT_ONCE;
    return avatar.playChange(ready, () => undefined) ? null : NOTHING_TO_PREVIEW;
  }

  private chosenChange(target: ChangeTarget): OutfitChange | null {
    return this.hooks.chosenChange ? this.hooks.chosenChange(target) : target.original;
  }

  private async readyChange(avatar: Avatar, change: OutfitChange | null): Promise<OutfitChange | null> {
    const id = change?.animationId ?? null;
    if (id === null || avatar.hasUserClip(id) || !avatar.canAnimateChange()) return change;
    const entry = this.library.animations.find((animation) => animation.id === id) ?? starterClipById(id);
    if (!entry) return change;
    const library = this.libraryNumber;
    try {
      await within(LONGEST_CLIP_WAIT_MS, this.loadClipOnce(avatar, entry, () => isStarterClip(entry) || library === this.libraryNumber));
    } catch (error) {
      this.say(`Changed without ${entry.name}: ${(error as Error).message}`);
    }
    return change;
  }

  private shownOutfitId(): string | null {
    return this.nextOutfit ? this.nextOutfit.id : this.outfitId;
  }

  private shownItemIds(): ReadonlySet<string> {
    const isOnTheWay = this.nextOutfit !== null || (this.hooks.avatar()?.isChanging ?? false);
    return isOnTheWay ? new Set(this.wantedItems.keys()) : this.attachedItemIds();
  }

  private async toggle(forceClose = false): Promise<void> {
    const open = this.elements.panel.hidden && !forceClose;
    this.elements.panel.hidden = !open;
    this.elements.toggle.setAttribute("aria-expanded", String(open));
    if (forceClose) this.elements.toggle.focus();
    if (!open) return;
    this.render();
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
    this.hooks.avatar()?.finishChange();
    this.wantedItems.clear();
    this.nextOutfit = null;
    this.outfitChoices.begin();
    this.libraryNumber += 1;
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
    this.hooks.wardrobeChanged?.();
  }

  private attachedItemIds(): Set<string> {
    return new Set(this.hooks.avatar()?.attachedItemIds() ?? []);
  }

  private forgetStaleCharacter(): void {
    if (this.hooks.avatar()?.modelGeneration === this.generation) return;
    if (this.avatarId !== null) this.wantedItems.clear();
    this.avatarId = null;
    this.outfitId = null;
    this.nextOutfit = null;
  }

  private render(): void {
    this.forgetStaleCharacter();
    renderLibrary(
      this.elements.list,
      {
        library: { ...this.library, animations: withStarterClips(this.library.animations) },
        avatarId: this.avatarId,
        outfitId: this.shownOutfitId(),
        itemIds: this.shownItemIds(),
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
      this.nextOutfit = null;
      this.wantedItems.clear();
      this.generation = this.hooks.avatar()?.modelGeneration ?? -1;
      if (defaultOutfit) await this.chooseOutfit(null, WORN_ON_ARRIVAL);
    }
    this.render();
    if (adopted) this.hooks.wardrobeChanged?.();
    return adopted;
  }

  private stopAnimation(): void {
    this.plays.begin();
    this.hooks.avatar()?.stopClips();
  }

  private async playAnimation(id: string): Promise<void> {
    const avatar = this.hooks.avatar();
    const entry = withStarterClips(this.library.animations).find((animation) => animation.id === id);
    if (!avatar || !entry) return;
    const ticket = this.plays.begin();
    const library = this.libraryNumber;
    const isStillListed = (): boolean => isStarterClip(entry) || library === this.libraryNumber;
    this.clearPlayProblem();
    try {
      if (!avatar.hasUserClip(id)) await this.loadClipOnce(avatar, entry, isStillListed);
      if (this.plays.isLatest(ticket) && isStillListed()) avatar.playUserClip(id, isStarterClip(entry) ? entry.playback : undefined);
    } catch (error) {
      if (!this.plays.isLatest(ticket)) return;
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
    const ids = withStarterClips(this.library.animations).map((animation) => animation.id);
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

  private wantItem(id: string): number {
    const request = this.itemRequests.begin();
    this.wantedItems.set(id, request);
    return request;
  }

  private async toggleItem(id: string, on: boolean, isAnimated = true): Promise<void> {
    const avatar = this.hooks.avatar();
    const entry = this.library.items.find((item) => item.id === id);
    if (!avatar || !entry) return;
    const request = on ? this.wantItem(id) : null;
    if (request === null) this.wantedItems.delete(id);
    const change = isAnimated ? this.chosenChange(itemTarget(entry)) : null;
    if (request !== null) await this.putOnItem(avatar, entry, change, request);
    else await this.takeOffItem(avatar, entry, change);
    this.render();
  }

  private sameWardrobe(avatar: Avatar): () => boolean {
    const generation = avatar.modelGeneration;
    const library = this.libraryNumber;
    return () => avatar.modelGeneration === generation && this.libraryNumber === library;
  }

  private async takeOffItem(avatar: Avatar, { id }: AddonItem, change: OutfitChange | null): Promise<void> {
    const isStillWearable = this.sameWardrobe(avatar);
    const ready = await this.readyChange(avatar, change);
    if (this.wantedItems.has(id) || !isStillWearable()) return;
    avatar.playChange(ready, () => {
      avatar.detachItem(id);
      this.render();
    });
  }

  private async putOnItem(avatar: Avatar, entry: AddonItem, change: OutfitChange | null, request: number): Promise<void> {
    const isStillWearable = this.sameWardrobe(avatar);
    let loaded: LoadedItem;
    try {
      loaded = await this.loadItem(avatar, entry);
    } catch (error) {
      if (this.wantedItems.get(entry.id) !== request) return;
      this.wantedItems.delete(entry.id);
      this.say(`Could not attach ${entry.name}: ${(error as Error).message}`);
      return;
    }
    const ready = await this.readyChange(avatar, change);
    if (!this.wantedItems.has(entry.id) || !isStillWearable()) {
      avatar.discardItemScene(loaded.scene);
      return;
    }
    avatar.playChange(ready, () => {
      this.attachWanted(avatar, [loaded]);
      this.render();
    });
  }

  private async loadItem(avatar: Avatar, entry: AddonItem): Promise<LoadedItem> {
    if (!avatar.hasBone(entry.attach.bone)) throw new Error(`this character has no ${entry.attach.bone} bone.`);
    return { entry, scene: await avatar.loadItemScene(await entry.file.blob()) };
  }

  private attachWanted(avatar: Avatar, items: readonly LoadedItem[]): void {
    for (const { entry, scene } of items) {
      if (!this.wantedItems.has(entry.id) || !avatar.attachItem(entry.id, scene, entry.attach)) avatar.discardItemScene(scene);
    }
  }

  private async loadOutfitItems(avatar: Avatar, itemIds: readonly string[]): Promise<{ loaded: LoadedItem[]; problems: string[] }> {
    const entries = this.library.items.filter((item) => itemIds.includes(item.id));
    const results = await Promise.allSettled(entries.map((entry) => this.loadItem(avatar, entry)));
    const problems = results.flatMap((result, index) => (result.status === "rejected" ? [`Could not attach ${entries[index].name}: ${(result.reason as Error).message}`] : []));
    return { loaded: results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])), problems };
  }

  private async chooseOutfit(id: string | null, { isAnimated, isFirst }: OutfitChoice = PICKED): Promise<boolean> {
    const avatar = this.hooks.avatar();
    if (!avatar) return false;
    const ticket = this.outfitChoices.begin();
    avatar.finishChange();
    const outfit = (id === null ? defaultOutfitFor(this.library, this.avatarId) : outfitsFor(this.library, this.avatarId).find((entry) => entry.id === id)) ?? null;
    const itemIds = outfit?.itemIds ?? [];
    this.nextOutfit = { id: outfit?.id ?? null };
    this.wantedItems.clear();
    for (const itemId of itemIds) this.wantItem(itemId);
    const generation = avatar.modelGeneration;
    const { loaded, problems } = await this.loadOutfitItems(avatar, itemIds);
    const change = await this.readyChange(avatar, outfit && isAnimated && problems.length === 0 ? this.chosenChange(outfitTarget(outfit)) : null);
    const isStale = !this.outfitChoices.isLatest(ticket) || avatar.modelGeneration !== generation;
    if (isStale || (problems.length > 0 && !isFirst)) {
      for (const { scene } of loaded) avatar.discardItemScene(scene);
      if (!isStale) this.keepOldOutfit(avatar, outfit!, problems);
      return isStale;
    }
    if (problems.length > 0) this.say(problems.join(" "));
    avatar.playChange(change, () => this.wear(avatar, outfit, loaded));
    return true;
  }

  private wear(avatar: Avatar, outfit: AddonOutfit | null, loaded: readonly LoadedItem[]): void {
    this.nextOutfit = null;
    avatar.applyVisibilityRules(outfit ? visibilityRules(outfit, this.library.version) : null);
    for (const attached of avatar.attachedItemIds()) if (!this.wantedItems.has(attached)) avatar.detachItem(attached);
    this.attachWanted(avatar, loaded);
    this.outfitId = outfit?.id ?? null;
    this.render();
  }

  private keepOldOutfit(avatar: Avatar, outfit: AddonOutfit, problems: readonly string[]): void {
    this.nextOutfit = null;
    for (const itemId of outfit.itemIds) this.wantedItems.delete(itemId);
    for (const attached of avatar.attachedItemIds()) this.wantItem(attached);
    this.say(`${outfit.name} was not put on, so nothing is missing from what is worn. ${problems.join(" ")}`);
    this.render();
  }

  private async applyPlannedOutfit(id: string | null, notes: string[]): Promise<void> {
    if (!(await this.chooseOutfit(id, FROM_SETUP))) notes.push(this.elements.status.textContent ?? "");
  }

  private currentSetup(): SavedSetup {
    this.hooks.avatar()?.finishChange();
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
    const plan = planSetup(this.library, setup, this.avatarId);
    const notes = [...ignored, ...plan.notes];
    if (plan.avatarId !== null && !(await this.useAvatar(plan.avatarId))) notes.push(`The character ${plan.avatarId} could not be loaded.`);
    if (this.avatarId !== null) {
      if (plan.avatarId !== null || plan.outfitId !== null) await this.applyPlannedOutfit(plan.outfitId, notes);
      for (const itemId of plan.itemIds) if (!this.attachedItemIds().has(itemId)) await this.toggleItem(itemId, true, false);
    }
    if (setup.background !== null) this.hooks.setBackground(setup.background);
    if (setup.camera !== null) this.hooks.setOrbit(setup.camera);
    this.say(notes.length === 0 ? "Setup loaded." : `Setup loaded. ${notes.join(" ")}`);
  }
}
