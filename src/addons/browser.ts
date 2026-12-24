import type { Object3D } from "three";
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
import { itemTarget, outfitTarget, type ChangeTarget, type OutfitChange } from "./change";
import { emptyLibrary, libraryIsEmpty, type AddonAnimation, type AddonItem, type AddonLibrary, type AddonOutfit } from "./library";
import { LatestOnly } from "../latest";
import { isStarterClip, starterClipById, withStarterClips } from "../starterpack";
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
  chosenChange?(target: ChangeTarget): OutfitChange | null;
  wardrobeChanged?(): void;
  server(): Promise<RoomConfig | null>;
}

export interface AddonOptions {
  nativeApp: boolean;
}

const NATIVE_SETUP_NOTE = "Saving and loading a setup is not available in the Arty app. Use ArtyBox in a web browser for that.";
const EMPTY_FOLDER_STATUS = "Nothing usable was found in that folder.";
const SERVER_CHANGED = "The connection to the server was changed.";
const OUTFIT_LOST = "The outfit was taken off: an item of it came from the server that is no longer connected.";
const SETUP_FILE_NAME = "artybox-setup.json";
const LONGEST_CLIP_WAIT_MS = 3000;
const NO_CHARACTER_TO_PREVIEW = "Load a character first.";
const CHANGES_AT_ONCE = "Not shown: a change happens at once with reduced motion, while the character speaks and while it is out of view.";
const NOTHING_TO_PREVIEW = "There is no movement or cover to show, so the change happens at once.";
const SETUP_MIME = "application/json";

interface ItemLoad {
  entry: AddonItem;
  stop: AbortController;
  note: string;
  scene: Object3D | null;
  done: Promise<void>;
  settled: Promise<void>;
  putOn: Promise<void> | null;
}

interface NextOutfit {
  outfit: AddonOutfit | null;
  itemIds: Set<string>;
  joinedLoads: ReadonlySet<ItemLoad>;
  isFirst: boolean;
  isLoading: boolean;
  problems: string[];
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

function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
}

function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export class AddonBrowser {
  library: AddonLibrary = emptyLibrary();
  private avatarId: string | null = null;
  private outfitId: string | null = null;
  private nextOutfit: NextOutfit | null = null;
  private generation = -1;
  private dressedGeneration = -1;
  private readonly reads = new LatestOnly();
  private readonly plays = new LatestOnly();
  private readonly previews = new LatestOnly();
  private readonly servedChoices = new LatestOnly();
  private readonly itemLoads = new Map<string, ItemLoad>();
  private wantedItems = new Set<string>();
  private readonly keptItems = new Set<string>();
  private readonly leavingItems = new Set<string>();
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
    this.served = new ServedAddons(() => hooks.server(), () => this.offerChanged());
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
    this.forgetStaleCharacter();
    this.renderIfOpen();
  }

  private offerChanged(): void {
    this.renderIfOpen();
    this.hooks.wardrobeChanged?.();
  }

  connectionChanged(): void {
    this.releaseServed();
    this.served.forget();
    this.takeOffLostOutfit();
    if (!this.elements.panel.hidden) void this.served.ask();
  }

  private takeOffLostOutfit(): void {
    const { outfitId } = this;
    if (outfitId === null || this.nextOutfit) return;
    if (this.keptItems.size === 0 && this.offeredOutfits().some((outfit) => outfit.id === outfitId)) return;
    this.say(OUTFIT_LOST);
    void this.chooseOutfit(null, WORN_ON_ARRIVAL);
  }

  private releaseServed(): void {
    const { items, animations } = unclaimedBy(this.library, this.served.offer);
    if (items.length + animations.length === 0) return;
    const avatar = this.hooks.avatar();
    const attached = new Set(avatar?.attachedItemIds());
    const wornOutfit = this.offeredOutfits().find((outfit) => outfit.id === this.outfitId);
    const leaving: string[] = [];
    for (const { id } of items) {
      this.stopItemLoad(id);
      if (!attached.has(id)) continue;
      if (wornOutfit?.itemIds.includes(id)) this.keptItems.add(id);
      else leaving.push(id);
    }
    if (avatar && leaving.length > 0) this.takeOffOldItems(avatar, leaving);
    for (const { id } of items) if (avatar && this.isWanted(id)) this.loseServedItem(avatar, id);
    const clips = new Set(animations.map((animation) => animation.id));
    for (const id of clips) this.loadingClips.delete(this.clipKey(avatar, id));
    avatar?.clearUserClips((id) => !clips.has(id));
  }

  private takeOffOldItems(avatar: Avatar, ids: string[], swapRest = (): void => undefined): void {
    for (const id of ids) this.leavingItems.add(id);
    avatar.swapUnannounced(() => {
      swapRest();
      for (const id of this.leavingItems) avatar.detachItem(id);
      this.leavingItems.clear();
    });
  }

  private loseServedItem(avatar: Avatar, id: string): void {
    const isPartOfNext = this.nextOutfit !== null && this.isPartOf(this.nextOutfit, id);
    this.loseItem(avatar, id, isPartOfNext ? SERVER_CHANGED : "");
  }

  private offered(): AddonLibrary {
    return withServed(this.library, this.served.offer);
  }

  private offeredOutfits(): AddonOutfit[] {
    return outfitsFor(this.offered(), this.avatarId);
  }

  private listedAnimations(): AddonAnimation[] {
    return withStarterClips(this.offered().animations);
  }

  private isStillListed(entry: AddonAnimation): boolean {
    return isStarterClip(entry) || this.offered().animations.includes(entry);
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
    const outfit = this.offeredOutfits().find((entry) => entry.id === id);
    const staysWorn = id === this.outfitId && id === this.shownOutfitId();
    const isBeingPutOn = this.hooks.avatar()?.isChanging && id === this.nextOutfit?.outfit?.id;
    if (!outfit || staysWorn || isBeingPutOn) return null;
    return { name: outfit.name, wear: () => void this.chooseOutfit(id) };
  }

  changeTargets(): ChangeTarget[] {
    this.forgetStaleCharacter();
    if (!this.hooks.avatar()?.hasModel) return [];
    return [...this.offeredOutfits().map(outfitTarget), ...this.offered().items.map(itemTarget)];
  }

  changeAnimations(): AddonAnimation[] {
    return this.listedAnimations();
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
    const entry = this.offered().animations.find((animation) => animation.id === id) ?? starterClipById(id);
    if (!entry) return change;
    try {
      await within(LONGEST_CLIP_WAIT_MS, this.loadClipOnce(avatar, entry, () => this.isStillListed(entry)));
    } catch (error) {
      if (!(error instanceof DownloadStoppedError)) this.say(`Changed without ${entry.name}: ${(error as Error).message}`);
    }
    return change;
  }

  private shownOutfitId(): string | null {
    return this.nextOutfit ? (this.nextOutfit.outfit?.id ?? null) : this.outfitId;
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
    this.hooks.avatar()?.finishChange();
    this.forgetItems();
    this.served.stopDownloads();
    this.loadingClips.clear();
    const avatar = this.hooks.avatar();
    if (!avatar) return;
    const isRuled = this.avatarId !== null;
    const attached = avatar.attachedItemIds();
    if (isRuled || attached.length > 0) this.takeOffOldItems(avatar, attached, () => isRuled && avatar.applyVisibilityRules(null));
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
    return new Set(this.hooks.avatar()?.attachedItemIds().filter((id) => !this.keptItems.has(id) && !this.leavingItems.has(id)));
  }

  private forgetStaleCharacter(): void {
    const generation = this.hooks.avatar()?.modelGeneration ?? -1;
    if (generation !== this.dressedGeneration) this.forgetItems();
    this.dressedGeneration = generation;
    if (generation === this.generation) return;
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
        outfitId: this.shownOutfitId(),
        itemIds: new Set(this.nextOutfit?.itemIds ?? this.wantedItems),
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
      this.forgetStaleCharacter();
      this.avatarId = id;
      this.outfitId = null;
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
    const entry = this.listedAnimations().find((animation) => animation.id === id);
    if (!avatar || !entry) return;
    const ticket = this.plays.begin();
    this.clearPlayProblem();
    try {
      if (!avatar.hasUserClip(id)) await this.loadClipOnce(avatar, entry, () => this.isStillListed(entry));
      if (this.plays.isLatest(ticket) && this.isStillListed(entry)) avatar.playUserClip(id, isStarterClip(entry) ? entry.playback : undefined);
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

  private async toggleItem(id: string, on: boolean, isAnimated = true): Promise<void> {
    const avatar = this.hooks.avatar();
    const entry = this.offered().items.find((item) => item.id === id);
    if (!avatar || !entry) return;
    const change = isAnimated ? this.chosenChange(itemTarget(entry)) : null;
    if (on) await this.putOnItem(avatar, entry, change);
    else await this.takeOffItem(avatar, entry, change);
    this.render();
  }

  private isWanted(id: string): boolean {
    return this.wantedItems.has(id) || (this.nextOutfit?.itemIds.has(id) ?? false);
  }

  private isPartOf({ outfit, itemIds }: NextOutfit, id: string): boolean {
    return itemIds.has(id) && (outfit?.itemIds.includes(id) ?? false);
  }

  private isLeftToOutfit(id: string): boolean {
    return this.nextOutfit !== null && this.nextOutfit.isLoading && this.isPartOf(this.nextOutfit, id);
  }

  private async putOnItem(avatar: Avatar, entry: AddonItem, change: OutfitChange | null): Promise<void> {
    const { id } = entry;
    this.nextOutfit?.itemIds.add(id);
    this.wantedItems.add(id);
    if (this.attachedItemIds().has(id)) return;
    const load = this.loadItemOnce(avatar, entry);
    load.putOn ??= this.putOnWhenLoaded(avatar, load, change);
    await load.putOn;
  }

  private async putOnWhenLoaded(avatar: Avatar, load: ItemLoad, change: OutfitChange | null): Promise<void> {
    const { id } = load.entry;
    const isMine = (): boolean => this.itemLoads.get(id) === load && !this.isLeftToOutfit(id);
    await load.done;
    if (!isMine()) return;
    const ready = await this.readyChange(avatar, change);
    if (!isMine()) return;
    if (this.isWanted(id)) avatar.playChange(ready, () => this.dress(avatar));
    else this.stopItemLoad(id);
  }

  private async takeOffItem(avatar: Avatar, { id }: AddonItem, change: OutfitChange | null): Promise<void> {
    this.wantedItems.delete(id);
    this.nextOutfit?.itemIds.delete(id);
    if (!this.itemLoads.get(id)?.scene) this.stopItemLoad(id);
    const isStillToTakeOff = (): boolean => !this.isWanted(id) && this.attachedItemIds().has(id);
    if (!isStillToTakeOff()) return;
    const ready = await this.readyChange(avatar, change);
    if (isStillToTakeOff()) avatar.playChange(ready, () => this.dress(avatar));
  }

  private isDressedAsWanted(): boolean {
    const isAllWanted = [...this.attachedItemIds()].every((id) => this.isWanted(id));
    return isAllWanted && [...this.itemLoads.values()].every(({ scene }) => scene === null);
  }

  private dress(avatar: Avatar): void {
    for (const id of this.attachedItemIds()) if (!this.isWanted(id)) avatar.detachItem(id);
    for (const { entry, scene } of [...this.itemLoads.values()]) {
      if (!this.isWanted(entry.id)) this.stopItemLoad(entry.id);
      else if (scene && !this.isLeftToOutfit(entry.id)) {
        this.itemLoads.delete(entry.id);
        this.keptItems.delete(entry.id);
        this.leavingItems.delete(entry.id);
        if (avatar.attachItem(entry.id, scene, entry.attach)) continue;
        this.wantedItems.delete(entry.id);
        avatar.discardItemScene(scene);
      }
    }
    this.render();
  }

  private forgetItems(): void {
    for (const id of [...this.itemLoads.keys()]) this.stopItemLoad(id);
    this.wantedItems.clear();
    this.keptItems.clear();
    this.nextOutfit = null;
  }

  private stopItemLoad(id: string): void {
    const load = this.itemLoads.get(id);
    if (!load) return;
    this.itemLoads.delete(id);
    load.stop.abort();
    if (load.scene) this.hooks.avatar()?.discardItemScene(load.scene);
    this.clearLoadingNote(load);
  }

  private clearLoadingNote({ note }: ItemLoad): void {
    if (this.elements.status.textContent !== note) return;
    const running = [...this.itemLoads.values()].filter((load) => !load.scene);
    this.say(running.at(-1)?.note ?? "");
  }

  private loadItemOnce(avatar: Avatar, entry: AddonItem): ItemLoad {
    const running = this.itemLoads.get(entry.id);
    if (running) return running;
    const isServed = this.served.offer.items.includes(entry);
    const note = isServed ? `Loading ${entry.name} from the server.` : `Loading ${entry.name}.`;
    const nothing = Promise.resolve();
    const load: ItemLoad = { entry, stop: new AbortController(), note, scene: null, done: nothing, settled: nothing, putOn: null };
    this.itemLoads.set(entry.id, load);
    if (isServed) this.say(note);
    load.done = this.readItem(avatar, load);
    load.settled = Promise.race([load.done, aborted(load.stop.signal)]);
    return load;
  }

  private async readItem(avatar: Avatar, load: ItemLoad): Promise<void> {
    const { entry, stop: { signal } } = load;
    try {
      if (!avatar.hasBone(entry.attach.bone)) throw new Error(`this character has no ${entry.attach.bone} bone.`);
      const blob = await entry.file.blob(signal);
      if (signal.aborted) return;
      const scene = await avatar.loadItemScene(blob);
      if (signal.aborted) {
        avatar.discardItemScene(scene);
        return;
      }
      load.scene = scene;
    } catch (error) {
      if (signal.aborted) return;
      this.loadFailed(avatar, load, error as Error);
    }
    this.clearLoadingNote(load);
  }

  private loadFailed(avatar: Avatar, load: ItemLoad, error: Error): void {
    const { id, name } = load.entry;
    this.itemLoads.delete(id);
    if (error instanceof DownloadStoppedError) this.loseItem(avatar, id, "");
    else if (this.nextOutfit?.joinedLoads.has(load)) this.loadItemOnce(avatar, load.entry);
    else this.loseItem(avatar, id, `Could not attach ${name}: ${error.message}`);
  }

  private loseItem(avatar: Avatar, id: string, problem: string): void {
    const next = this.nextOutfit;
    const isPartOfNext = next !== null && this.isPartOf(next, id);
    this.wantedItems.delete(id);
    next?.itemIds.delete(id);
    if (isPartOfNext && problem) next.problems.push(problem);
    if (isPartOfNext && !next.isFirst) this.keepOldOutfit(avatar, next);
    else if (problem) this.say(isPartOfNext ? next.problems.join(" ") : problem);
  }

  private async chooseOutfit(id: string | null, { isAnimated, isFirst }: OutfitChoice = PICKED): Promise<boolean> {
    const avatar = this.hooks.avatar();
    if (!avatar) return false;
    avatar.finishChange();
    const outfit = (id === null ? defaultOutfitFor(this.library, this.avatarId) : this.offeredOutfits().find((entry) => entry.id === id)) ?? null;
    const next: NextOutfit = { outfit, itemIds: new Set(outfit?.itemIds), joinedLoads: new Set(this.itemLoads.values()), isFirst, isLoading: true, problems: [] };
    this.nextOutfit = next;
    this.loadOutfitItems(avatar, next);
    this.render();
    await this.outfitItemsArrived(next);
    const change = this.nextOutfit === next && outfit && isAnimated ? this.chosenChange(outfitTarget(outfit)) : null;
    const ready = await this.readyChange(avatar, change);
    await this.outfitItemsArrived(next);
    if (this.nextOutfit === next) {
      next.isLoading = false;
      avatar.playChange(ready, () => this.wear(avatar, next));
    }
    return isFirst || next.problems.length === 0;
  }

  private loadOutfitItems(avatar: Avatar, next: NextOutfit): void {
    for (const { entry } of next.joinedLoads) {
      if (next.itemIds.has(entry.id)) continue;
      this.wantedItems.delete(entry.id);
      this.stopItemLoad(entry.id);
    }
    const worn = this.attachedItemIds();
    for (const entry of this.offered().items) {
      if (this.nextOutfit !== next) return;
      if (next.itemIds.has(entry.id) && !worn.has(entry.id)) this.loadItemOnce(avatar, entry);
    }
  }

  private async outfitItemsArrived(next: NextOutfit): Promise<void> {
    const missing = (): ItemLoad | undefined => [...this.itemLoads.values()].find(({ entry, scene }) => !scene && this.isPartOf(next, entry.id));
    for (let load = missing(); load && this.nextOutfit === next; load = missing()) await load.settled;
  }

  private wear(avatar: Avatar, next: NextOutfit): void {
    if (this.nextOutfit !== next) return;
    const { outfit, itemIds } = next;
    this.nextOutfit = null;
    this.wantedItems = itemIds;
    this.keptItems.clear();
    this.outfitId = outfit?.id ?? null;
    avatar.applyVisibilityRules(outfit ? visibilityRules(outfit, this.library.version) : null);
    this.dress(avatar);
  }

  private keepOldOutfit(avatar: Avatar, { outfit, problems }: NextOutfit): void {
    this.nextOutfit = null;
    if (problems.length > 0) this.say(`${outfit!.name} was not put on, so nothing is missing from what is worn. ${problems.join(" ")}`);
    for (const id of [...this.itemLoads.keys()]) if (!this.isWanted(id)) this.stopItemLoad(id);
    if (!this.isDressedAsWanted()) avatar.swapUnannounced(() => this.dress(avatar));
    this.render();
    this.takeOffLostOutfit();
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
    const plan = planSetup(this.offered(), setup, this.avatarId);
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
