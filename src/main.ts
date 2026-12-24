import { BODY_MOTION_STRENGTH, parseBodyMotion } from "./speechmotion";
import { BACKGROUNDS, failureNotice, parseBackground, type AppliedBackground, type BackgroundId } from "./backgrounds";
import { Avatar, type AvatarState } from "./avatar";
import { AudioQueue } from "./audio";
import { setupHandsFree, type HandsFreeSwitch } from "./handsfreeui";
import { setupHealthLight } from "./healthlight";
import { setupJobHelper, type JobHelper } from "./helper/setup";
import { micTrouble } from "./health";
import { recognitionProblem } from "./handsfree";
import { SpokenBox } from "./spokenbox";
import { TurnReporter } from "./turnreport";
import { fetchModels, ModelSelection, type BrainModel } from "./models";
import { adaptConfig, inspectServer, parseServerSetting, plainWording, readServerChoice, saveServerChoice, SERVER_CHECK_WAIT_MS, STORED_MODEL_KEY } from "./server";
import { SettleGate, streamAfterSettle } from "./session";
import { setupContinue } from "./continue";
import { SHELL_KEY_PROMPT, ServerNotAllowedError, ShellSession, shellBridge } from "./shell";
import { SentenceAnnouncer } from "./announcer";
import { OpeningWords, showCaption } from "./captions";
import {
  ConfigError,
  MissingBaseUrlError,
  STORED_API_KEY_KEY,
  STORED_BASE_URL_KEY,
  fallbackVrmUrls,
  insecureKeyWarning,
  loadConfig,
  readStoredConnection,
  saveConnection,
  type RoomConfig,
} from "./config";
import { forgetConnection, forgetKey, isKeyRefusal, keyToKeepWhenAddressChanges, needsKeyPrompt, saveKey } from "./connection";
import { Conversation } from "./conversation";
import type { InterruptRecord } from "./interrupt";
import { VoicedSpeech, type VoiceFallback } from "./voiced";
import { fetchSentenceAudio } from "./voice";
import { Presence } from "./presence";
import { PushToTalk, recognitionConstructor } from "./recognition";
import { Room } from "./room";
import { HeldDrawing, SwapGate } from "./swapgate";
import { bindScenery, storedScenery } from "./scenery/control";
import { followViewport } from "./visiblearea";
import {
  ARTY_APP_SETTINGS_KEY,
  MISSING_VRM_NOTICE,
  authMode,
  characterPath,
  fetchCharacterList,
  fetchHostedVrm,
  hostedConfig,
  mayPromptForKey,
  nativeBridge,
  nativeConfig,
  seedSession,
  tooBigCharacter,
  type CharacterList,
  type HostedVrm,
} from "./hosted";
import { ownAvatarAllowance } from "./allowance";
import { appNameOf } from "./appname";
import { CHARACTER_CHOICE_KEY, CharacterStage, characterChoices, chosenCharacter, folderOutfitRules, folderOutfits } from "./characters";
import { OutfitAsk } from "./cues/outfitask";
import { FolderWardrobe, type FolderOutfitChoice } from "./folderwardrobe";
import { STANDARD_MODEL_LIMITS, type ModelLimits } from "./addons/modelguard";
import { vrmFileProblem } from "./vrmfile";
import { HoldTracker, abandonHold } from "./hold";
import { GestureTracker } from "./gestures";
import { ActivityTracker, watchActivity, watchOffline } from "./activity";
import { StatusBadge } from "./statusbadge";
import { wireTouch } from "./touch";
import { PhotoMode } from "./photomode";
import { mayTouch, photoStageFor, whyMemoryStaysClosed } from "./stagerules";
import { initialOrbit, rotateByStep, zoomByStep, type OrbitState } from "./orbit";
import { AddonBrowser } from "./addons/browser";
import { HeardLine, heardInFilm } from "./together/heardline";
import { setupTogether, type Together } from "./together/panel";
import type { FilmHold } from "./together/watch";
import { wireDirection } from "./directorpanel";
import type { VisibilityRules } from "./addons/outfit";
import { setupStream } from "./mirror/controls";
import type { Move } from "./moves/format";
import { chosenChange } from "./moves/changestore";
import { setupMoves } from "./moves/panel";
import { NO_MEMORY, setupMemory } from "./memory/panel";
import type { ChangeTarget, OutfitChange } from "./addons/change";
import type { ChatMessage } from "./brain";
import { sampleLights } from "./mirror/lights";
import { MixedReality } from "./mixed/session";
import { keepFocus, offerRoomView, wireRoomView } from "./mixed/setup";
import { PetBody } from "./pet/body";
import { isPetView, MAX_MOVED_DRAFT, petBridge, type MovedChat } from "./pet/bridge";
import { connectChat, untilShown } from "./pet/chatlink";
import { PetReporter, solidBoxes } from "./pet/reporter";
import { setupPetSettings, type PetSettingsPanel } from "./pet/settings";

const REDUCED_MOTION_KEY = "artybox.reduced-motion";
const PORTRAIT_KEY = "artybox.portrait";
const BACKGROUND_KEY = "artybox.background";
const BODY_MOTION_KEY = "artybox.body-motion";
const FACE_GUESS_KEY = "artybox.face-guess";
const HOSTED = import.meta.env.VITE_ARTYBOX_HOSTED === "1";
const AUTH_MODE = authMode(HOSTED, window.location.search);
const SHELL = HOSTED ? null : shellBridge(window as unknown as Record<string, unknown>);
const PET_BRIDGE = SHELL ? petBridge(window as unknown as Record<string, unknown>) : null;
const IS_PET = isPetView(PET_BRIDGE, window.location.search);
const APP_NAME = appNameOf(AUTH_MODE, window as unknown as Record<string, unknown>);
const OWN_AVATARS = ownAvatarAllowance(AUTH_MODE, window as unknown as Record<string, unknown>);
const BYTES_PER_MB = 1024 * 1024;
const HOSTED_REFUSED_NOTICE = "Arty refused the key, so the character was not loaded.";
const NATIVE_REFUSED_NOTICE = "Arty refused the request. Close ArtyBox and open it again from the Arty app.";
const CLIP_DIRECTORY = "/local-assets/clips";
const CLIP_MANIFEST_URL = `${CLIP_DIRECTORY}/manifest.json`;
const CLIP_NAMES = ["idle", "wave", "tilt", "bounce"] as const;
const LITE_TICK_MS = 100;
const NAP_FRAME_MS = 100;
const MAX_FRAME_SECONDS = 0.1;
const GREETING = "Hello, I'm Arty, how can I help you today?";
const PLAIN_GREETING = "Hello, how can I help you today?";
const PLAIN_ASSISTANT_NAME = "The assistant";
const BASE_URL_PROMPT = "Where is Arty's brain? Enter its address, for example https://arty.example";
const BASE_URL_PROMPT_EDIT = "Brain address. Leave empty to forget the saved address and key.";
const API_KEY_PROMPT = SHELL ? SHELL_KEY_PROMPT : "API key for that brain (kept for this browser session only). Leave empty if it needs none.";
const SERVER_PROMPT = "Server type: auto, arty or plain. Auto detects it. Plain turns off the Arty-only extras for any OpenAI-compatible chat server.";
const MODEL_PROMPT = "Model name for this server (leave empty to choose from its list when it has one).";
const MODEL_PROMPT_ASK = "This server did not list its models. Type the model name to chat with.";
const PORTRAIT_MOVE_NOTICE = "Moves are not shown in portrait mode.";
const STILL_MOVE_NOTICE = "Reduce motion is on, so moves are not played.";
const UNPLAYABLE_MOVE_NOTICE = "Not played: the character is busy, or the move is too fast to finish in 10 seconds.";
const PLAIN_NOTICE = "Plain chat server mode: the Arty-only extras are off.";
const NO_MODEL_NOTICE = "No model name is set. Use the Connection button to type one if the server needs it.";
const KEY_SAVED_NOTICE = "Key saved. Send your message again.";
const CHAT_NOT_HERE = "This window does not have the chat.";
const MEMORY_UNSAVED = "Memory has words or a change that is not saved yet. Save or cancel it there first, then open the pet.";
const DRAFT_CUT = `The unsent message was too long to move, so only its first ${MAX_MOVED_DRAFT.toLocaleString("en")} characters are in the box.`;
const PET_CANNOT_LISTEN = "The pet could not use the microphone.";
const MICROPHONE_TOO_SLOW = "Hands-free is off, because the microphone did not start in time.";
const HELD_FILM_NOTICE = "Not sent: the file was audible, so this may be its sound. Press Send or Drop beside that line.";
const HELD_SPEECH_NOTICE = "Not sent yet: that may include the reply's own voice or be cut short. Check the message box, then press Send.";
const FORGOTTEN_NOTICE = "Connection forgotten. Use the Connection button to set a new one.";
const VOICE_FALLBACK_NOTICES: Partial<Record<VoiceFallback, string>> = {
  language: "Arty's voice does not speak this language, so this reply is shown as captions only.",
  failed: "Arty's voice did not answer, so part of this reply is shown as captions only.",
};
const STATE_LABELS: Record<AvatarState, string> = { listening: "Listening", thinking: "Thinking", speaking: "Speaking" };

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html is missing #${id}`);
  return found as T;
}

const dom = {
  canvas: element<HTMLCanvasElement>("stage"),
  portrait: element<HTMLImageElement>("portrait"),
  status: element<HTMLElement>("status"),
  notice: element<HTMLElement>("notice"),
  captions: element<HTMLElement>("captions"),
  announcer: element<HTMLElement>("announcer"),
  composer: element<HTMLFormElement>("composer"),
  message: element<HTMLInputElement>("message"),
  stop: element<HTMLButtonElement>("stop"),
  heardLine: element<HTMLElement>("heard-line"),
  heardWords: element<HTMLElement>("heard-words"),
  heardSend: element<HTMLButtonElement>("heard-send"),
  heardDrop: element<HTMLButtonElement>("heard-drop"),
  ptt: element<HTMLButtonElement>("ptt"),
  handsFree: element<HTMLButtonElement>("handsfree"),
  handsFreeNote: element<HTMLElement>("handsfree-note"),
  health: element<HTMLButtonElement>("health"),
  healthPanel: element<HTMLElement>("health-panel"),
  mute: element<HTMLButtonElement>("mute"),
  exit: element<HTMLButtonElement>("exit"),
  reenter: element<HTMLButtonElement>("reenter"),
  exited: element<HTMLElement>("exited"),
  camera: element<HTMLButtonElement>("camera-toggle"),
  toolsToggle: element<HTMLButtonElement>("tools-toggle"),
  zoomIn: element<HTMLButtonElement>("zoom-in"),
  zoomOut: element<HTMLButtonElement>("zoom-out"),
  turnLeft: element<HTMLButtonElement>("turn-left"),
  turnRight: element<HTMLButtonElement>("turn-right"),
  viewReset: element<HTMLButtonElement>("view-reset"),
  reduced: element<HTMLInputElement>("reduced-motion"),
  portraitMode: element<HTMLInputElement>("portrait-mode"),
  bodyMotion: element<HTMLSelectElement>("body-motion"),
  faceGuess: element<HTMLInputElement>("face-guess"),
  background: element<HTMLSelectElement>("background"),
  aiModel: element<HTMLSelectElement>("ai-model"),
  aiBadge: element<HTMLElement>("ai-badge"),
  characterChoice: element<HTMLElement>("character-choice"),
  character: element<HTMLSelectElement>("character"),
  file: element<HTMLInputElement>("vrm-file"),
  loadVrm: element<HTMLButtonElement>("load-vrm"),
  addonsToggle: element<HTMLButtonElement>("addons-toggle"),
  addonsClose: element<HTMLButtonElement>("addons-close"),
  addonsPanel: element<HTMLElement>("addons"),
  addonsChoose: element<HTMLButtonElement>("addons-choose"),
  addonsReopen: element<HTMLButtonElement>("addons-reopen"),
  addonsForget: element<HTMLButtonElement>("addons-forget"),
  addonsStatus: element<HTMLElement>("addons-status"),
  addonsServed: element<HTMLElement>("addons-served"),
  addonsList: element<HTMLElement>("addons-list"),
  setupSave: element<HTMLButtonElement>("setup-save"),
  setupLoad: element<HTMLButtonElement>("setup-load"),
  setupFile: element<HTMLInputElement>("setup-file"),
  setupNote: element<HTMLElement>("setup-note"),
  connection: element<HTMLButtonElement>("connection"),
  together: element<HTMLButtonElement>("together-toggle"),
  header: element<HTMLElement>("bar"),
  main: element<HTMLElement>("bottom"),
};

const publicEnv = {
  VITE_ARTY_BASE_URL: import.meta.env.VITE_ARTY_BASE_URL,
  VITE_ARTY_MODEL: import.meta.env.VITE_ARTY_MODEL,
  VITE_ARTY_VRM_URL: import.meta.env.VITE_ARTY_VRM_URL,
};

function showNotice(message: string): void {
  dom.notice.textContent = message;
  dom.notice.hidden = message === "";
}

function storedFlag(key: string, fallback: boolean): boolean {
  const stored = localStorage.getItem(key);
  return stored === null ? fallback : stored === "1";
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface Stage {
  room: Room;
  avatar: Avatar;
}

let stage: Stage | null = null;
const helperDrawing = new HeldDrawing();
const looksWithoutRoom = new SwapGate();
let pictureHeld = false;
let config: RoomConfig | null = null;
let lastFrame = performance.now();
let frameHandle = 0;
let liteTimer = 0;
let napTimer: ReturnType<typeof setTimeout> | undefined;
let greeted = false;
let modelSelection: ModelSelection | null = null;
let modelListVersion = 0;
let characterChanged = (): void => undefined;
let isChatAway = IS_PET;
let movedModel = "";
let lastTakenChat: MovedChat | null = null;
let timesTakenUp = 0;
let isDraftSent = false;
let petSettings: PetSettingsPanel | null = null;
let cancelHold = (): void => undefined;
let addons: AddonBrowser | null = null;

const shellSession = SHELL ? new ShellSession(SHELL, () => localStorage.getItem(STORED_BASE_URL_KEY) ?? config?.baseUrl ?? "", () => showConnectionNotice(dom.notice.textContent)) : null;
const sessionKeys = shellSession ?? sessionStorage;

function showConnectionNotice(...parts: (string | null)[]): void {
  const text = parts.filter(Boolean).join(" ");
  const keyNotice = shellSession?.keyNotice() ?? "";
  showNotice(text.includes(keyNotice) ? text : `${text} ${keyNotice}`.trim());
}

function warnThatHidingLosesTheChat(): void {
  if (!shellSession) return;
  dom.handsFreeNote.textContent = shellSession.hideWarning();
  dom.handsFreeNote.hidden = false;
}

const PAGE_QUESTION_NOTICE = "Left your room because ArtyBox had a question for you that only the page can show.";

function ask(message: string, initial = ""): string | null {
  if (isChatAway || IS_PET) return null;
  mixed.leave(PAGE_QUESTION_NOTICE);
  return SHELL ? SHELL.ask(message, initial) : window.prompt(message, initial);
}

const presence = new Presence([dom.header, dom.main]);
const announcer = new SentenceAnnouncer();
let lastSpoken = "";
const audio = new AudioQueue();
const activity = new ActivityTracker();
const badge = new StatusBadge(element("status-badge"), dom.header, activity, element<HTMLInputElement>("status-badge-setting"), localStorage);
const photo = new PhotoMode(
  {
    open: element<HTMLButtonElement>("photo-open"),
    panel: element("photo-panel"),
    pose: element<HTMLSelectElement>("photo-pose"),
    expression: element<HTMLSelectElement>("photo-expression"),
    backdrop: element<HTMLSelectElement>("photo-backdrop"),
    color: element<HTMLInputElement>("photo-color"),
    colorField: element("photo-color-field"),
    save: element<HTMLButtonElement>("photo-save"),
    close: element<HTMLButtonElement>("photo-close"),
    status: element("photo-status"),
  },
  {
    stage: () => photoStageFor(portraitOnly.value || mixed.active, stage),
    restoreOrbit: (orbit) => stage?.room.setOrbit(orbit),
    notice: showNotice,
    entering: () => memory.closePanel(),
  },
);
const reducedMotion = { value: storedFlag(REDUCED_MOTION_KEY, prefersReducedMotion()) };
const portraitOnly = { value: storedFlag(PORTRAIT_KEY, false) };
const petBody = new PetBody();
const movedReply = new OpeningWords(dom.captions);
const backgroundChoice: { value: BackgroundId } = { value: parseBackground(localStorage.getItem(BACKGROUND_KEY)) };

const continuing = setupContinue({
  messages: () => conversation.history,
  isPresent: () => presence.inRoom,
  isOpen: () => conversation.history.length > 0 || conversation.isBusy(),
  replace: (messages) => {
    resetModelConversation();
    conversation.history.push(...messages);
  },
  notify: showNotice,
  toggleAfter: dom.connection,
  panelBefore: dom.captions,
  fallbackFocus: dom.message,
  bar: dom.header,
  closeMenu: () => {
    const isOpen = dom.header.dataset.menu === "open";
    if (isOpen) dom.toolsToggle.click();
    return isOpen;
  },
});

function announce(sentences: string[]): void {
  for (const sentence of sentences) dom.announcer.append(document.createTextNode(`${sentence} `));
}

function setState(state: AvatarState): void {
  if (state === "listening") announce(announcer.flush(lastSpoken));
  document.body.dataset.state = state;
  dom.status.textContent = STATE_LABELS[state];
  stage?.avatar.setState(state);
  dom.stop.hidden = !conversation.isBusy();
  continuing.changed();
  together?.followSpeech();
  petReporter?.tell();
}

async function* recoverFromRefusedKey<Event>(source: AsyncIterable<Event>): AsyncGenerator<Event> {
  try {
    yield* source;
  } catch (error) {
    if (isKeyRefusal(error) && !mayPromptForKey(AUTH_MODE)) {
      handsFree?.off();
      memory.closePanel();
      window.setTimeout(() => showNotice(NATIVE_REFUSED_NOTICE), 0);
    } else if (isKeyRefusal(error)) {
      forgetKey(sessionKeys);
      if (config) config = { ...config, apiKey: "" };
      jobHelper?.connectionChanged();
      memory.connectionChanged();
      addons?.connectionChanged();
      window.setTimeout(() => {
        if (promptForKey()) showNotice(KEY_SAVED_NOTICE);
      }, 0);
    }
    throw error;
  }
}

const serverGate = new SettleGate();
const turns = new TurnReporter();
let handsFree: HandsFreeSwitch | null = null;
let jobHelper: JobHelper | null = null;
let together: Together | null = null;
const light = setupHealthLight({
  button: dom.health,
  panel: dom.healthPanel,
  signIn: AUTH_MODE === "native" ? "app" : "connection",
  config: () => config,
  soundBlocked: () => audio.isBlocked(),
  unlockAudio: () => audio.unlock(),
  signedOut: () => memory.closePanel(),
});

function voiceKey(): string | null {
  return config && !config.plain ? config.baseUrl : null;
}

function askableOutfitIds(): string[] {
  if (!stage || portraitOnly.value || IS_PET) return [];
  return folderWardrobe.ids(stage.avatar.modelGeneration);
}

function canShowMove(): boolean {
  return !portraitOnly.value && (stage?.avatar.canShowMoves() ?? false);
}

function turnConfig(toolsOff: boolean): RoomConfig | null {
  const turn = turns.tag(config, handsFree?.isOn() ?? false);
  return turn && { ...turn, toolsOff, outfitIds: askableOutfitIds(), moves: canShowMove() };
}

const speech = new VoicedSpeech({
  player: audio,
  voiceKey,
  fetchVoice: async (text, signal) => {
    if (!config || config.plain) return { kind: "absent" };
    const answer = await fetchSentenceAudio(config, text, signal);
    if (!signal.aborted) light.health.heardVoiceAnswer(answer.kind);
    return answer;
  },
  onFallback: (reason) => {
    const notice = VOICE_FALLBACK_NOTICES[reason];
    if (notice) showNotice(notice);
  },
});

const direction = wireDirection({
  stage: () => stage,
  inView: () => !portraitOnly.value,
  reducedMotion: () => reducedMotion.value,
  notify: showNotice,
});

const streamOutput = setupStream(
  { toggle: element<HTMLButtonElement>("stream-toggle"), pause: element<HTMLButtonElement>("stream-pause"), panel: element("stream-panel") },
  {
    avatar: () => (portraitOnly.value ? null : (stage?.avatar ?? null)),
    lights: () => (stage && !mixed.active ? sampleLights(stage.room.scene) : undefined),
    hidesFacing: () => mixed.active,
    holdsPicture: () => pictureHeld,
    advanceUnseen: () => advance(performance.now(), false),
    notify: showNotice,
    switchedOn: () => memory.closePanel(),
  },
);

const memory = IS_PET
  ? NO_MEMORY
  : setupMemory(
      { toggle: element<HTMLButtonElement>("memory-toggle"), panel: element("memory-panel") },
      {
        config: () => config && { ...config, via: APP_NAME },
        settled: () => serverGate.wait(SERVER_CHECK_WAIT_MS),
        closedBecause: () => whyMemoryStaysClosed({ inRoom: presence.inRoom, photoActive: photo.active, streaming: streamOutput.isOn() }),
        notify: showNotice,
      },
    );

function sendQuietly(messages: ChatMessage[], signal: AbortSignal, outfitIds?: readonly string[]) {
  return recoverFromRefusedKey(streamAfterSettle(serverGate, () => config && { ...config, toolsOff: true, unremembered: true, outfitIds }, messages, signal, SERVER_CHECK_WAIT_MS));
}

function playAskedMove(move: Move): string | null {
  if (portraitOnly.value) return PORTRAIT_MOVE_NOTICE;
  if (reducedMotion.value) return STILL_MOVE_NOTICE;
  return stage?.avatar.playMove(move) ? null : UNPLAYABLE_MOVE_NOTICE;
}

function changeTargets(): ChangeTarget[] {
  if (!stage) return [];
  const served = folderWardrobe.changeTargets(stage.avatar.modelGeneration);
  return [...served, ...(addons?.changeTargets() ?? [])];
}

async function previewChange(change: OutfitChange): Promise<string | null> {
  if (portraitOnly.value) return PORTRAIT_MOVE_NOTICE;
  return addons ? addons.previewChange(change) : null;
}

const moves = setupMoves(
  { toggle: element<HTMLButtonElement>("gestures-toggle"), panel: element("gestures-panel") },
  { request: (messages, signal) => sendQuietly(messages, signal), ready: () => config !== null && presence.inRoom, play: playAskedMove, storage: localStorage, changes: { targets: changeTargets, animations: () => addons?.changeAnimations() ?? [], preview: previewChange } },
);

const conversation = new Conversation({
  audio,
  speech,
  stream: (messages, signal, toolsOff) => watchActivity(recoverFromRefusedKey(streamAfterSettle(serverGate, () => turnConfig(toolsOff), messages, signal, SERVER_CHECK_WAIT_MS)), activity, signal),
  events: {
    onState: setState,
    onCaption: (spoken) => {
      lastSpoken = spoken;
      showCaption(dom.captions, spoken);
      streamOutput.spoke(spoken);
      announce(announcer.push(spoken));
      dom.stop.hidden = !conversation.isBusy();
    },
    onTool: (name) => {
      if (config?.plain) return;
      document.body.dataset.tool = name;
      dom.status.textContent = `Checking: ${name}`;
      stage?.avatar.triggerGesture("check");
    },
    onGesture: (name) => portraitOnly.value || (stage?.avatar.playCuedGesture(name) ?? false),
    onOutfit: (id) => outfitAsk.ask(id),
    onMove: (move) => portraitOnly.value || (stage?.avatar.playCuedMove(move) ?? false),
    onTurnStart: (aside) => {
      streamOutput.replyStarted();
      if (!aside) outfitAsk.dismiss();
      continuing.turnStarted();
      announcer.reset();
      lastSpoken = "";
      dom.announcer.textContent = "";
      showNotice("");
      delete document.body.dataset.tool;
      dom.stop.hidden = false;
      stage?.avatar.triggerGesture("tilt");
    },
    onError: (message) => {
      showNotice(config?.plain ? plainWording(message) : message);
      void light.check();
    },
  },
});

const mixed = new MixedReality({
  xr: () => navigator.xr,
  stage: () => stage,
  overlayRoot: () => document.body,
  cannotStart: () => {
    if (portraitOnly.value) return "Turn portrait mode off first.";
    return stage?.avatar.isReady ? null : "The character is still loading. Try again in a moment.";
  },
  unlockAudio: () => audio.unlock(),
  notify: showNotice,
  message: () => (dom.notice.hidden ? dom.captions.textContent : dom.notice.textContent) ?? "",
  cardOpen: () => !element("outfit-ask").hidden,
  reducedMotion: () => reducedMotion.value,
  mic: {
    label: () => {
      if (dom.handsFree.hidden) return null;
      return dom.handsFree.dataset.state === "off" ? "Mic off" : "Mic on";
    },
    press: () => dom.handsFree.click(),
  },
  stop: () => stopReply("stop"),
  createCanvas: () => document.createElement("canvas"),
  entering: () => {
    photo.leave();
    stopLoops();
    lastFrame = performance.now();
    direction.halt();
    direction.goHome();
  },
  frame: () => advance(performance.now(), true),
  left: () => {
    direction.goHome();
    if (presence.inRoom) startLoops();
  },
  changed: ({ active, overlay }) => {
    document.body.dataset.room = active ? "ar" : "page";
    element("room-controls").hidden = !active || !overlay;
    keepFocus(document, { enter: element("room-view"), first: element("room-move"), controls: element("room-controls"), fallback: dom.toolsToggle }, { active, overlay });
  },
});

const folderWardrobe = new FolderWardrobe((target, swap) => (addons ? void addons.playServedChange(target, swap) : swap()));
const outfitAsk = new OutfitAsk(
  {
    box: element("outfit-ask"),
    question: element("outfit-question"),
    accept: element<HTMLButtonElement>("outfit-accept"),
    decline: element<HTMLButtonElement>("outfit-decline"),
    fallback: dom.message,
  },
  (id) => {
    if (!stage || portraitOnly.value) return null;
    return addons?.wearableOutfit(id) ?? folderWardrobe.find(id, stage.avatar);
  },
);

function frame(now: number): void {
  advance(now, true);
  if (isNapping()) napTimer = setTimeout(() => frame(performance.now()), NAP_FRAME_MS);
  else frameHandle = requestAnimationFrame(frame);
}

function isNapping(): boolean {
  return IS_PET && petBody.look.activity === "nap";
}

function advance(now: number, draw: boolean): void {
  const elapsedMs = Math.max(0, now - lastFrame);
  const deltaSeconds = Math.min(MAX_FRAME_SECONDS, elapsedMs / 1000);
  lastFrame = now;
  const result = conversation.tick(elapsedMs);
  showMouthSource();
  if (stage && presence.inRoom && !portraitOnly.value) {
    stage.avatar.setMouth(result.mouth);
    stage.avatar.setFeeling(result);
    if (!photo.active) {
      if (IS_PET) petBody.tick(stage.avatar, deltaSeconds);
      else direction.tick(deltaSeconds);
      together?.animate(stage.avatar, stage.room, deltaSeconds, reducedMotion.value);
    }
    mixed.lookAtPerson(stage.avatar);
    stage.avatar.setSpeech(result.level, lastSpoken);
    stage.avatar.update(deltaSeconds, elapsedMs / 1000);
    stage.room.setAmbience(result.level);
    stage.room.setMood(result.emotion);
    stage.room.setWaving(stage.avatar.isWaving());
    const badgeLook = IS_PET ? 0 : badge.wantedLook(now);
    const drawn = stage.room.render(deltaSeconds, draw, stage.avatar.look + badgeLook + helperDrawing.look, elapsedMs / 1000);
    pictureHeld = draw && !drawn;
    showCameraMode(stage.room);
    if (drawn) showWithPicture(stage, now);
  } else if (draw) showHelperAlone(now);
  streamOutput.tick();
}

function showWithPicture({ avatar, room }: Stage, now: number): void {
  helperDrawing.show();
  dom.canvas.dataset.backdrop = room.backdrop;
  if (!mixed.active && !IS_PET) badge.frame(now, avatar, room.camera, dom.canvas);
}

function showHelperAlone(now: number): void {
  if (looksWithoutRoom.allows(helperDrawing.look, now / 1000)) helperDrawing.show();
}

function showCameraMode(room: Room): void {
  const pressed = String(room.mode() === "full");
  if (dom.camera.getAttribute("aria-pressed") !== pressed) dom.camera.setAttribute("aria-pressed", pressed);
}

function showMouthSource(): void {
  const source = conversation.mouthSource();
  if (document.body.dataset.mouth !== source) document.body.dataset.mouth = source;
}

function startLoops(): void {
  stopLoops();
  if (!presence.inRoom) return;
  lastFrame = performance.now();
  if (portraitOnly.value) {
    liteTimer = window.setInterval(() => {
      const now = performance.now();
      conversation.tick(now - lastFrame);
      lastFrame = now;
      showHelperAlone(now);
      streamOutput.tick();
    }, LITE_TICK_MS);
    return;
  }
  frameHandle = requestAnimationFrame(frame);
}

function stopLoops(): void {
  cancelAnimationFrame(frameHandle);
  badge.hide();
  window.clearInterval(liteTimer);
  clearTimeout(napTimer);
}

async function loadClips(avatar: Avatar): Promise<void> {
  if (HOSTED) return;
  let manifest: Record<string, string>;
  try {
    const response = await fetch(CLIP_MANIFEST_URL);
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) return;
    manifest = (await response.json()) as Record<string, string>;
  } catch {
    return;
  }
  for (const name of CLIP_NAMES) {
    const file = manifest[name];
    if (!file) continue;
    try {
      await avatar.loadClip(name, `${CLIP_DIRECTORY}/${file}`);
    } catch (error) {
      showNotice(`Could not load clip ${name}: ${(error as Error).message}`);
    }
  }
  if (avatar.hasClip("idle")) avatar.playClip("idle", true);
}

function ensureStage(): Stage | null {
  if (stage) return stage;
  try {
    const requested = backgroundChoice.value;
    const room = new Room(dom.canvas, reducedMotion.value, requested);
    if (room.appliedBackground.id !== requested) commitBackground(room.appliedBackground, requested);
    if (IS_PET) showOnlyTheCharacter(room);
    else room.setScenery(storedScenery(localStorage));
    const avatar = new Avatar({ reducedMotion: reducedMotion.value });
    avatar.isShown = () => presence.inRoom && !portraitOnly.value && !document.hidden;
    avatar.onReadyChange = () => {
      if (!avatar.isReady) mixed.characterChanging();
      characterChanged();
    };
    room.scene.add(avatar.root);
    avatar.bodyMotionStrength = BODY_MOTION_STRENGTH[parseBodyMotion(localStorage.getItem(BODY_MOTION_KEY))];
    stage = { room, avatar };
    return stage;
  } catch (error) {
    showNotice(`3D view unavailable (${(error as Error).message}). Switched to portrait mode.`);
    setPortraitMode(true);
    return null;
  }
}

function showOnlyTheCharacter(room: Room): void {
  room.setPhotoBackdrop("clear", "");
  room.standOnTheEdge();
}

function frameModel(active: Stage): void {
  direction.figureLoaded();
  active.room.frame(active.avatar.headHeight(), active.avatar.bodyHeight(), active.avatar.verticalExtent());
}

function showCharacterChoices(list: CharacterList): void {
  const choices = characterChoices(list, OWN_AVATARS.maxBytes);
  dom.character.replaceChildren(
    ...choices.map((choice) => {
      const option = new Option(choice.label, choice.value);
      option.disabled = choice.disabled;
      return option;
    }),
  );
  dom.characterChoice.hidden = choices.length < 2;
}

interface OwnerCharacter {
  id: string;
  path: string;
  rules: VisibilityRules | null;
  outfits: FolderOutfitChoice[];
}

interface ResolvedSource {
  source: string | File;
  rules: VisibilityRules | null;
  character: string | null;
  outfits: FolderOutfitChoice[];
}

async function ownerCharacter(active: RoomConfig, pick: string | null): Promise<OwnerCharacter | null | false> {
  const listed = await fetchCharacterList(active, (url, init) => fetch(url, init));
  if (listed.kind === "refused") {
    showNotice(HOSTED_REFUSED_NOTICE);
    return false;
  }
  if (listed.kind === "failed") showNotice(`Could not list Arty's characters: Arty answered HTTP ${listed.status}. Showing the default character.`);
  if (listed.kind !== "list" || listed.list.characters.length + listed.list.skipped.length === 0) return null;
  showCharacterChoices(listed.list);
  const chosen = chosenCharacter(listed.list, OWN_AVATARS.maxBytes, pick ?? localStorage.getItem(CHARACTER_CHOICE_KEY));
  if (!chosen) {
    if (listed.list.characters.length > 0) showNotice(`Every character on this Arty is too big for this device (${OWN_AVATARS.maxBytes / BYTES_PER_MB} MB). Showing the default character.`);
    return null;
  }
  dom.character.value = chosen.id;
  const outfit = folderOutfitRules(listed.list, chosen);
  if (outfit.problem) showNotice(outfit.problem);
  return { id: chosen.id, path: characterPath(chosen.id), rules: outfit.rules, outfits: folderOutfits(listed.list, chosen) };
}

function hostedVrmNotice(hosted: Exclude<HostedVrm, { kind: "file" }>): string {
  if (hosted.kind === "missing") return MISSING_VRM_NOTICE;
  if (hosted.kind === "refused") return HOSTED_REFUSED_NOTICE;
  if (hosted.kind === "tooBig") return `${tooBigCharacter(hosted.size, OWN_AVATARS.maxBytes)} Portrait mode is still available.`;
  return `Could not load the character: Arty answered HTTP ${hosted.status}. Portrait mode is still available.`;
}

async function resolveModelSource(source: string | File, rules: VisibilityRules | null, isCurrent: () => boolean, pick: string | null, stop: AbortSignal): Promise<ResolvedSource | null> {
  if (!HOSTED || typeof source !== "string" || !config) return { source, rules, character: null, outfits: [] };
  const owner = await ownerCharacter(config, pick);
  if (owner === false || !isCurrent()) return null;
  const hosted = await fetchHostedVrm(config, (url, init) => fetch(url, init), { path: owner?.path ?? source, maxBytes: OWN_AVATARS.maxBytes, stops: [stop] });
  if (hosted.kind === "file") return { source: hosted.file, rules: owner?.rules ?? null, character: owner?.id ?? null, outfits: owner?.outfits ?? [] };
  showNotice(hostedVrmNotice(hosted));
  return null;
}

const characterStage = new CharacterStage({
  showPick: (id) => {
    dom.character.value = id;
  },
  savePick: (id) => localStorage.setItem(CHARACTER_CHOICE_KEY, id),
});

let characterDownload = new AbortController();

async function loadModel(requested: string | File, rules: VisibilityRules | null = null, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS, pick: string | null = null): Promise<boolean> {
  const active = ensureStage();
  if (!active) return false;
  const ticket = active.avatar.reserveLoad();
  characterStage.started(ticket);
  characterDownload.abort();
  characterDownload = new AbortController();
  const isCurrent = () => active.avatar.isCurrentLoad(ticket);
  let resolved: ResolvedSource | null;
  try {
    resolved = await resolveModelSource(requested, rules, isCurrent, pick, characterDownload.signal);
  } catch (error) {
    if (isCurrent()) showNotice(`Could not load the character: ${(error as Error).message}. Portrait mode is still available.`);
    active.avatar.settleLoad(ticket);
    characterStage.failed(ticket);
    return false;
  }
  if (resolved === null || !isCurrent()) {
    active.avatar.settleLoad(ticket);
    characterStage.failed(ticket);
    return false;
  }
  const { source } = resolved;
  let adopted: boolean;
  try {
    adopted = typeof source === "string" ? await active.avatar.loadFromUrl(source, fallbackVrmUrls(source), ticket) : await active.avatar.loadFromFile(source, resolved.rules, limits, ticket);
  } catch (error) {
    showNotice(`Could not load the character: ${(error as Error).message}. Portrait mode is still available.`);
    characterStage.failed(ticket);
    return false;
  }
  if (!adopted) return false;
  characterStage.adopted(ticket, resolved.character === null ? { kind: "other" } : { kind: "folder", id: resolved.character });
  folderWardrobe.fill(resolved.outfits, active.avatar.modelGeneration, resolved.rules);
  outfitAsk.dismiss();
  moves.refreshChanges();
  frameModel(active);
  await loadClips(active.avatar);
  if (!greeted) {
    greeted = true;
    if (conversation.history.length === 0) showCaption(dom.captions, greeting());
    active.avatar.triggerGesture("wave");
  }
  return true;
}

function setPortraitMode(on: boolean): void {
  if (on) mixed.leave();
  portraitOnly.value = on;
  if (on) {
    streamOutput.characterHidden();
    stage?.avatar.finishChange();
  }
  localStorage.setItem(PORTRAIT_KEY, on ? "1" : "0");
  dom.portraitMode.checked = on;
  dom.portrait.hidden = !on;
  dom.canvas.hidden = on;
  document.body.dataset.mode = on ? "portrait" : "scene";
  if (!on) {
    const active = ensureStage();
    if (active && !active.avatar.hasModel && config) void loadModel(config.vrmUrl, null, OWN_AVATARS.model);
    if (active) active.room.resize();
  }
  direction.viewChanged();
  startLoops();
}

function setReducedMotion(on: boolean): void {
  localStorage.setItem(REDUCED_MOTION_KEY, on ? "1" : "0");
  applyReducedMotion(on);
}

function setBodyMotion(value: string): void {
  const level = parseBodyMotion(value);
  localStorage.setItem(BODY_MOTION_KEY, level);
  if (stage) stage.avatar.bodyMotionStrength = BODY_MOTION_STRENGTH[level];
}

function setFaceGuess(on: boolean): void {
  localStorage.setItem(FACE_GUESS_KEY, on ? "1" : "0");
  conversation.cues.guessesFromWords = on;
}

function commitBackground(applied: AppliedBackground, requested: BackgroundId): void {
  backgroundChoice.value = applied.id;
  localStorage.setItem(BACKGROUND_KEY, applied.id);
  dom.background.value = applied.id;
  if (applied.failure) showNotice(failureNotice(requested, applied.id, applied.defaultAlsoFailed));
}

function setBackground(id: BackgroundId): void {
  const applied = stage ? stage.room.setBackground(id) : { id, clearColor: 0, failure: null, defaultAlsoFailed: false };
  commitBackground(applied, id);
}

function resetModelConversation(): void {
  stopReply("stop");
  conversation.history.length = 0;
  announcer.reset();
  lastSpoken = "";
  dom.announcer.textContent = "";
  showCaption(dom.captions, "");
  continuing.cleared();
  streamOutput.clearCaption();
}

async function fillModelChoices(known: BrainModel[] | null = null): Promise<void> {
  const current = config;
  if (!current) return;
  const version = ++modelListVersion;
  try {
    const models = known ?? (await fetchModels(current));
    if (config !== current || version !== modelListVersion) return;
    const options = models.map((model) => {
      const option = new Option(`${model.name}${model.available ? "" : " (offline)"}`, model.id);
      option.disabled = !model.available;
      return option;
    });
    if (!models.some((model) => model.id === current.model)) options.unshift(new Option(current.model, current.model));
    dom.aiModel.replaceChildren(...options);
    dom.aiModel.value = current.model;
    dom.aiModel.disabled = models.length === 0;
    modelSelection = new ModelSelection(current, models, resetModelConversation);
  } catch (error) {
    if (config !== current || version !== modelListVersion) return;
    if (dom.header.dataset.menu === "open") showNotice(`Model list unavailable: ${(error as Error).message}`);
  }
}

function showAssistantName(name: string): void {
  dom.aiBadge.textContent = `${name} is an AI assistant, not a person`;
  dom.message.placeholder = `Say something to ${name}`;
  dom.message.setAttribute("aria-label", `Message to ${name}`);
}

function greeting(): string {
  return config?.plain ? PLAIN_GREETING : GREETING;
}

function assistantName(active: RoomConfig): string {
  if (!active.plain) return "Arty";
  return active.model || PLAIN_ASSISTANT_NAME;
}

function askForModel(): string {
  const typed = ask(MODEL_PROMPT_ASK)?.trim() ?? "";
  if (typed) localStorage.setItem(STORED_MODEL_KEY, typed);
  return typed;
}

interface Adaptation {
  config: RoomConfig;
  models: BrainModel[] | null;
}

async function adaptToServer(base: RoomConfig): Promise<Adaptation> {
  if (HOSTED || AUTH_MODE === "native") return { config: base, models: null };
  const choice = readServerChoice(localStorage);
  const inspected = await inspectServer(base, choice.server, (url, init) => fetch(url, init));
  const adapted = adaptConfig(base, choice, inspected.kind, inspected.listed);
  if (adapted.needsName) adapted.config.model = askForModel();
  return { config: adapted.config, models: inspected.models };
}

function selectAiModel(): void {
  if (!config || !modelSelection?.choose(dom.aiModel.value)) {
    if (config) dom.aiModel.value = config.model;
    return;
  }
  movedModel = "";
  const name = dom.aiModel.selectedOptions[0]?.textContent || config.model;
  showAssistantName(name);
  showNotice(`Now talking to ${name}. Started a new conversation.`);
}

function fillBackgroundChoices(): void {
  for (const entry of BACKGROUNDS) dom.background.add(new Option(entry.label, entry.id));
  dom.background.value = backgroundChoice.value;
}

function applyReducedMotion(on: boolean): void {
  reducedMotion.value = on;
  dom.reduced.checked = on;
  if (stage) {
    stage.avatar.reducedMotion = on;
    stage.room.reducedMotion = on;
  }
  direction.motionChanged();
  petReporter?.tell();
}

const spoken = new SpokenBox(dom.message);
const heardLine = new HeardLine({ box: dom.heardLine, words: dom.heardWords, fallback: dom.message }, () => {
  if (dom.notice.textContent === HELD_FILM_NOTICE) showNotice("");
});

function canSend(): boolean {
  if (config) return true;
  showNotice("ArtyBox has no usable config. See the README.");
  return false;
}

const submit = presence.whenPresent((text: string): void => {
  if (!IS_PET && direction.command(text)) {
    dom.message.value = "";
    return;
  }
  if (!canSend()) return;
  dom.message.value = "";
  together?.personSaid(text);
  void conversation.send(text);
});

const sendHeardLine = presence.whenPresent((): void => {
  const words = heardLine.text;
  if (!words || !canSend()) return;
  dropHeardLine();
  audio.unlock();
  together?.personSaid(words);
  void conversation.send(heardInFilm(words), true);
});

function dropHeardLine(): void {
  handsFree?.skipFilmLine();
  heardLine.clear();
}

function noteHeardLine(): void {
  if (heardLine.text) showNotice(HELD_FILM_NOTICE);
}

function stopReply(reason: "stop" | "exit" | "barge-in"): InterruptRecord | null {
  together?.interrupt();
  if (reason !== "barge-in") dropHeardLine();
  const record = conversation.stop(reason);
  outfitAsk.dismiss();
  direction.halt();
  stage?.avatar.stopSpeechMotion();
  moves.cancel();
  stage?.avatar.stopMove();
  dom.stop.hidden = true;
  if (record && record.failures.length > 0) showNotice(`Stopped, but part of it did not stop cleanly: ${record.failures.join("; ")}`);
  return record;
}

function talkOver(): void {
  const record = stopReply("barge-in");
  if (record) void turns.reportTalkOver(record.spokenText);
}

function showFilmWords(text: string): void {
  spoken.clear();
  heardLine.show(text);
}

function showPushedFilmWords(text: string): void {
  spoken.clear();
  heardLine.showPushed(text);
}

function holdSpeech(text: string, film: boolean): void {
  if (film) {
    showFilmWords(text);
    noteHeardLine();
    return;
  }
  spoken.keep(text);
  showNotice(HELD_SPEECH_NOTICE);
}

function setupComments(): Together {
  return setupTogether({
    toggle: dom.together,
    request: (messages, signal) => sendQuietly(messages, signal, []),
    ready: () => config !== null && presence.inRoom,
    busy: () => conversation.isBusy(),
    personSpeaking: () => dom.ptt.dataset.active === "true" || dom.handsFree.dataset.state === "hearing",
    say: (text, cues) => {
      turns.forget();
      return conversation.say(text, cues);
    },
    isSaying: () => conversation.isSayingAside(),
    hush: () => {
      conversation.stop("stop");
      dom.stop.hidden = true;
    },
    characterSpeaking: () => document.body.dataset.state === "speaking" && !audio.isMuted(),
    unlockAudio: () => audio.unlock(),
    showNotice,
    onFailed: (message) => {
      showNotice(`No comment: ${config?.plain ? plainWording(message) : message}`);
      void light.check();
    },
    onFilmPaused: () => {
      if (dom.ptt.dataset.active !== "true") dropHeardLine();
    },
    onFilmClosed: dropHeardLine,
    onPanel: (open) => direction.stayBesideFilm(open),
  });
}

function setupVoiceSwitch(): void {
  handsFree = setupHandsFree({
    button: dom.handsFree,
    note: dom.handsFreeNote,
    unlockAudio: () => audio.unlock(),
    isReplying: () => conversation.isBusy() && document.body.dataset.state === "speaking",
    replyText: () => speech.fullText(),
    talkOver,
    send: (text) => spoken.send(text, submit),
    hold: holdSpeech,
    filmAudible: () => together?.filmAudible() ?? false,
    onTranscript: (text, film) => (film ? showFilmWords(text) : spoken.show(text)),
    onMuted: (muted) => {
      if (muted) light.health.setMic("muted");
      else if (light.health.micProblem() === "muted") light.health.setMic(null);
    },
    onSwitch: (on) => {
      petReporter?.tell();
      if (on) cancelHold();
      dom.ptt.disabled = on;
      if (on) return;
      spoken.settle();
      noteHeardLine();
      if (light.health.micProblem() === "muted") light.health.setMic(null);
    },
    onWorking: () => {
      light.health.setMic(null);
      warnThatHidingLosesTheChat();
    },
    onProblem: (problem) => {
      light.health.setMic(problem);
      showNotice(`Hands-free is off. ${micTrouble(problem).what} The status light says what to do.`);
    },
  });
}

function capturePointer(target: Element, pointerId: number): void {
  try {
    target.setPointerCapture(pointerId);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  }
}

function setupPushToTalk(): () => void {
  const Recognition = recognitionConstructor();
  if (!Recognition) return () => undefined;
  dom.ptt.hidden = false;
  let filmHold: FilmHold | null = null;
  const releaseFilm = (): boolean => {
    const held = filmHold;
    filmHold = null;
    if (!held) return false;
    const audible = held.wasAudible();
    held.release();
    return audible;
  };
  const talk = new PushToTalk(Recognition, {
    onWorking: warnThatHidingLosesTheChat,
    onTranscript: (text) => {
      light.health.setMic(null);
      if (filmHold?.wasAudible()) showPushedFilmWords(text);
      else spoken.show(text);
    },
    onEnd: (finalText) => {
      dom.ptt.dataset.active = "false";
      const filmAudible = releaseFilm();
      if (!finalText) return spoken.clear();
      if (!filmAudible) return spoken.send(finalText, submit);
      showPushedFilmWords(finalText);
      noteHeardLine();
    },
    onError: (message, code) => {
      showNotice(message);
      const problem = recognitionProblem(code);
      if (problem) light.health.setMic(problem);
    },
  });
  const hold = new HoldTracker();
  const begin = presence.whenPresent((source: string | number): void => {
    if (hold.press(source) !== "start") return;
    audio.unlock();
    stopReply("barge-in");
    dom.ptt.dataset.active = "true";
    if (!filmHold) {
      heardLine.startPush();
      filmHold = together?.holdFilm() ?? null;
    }
    talk.start();
  });
  const end = (source: string | number): void => {
    if (hold.release(source) === "end") talk.stop();
  };
  const abandon = (): void => {
    if (!abandonHold(hold, talk)) return;
    dom.ptt.dataset.active = "false";
    spoken.settle();
    if (releaseFilm()) noteHeardLine();
  };
  dom.ptt.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    capturePointer(dom.ptt, event.pointerId);
    begin(event.pointerId);
  });
  dom.ptt.addEventListener("pointerup", (event) => end(event.pointerId));
  dom.ptt.addEventListener("pointercancel", abandon);
  dom.ptt.addEventListener("lostpointercapture", abandon);
  dom.ptt.addEventListener("contextmenu", (event) => event.preventDefault());
  dom.ptt.addEventListener("keydown", (event) => {
    if ((event.key === " " || event.key === "Enter") && !event.repeat) begin(KEYBOARD_HOLD);
  });
  dom.ptt.addEventListener("keyup", (event) => {
    if (event.key === " " || event.key === "Enter") end(KEYBOARD_HOLD);
  });
  const cancelAll = (): void => {
    hold.cancel();
    talk.cancel();
    spoken.settle();
    releaseFilm();
  };
  window.addEventListener("pagehide", cancelAll);
  dom.exit.addEventListener("click", cancelAll);
  return () => {
    cancelAll();
    dom.ptt.dataset.active = "false";
  };
}

function quietDown(): void {
  mixed.leave();
  streamOutput.switchOff();
  streamOutput.closePanel();
  moves.closePanel();
  petSettings?.close();
  memory.closePanel();
  together?.close();
  handsFree?.off();
  stopReply("exit");
  presence.leave();
  audio.stop();
  stopLoops();
}

function leaveRoom(): void {
  quietDown();
  dom.exited.hidden = false;
  dom.reenter.focus();
}

function enterRoom(): void {
  presence.enter();
  dom.exited.hidden = true;
  showCaption(dom.captions, "");
  lastSpoken = "";
  setState("listening");
  startLoops();
  dom.message.focus();
}

function sendChatAway(): void {
  isChatAway = true;
  isDraftSent = false;
  cancelHold();
  addons?.leaveRoom();
  quietDown();
  dom.exited.hidden = true;
  petSettings?.showAway(true);
}

function takeDraft(): Pick<MovedChat, "draft" | "isDraftCut"> {
  const typed = dom.message.value;
  dom.message.value = "";
  return { draft: typed.slice(0, MAX_MOVED_DRAFT), isDraftCut: typed.length > MAX_MOVED_DRAFT };
}

function putBackDraft({ draft, isDraftCut }: MovedChat): void {
  if (dom.message.value) return;
  dom.message.value = draft;
  if (isDraftCut) showNotice(DRAFT_CUT);
}

function sendTyped(): void {
  submit(dom.message.value);
  if (dom.message.value) return;
  isDraftSent = true;
  petReporter?.tell();
}

function takeChat(): MovedChat {
  if (isChatAway) {
    if (!lastTakenChat) throw new Error(CHAT_NOT_HERE);
    return lastTakenChat;
  }
  if (memory.holdsUnsaved()) {
    showNotice(MEMORY_UNSAVED);
    throw new Error(MEMORY_UNSAVED);
  }
  const listens = handsFree?.isOn() ?? false;
  sendChatAway();
  lastTakenChat = { messages: [...conversation.history], listens, isMuted: audio.isMuted(), model: config?.model ?? "", key: shellSession?.unkeptKey() ?? null, ...takeDraft() };
  return lastTakenChat;
}

function useMovedModel(): boolean {
  if (!config || !movedModel || movedModel === config.model) return false;
  config.model = movedModel;
  dom.aiModel.value = movedModel;
  showAssistantName(movedModel);
  return true;
}

function useMovedKey(key: string | null): void {
  if (key === null) return;
  shellSession?.takeUnkeptKey(key);
  useKey(key);
}

async function takeUpChat(chat: MovedChat, isShown: boolean): Promise<void> {
  timesTakenUp += 1;
  const turn = timesTakenUp;
  lastTakenChat = null;
  resetModelConversation();
  conversation.history.push(...chat.messages);
  useMovedKey(chat.key);
  movedModel = chat.model;
  useMovedModel();
  putBackDraft(chat);
  setMuted(chat.isMuted);
  isChatAway = false;
  petSettings?.showAway(false);
  enterRoom();
  if (IS_PET) movedReply.show(chat.messages.filter(({ role }) => role === "assistant").at(-1)?.content ?? "");
  audio.unlock();
  if (!chat.listens || !isShown) return;
  const isPageShown = await untilShown(document);
  if (isChatAway) return;
  const isListening = isPageShown && (await handsFree?.on());
  if (isListening || isChatAway || !IS_PET) return;
  const problem = light.health.micProblem();
  if (turn !== timesTakenUp) {
    if (!problem) showNotice(MICROPHONE_TOO_SLOW);
    return;
  }
  takeChat();
  throw new Error(problem ? micTrouble(problem).what : PET_CANNOT_LISTEN);
}

function setMuted(muted: boolean): void {
  audio.setMuted(muted);
  if (muted) {
    handsFree?.off();
    conversation.silence();
  } else audio.unlock();
  dom.mute.setAttribute("aria-pressed", String(muted));
}

function changeOrbit(change: (state: OrbitState) => OrbitState): void {
  const active = ensureStage();
  if (!active) return;
  direction.cameraTouched();
  active.room.setOrbit(change(active.room.orbitState()));
  showCameraMode(active.room);
}

const KEYBOARD_HOLD = "keyboard";

const KEY_ORBIT_CHANGES: Record<string, (state: OrbitState) => OrbitState> = {
  ArrowLeft: (state) => rotateByStep(state, -1),
  ArrowRight: (state) => rotateByStep(state, 1),
  ArrowUp: (state) => zoomByStep(state, -1),
  ArrowDown: (state) => zoomByStep(state, 1),
  "+": (state) => zoomByStep(state, -1),
  "-": (state) => zoomByStep(state, 1),
};

function wireCameraGestures(): void {
  const gestures = new GestureTracker(
    () => stage?.room.orbitState() ?? initialOrbit(),
    () => window.innerHeight,
  );
  const apply = (next: OrbitState | null): void => {
    if (next) changeOrbit(() => next);
  };
  dom.canvas.addEventListener("pointerdown", (event) => {
    capturePointer(dom.canvas, event.pointerId);
    gestures.down(event.pointerId, event.clientX, event.clientY);
  });
  dom.canvas.addEventListener("pointermove", (event) => apply(gestures.move(event.pointerId, event.clientX, event.clientY)));
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    dom.canvas.addEventListener(type, (event) => gestures.up(event.pointerId));
  }
  dom.canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      direction.cameraTouched();
      apply(gestures.wheel(event.deltaY, event.deltaMode));
    },
    { passive: false },
  );
  dom.zoomIn.addEventListener("click", () => changeOrbit((state) => zoomByStep(state, -1)));
  dom.zoomOut.addEventListener("click", () => changeOrbit((state) => zoomByStep(state, 1)));
  dom.turnLeft.addEventListener("click", () => changeOrbit((state) => rotateByStep(state, -1)));
  dom.turnRight.addEventListener("click", () => changeOrbit((state) => rotateByStep(state, 1)));
  dom.viewReset.addEventListener("click", () => changeOrbit(() => initialOrbit()));
  element("camera-controls").addEventListener("keydown", (event) => {
    const change = KEY_ORBIT_CHANGES[event.key];
    if (!change) return;
    event.preventDefault();
    changeOrbit(change);
  });
}

function wireControls(): void {
  wireCameraGestures();
  wireTouch({
    canvas: dom.canvas,
    keys: element("touch-keys"),
    announcer: element("touch-announcer"),
    stage: () => stage,
    allowed: () => mayTouch({ inRoom: presence.inRoom, photoActive: photo.active, portraitOnly: portraitOnly.value, mixedReality: mixed.active }),
  });
  watchOffline(window, activity, () => config?.baseUrl);
  bindScenery(element<HTMLSelectElement>("scenery"), localStorage, (choice) => stage?.room.setScenery(choice));
  dom.composer.addEventListener("submit", (event) => {
    event.preventDefault();
    if (presence.inRoom) audio.unlock();
    sendTyped();
  });
  dom.stop.addEventListener("click", presence.whenPresent(() => stopReply("stop")));
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !presence.inRoom) return;
    if (!photo.leave()) stopReply("stop");
  });
  dom.heardSend.addEventListener("click", sendHeardLine);
  dom.heardDrop.addEventListener("click", dropHeardLine);
  dom.exit.addEventListener("click", leaveRoom);
  dom.reenter.addEventListener("click", enterRoom);
  dom.mute.addEventListener("click", () => setMuted(!audio.isMuted()));
  dom.camera.addEventListener("click", () => {
    const active = ensureStage();
    if (!active) return;
    const next = active.room.mode() === "close" ? "full" : "close";
    direction.cameraTouched();
    active.room.setCameraMode(next);
    showCameraMode(active.room);
  });
  dom.toolsToggle.addEventListener("click", () => {
    const open = dom.header.dataset.menu !== "open";
    dom.header.dataset.menu = open ? "open" : "closed";
    dom.toolsToggle.setAttribute("aria-expanded", String(open));
    if (!open) return;
    continuing.menuOpened();
    memory.lookAgain();
    void fillModelChoices();
  });
  dom.reduced.addEventListener("change", () => setReducedMotion(dom.reduced.checked));
  dom.portraitMode.addEventListener("change", () => setPortraitMode(dom.portraitMode.checked));
  dom.bodyMotion.addEventListener("change", () => setBodyMotion(dom.bodyMotion.value));
  dom.faceGuess.addEventListener("change", () => setFaceGuess(dom.faceGuess.checked));
  dom.aiModel.addEventListener("change", selectAiModel);
  dom.background.addEventListener("change", () => setBackground(parseBackground(dom.background.value)));
  dom.file.addEventListener("change", () => {
    const chosen = dom.file.files?.[0];
    dom.file.value = "";
    if (!chosen) return;
    const problem = vrmFileProblem(chosen, OWN_AVATARS.maxBytes);
    if (problem) {
      showNotice(problem);
      return;
    }
    if (portraitOnly.value) setPortraitMode(false);
    void loadModel(chosen, null, OWN_AVATARS.model);
  });
  dom.character.addEventListener("change", () => {
    if (portraitOnly.value) setPortraitMode(false);
    if (config) void loadModel(config.vrmUrl, null, OWN_AVATARS.model, dom.character.value);
  });
  dom.loadVrm.addEventListener("click", () => dom.file.click());
  wireRoomView(
    { enter: element<HTMLButtonElement>("room-view"), secureNote: element("room-secure"), controls: element("room-controls"), body: document.body },
    mixed,
    document,
    window,
  );
  const browser = new AddonBrowser(
    {
      toggle: dom.addonsToggle,
      close: dom.addonsClose,
      panel: dom.addonsPanel,
      choose: dom.addonsChoose,
      reopen: dom.addonsReopen,
      forget: dom.addonsForget,
      saveSetup: dom.setupSave,
      loadSetup: dom.setupLoad,
      setupFile: dom.setupFile,
      setupNote: dom.setupNote,
      status: dom.addonsStatus,
      served: dom.addonsServed,
      list: dom.addonsList,
    },
    {
      loadAvatar: (file, rules) => {
        if (portraitOnly.value) setPortraitMode(false);
        return loadModel(file, rules);
      },
      avatar: () => stage?.avatar ?? null,
      background: () => backgroundChoice.value,
      setBackground,
      orbit: () => stage?.room.orbitState() ?? initialOrbit(),
      setOrbit: (orbit) => changeOrbit(() => orbit),
      watchCharacter: (changed) => {
        characterChanged = changed;
      },
      chosenChange: (target) => chosenChange(localStorage, target),
      wardrobeChanged: () => moves.refreshChanges(),
      server: async () => {
        await serverGate.wait(SERVER_CHECK_WAIT_MS);
        return config?.plain ? null : config;
      },
    },
    window,
    { nativeApp: AUTH_MODE === "native" },
  );
  addons = browser;
  dom.toolsToggle.addEventListener("click", () => {
    if (dom.header.dataset.menu !== "open") {
      browser.close();
      streamOutput.closePanel();
      moves.closePanel();
      petSettings?.close();
      memory.closePanel();
    }
  });
  dom.exit.addEventListener("click", () => browser.leaveRoom());
  dom.connection.addEventListener("click", () => void changeConnection());
  window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", (event) => {
    if (localStorage.getItem(REDUCED_MOTION_KEY) === null) applyReducedMotion(event.matches);
  });
  const resizeStage = (): void => stage?.room.resize();
  window.addEventListener("resize", resizeStage);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stage?.avatar.finishChange();
  });
  followViewport(window.visualViewport, resizeStage);
  window.addEventListener("pagehide", () => conversation.stop("exit"));
  window.addEventListener("storage", ({ key }) => {
    if (key === null || key === ARTY_APP_SETTINGS_KEY) memory.connectionChanged();
  });
}

type ConnectionEdit = "saved" | "forgotten" | "cancelled";

function useKey(apiKey: string): void {
  if (config) config = { ...config, apiKey };
  jobHelper?.connectionChanged();
  memory.connectionChanged();
  addons?.connectionChanged();
}

function promptForKey(): boolean {
  const entered = ask(API_KEY_PROMPT);
  if (entered === null) {
    handsFree?.off();
    return false;
  }
  const apiKey = entered.trim();
  saveKey(sessionKeys, apiKey);
  useKey(apiKey);
  void light.check();
  return true;
}

function askServerChoice(): { server: ReturnType<typeof parseServerSetting>; model: string } {
  const current = readServerChoice(localStorage);
  const server = ask(SERVER_PROMPT, current.server);
  const model = ask(MODEL_PROMPT, current.model);
  return { server: server === null ? current.server : parseServerSetting(server.trim().toLowerCase()), model: model === null ? current.model : model.trim() };
}

function editConnection(): ConnectionEdit {
  const current = localStorage.getItem(STORED_BASE_URL_KEY) ?? config?.baseUrl ?? "";
  const entered = ask(current ? BASE_URL_PROMPT_EDIT : BASE_URL_PROMPT, current);
  if (entered === null) return "cancelled";
  const baseUrl = entered.trim();
  if (!baseUrl) {
    forgetConnection(localStorage, sessionKeys);
    return "forgotten";
  }
  const typedKey = ask(API_KEY_PROMPT);
  const apiKey = typedKey === null ? keyToKeepWhenAddressChanges(current, baseUrl, sessionKeys.getItem(STORED_API_KEY_KEY)) : typedKey.trim();
  saveConnection(localStorage, sessionKeys, { baseUrl, apiKey });
  return "saved";
}

async function readConfig(): Promise<RoomConfig> {
  if (AUTH_MODE === "native") {
    return nativeConfig(window.location.origin, nativeBridge(window as unknown as Record<string, unknown>), import.meta.env.VITE_ARTY_MODEL);
  }
  if (HOSTED) return hostedConfig(window.location.origin, sessionKeys, import.meta.env.VITE_ARTY_MODEL);
  const found = await loadConfig(publicEnv, (url) => fetch(url), readStoredConnection(localStorage, sessionKeys));
  return shellSession ? shellSession.open(found) : found;
}

function canFixByAsking(error: unknown): boolean {
  if (error instanceof MissingBaseUrlError) return true;
  if (error instanceof ServerNotAllowedError) return false;
  return error instanceof ConfigError && localStorage.getItem(STORED_BASE_URL_KEY) !== null;
}

async function readConfigOrAsk(): Promise<RoomConfig> {
  try {
    return await readConfig();
  } catch (error) {
    if (!canFixByAsking(error) || editConnection() !== "saved") throw error;
    return readConfig();
  }
}

let connectVersion = 0;

function showConnected(active: RoomConfig, models: BrainModel[] | null): void {
  dom.aiModel.replaceChildren(new Option(active.model || assistantName(active), active.model));
  showAssistantName(assistantName(active));
  const notices = [active.plain ? PLAIN_NOTICE : null, active.plain && !active.model ? NO_MODEL_NOTICE : null, insecureKeyWarning(active)];
  if (notices.some((notice) => notice !== null)) showConnectionNotice(...notices);
  if (active.plain && dom.captions.textContent === GREETING) showCaption(dom.captions, PLAIN_GREETING);
  void fillModelChoices(models);
}

async function settleServerKind(base: RoomConfig, version: number): Promise<void> {
  try {
    const adapted = await adaptToServer(base);
    if (version !== connectVersion || !config) return;
    config = { ...adapted.config, apiKey: config.apiKey };
    const isModelMoved = useMovedModel();
    showConnected(config, adapted.models);
    if (isModelMoved) showAssistantName(config.model);
  } catch (error) {
    if (version !== connectVersion) return;
    showConnectionNotice(`Server check failed: ${(error as Error).message}`);
    void fillModelChoices();
  }
}

async function connect(): Promise<void> {
  showNotice("");
  const version = ++connectVersion;
  movedModel = "";
  try {
    if (config) resetModelConversation();
    config = null;
    modelListVersion += 1;
    modelSelection = null;
    dom.aiModel.disabled = true;
    const base = await readConfigOrAsk();
    config = base;
    light.health.setVoice("ok");
    const keyMissing = needsKeyPrompt(base, localStorage, sessionKeys) || (HOSTED && base.apiKey === "");
    if (keyMissing && mayPromptForKey(AUTH_MODE)) promptForKey();
    dom.aiModel.replaceChildren(new Option(config.model, config.model));
    showAssistantName("Arty");
    const warning = insecureKeyWarning(config);
    if (warning) showConnectionNotice(warning);
    serverGate.hold(settleServerKind(config, version).then(() => void light.check()));
  } catch (error) {
    if (error instanceof ServerNotAllowedError) localStorage.removeItem(STORED_BASE_URL_KEY);
    showNotice(error instanceof ConfigError ? error.message : `Config failed: ${(error as Error).message}`);
    void light.check();
  }
  jobHelper?.connectionChanged();
  memory.connectionChanged();
  addons?.connectionChanged();
}

async function changeConnection(): Promise<void> {
  const outcome = editConnection();
  if (outcome === "cancelled") return;
  memory.closePanel();
  if (outcome === "forgotten") {
    handsFree?.off();
    resetModelConversation();
    config = null;
    modelSelection = null;
    dom.aiModel.disabled = true;
    showNotice(FORGOTTEN_NOTICE);
    jobHelper?.connectionChanged();
    memory.connectionChanged();
    addons?.connectionChanged();
    void light.check();
    return;
  }
  saveServerChoice(localStorage, askServerChoice());
  await connect();
  await showMissingCharacter();
}

async function showMissingCharacter(): Promise<void> {
  if (portraitOnly.value || !config || stage?.avatar.hasModel || stage?.avatar.isLoading) return;
  await loadModel(config.vrmUrl, null, OWN_AVATARS.model);
}

const petParts = [dom.health, dom.healthPanel, dom.handsFree, dom.captions, dom.notice, dom.composer];
const petReporter =
  PET_BRIDGE && IS_PET
    ? new PetReporter(PET_BRIDGE, () => ({
        isTalking: presence.inRoom && (document.body.dataset.state !== "listening" || dom.handsFree.dataset.state === "hearing"),
        isMotionReduced: reducedMotion.value,
        isDraftSent,
        solid: solidBoxes(petParts),
      }))
    : null;

function becomeThePet(): void {
  document.body.dataset.view = "pet";
  PET_BRIDGE?.onLook((look) => {
    const wasNapping = isNapping();
    petBody.look = look;
    if (wasNapping && !isNapping()) startLoops();
    for (const picture of [dom.canvas, dom.portrait]) picture.style.opacity = String(look.opacity);
  });
  const layout = new ResizeObserver(() => {
    movedReply.fit();
    petReporter?.tell();
  });
  for (const part of petParts) layout.observe(part);
}

async function setupPet(): Promise<void> {
  if (!PET_BRIDGE) return;
  connectChat(PET_BRIDGE, {
    take: takeChat,
    give: takeUpChat,
    carryOn: () => {
      if (lastTakenChat) void takeUpChat(lastTakenChat, !document.hidden);
    },
  });
  if (IS_PET) becomeThePet();
  else {
    petSettings = await setupPetSettings(PET_BRIDGE, {
      toggle: element<HTMLButtonElement>("pet-toggle"),
      panel: element("pet-panel"),
      choices: element("pet-choices"),
      switches: {
        isOpen: element<HTMLInputElement>("pet-open"),
        walks: element<HTMLInputElement>("pet-walks"),
        naps: element<HTMLInputElement>("pet-naps"),
        letsClicksThrough: element<HTMLInputElement>("pet-clicks"),
        fades: element<HTMLInputElement>("pet-fades"),
      },
      size: element<HTMLSelectElement>("pet-size"),
      limits: element("pet-limits"),
      problem: element("pet-problem"),
      away: element("pet-away"),
      awayChoices: element("pet-away-choices"),
      comeBack: element<HTMLButtonElement>("pet-return"),
    });
  }
  if (!(await PET_BRIDGE.isChatHere())) sendChatAway();
}

async function boot(): Promise<void> {
  if (HOSTED) {
    seedSession(window.location, localStorage, sessionKeys, (cleanUrl) => window.history.replaceState(null, "", cleanUrl));
    dom.connection.hidden = true;
  }
  fillBackgroundChoices();
  wireControls();
  cancelHold = setupPushToTalk();
  setupVoiceSwitch();
  together = setupComments();
  jobHelper = setupJobHelper({ config: () => config, settled: () => serverGate.wait(SERVER_CHECK_WAIT_MS), inRoom: () => presence.inRoom, announced: (news) => mixed.say(news), drawing: helperDrawing });
  void offerRoomView(window, { enter: element<HTMLButtonElement>("room-view"), secureNote: element("room-secure") });
  dom.reduced.checked = reducedMotion.value;
  dom.bodyMotion.value = parseBodyMotion(localStorage.getItem(BODY_MOTION_KEY));
  dom.faceGuess.checked = storedFlag(FACE_GUESS_KEY, true);
  conversation.cues.guessesFromWords = dom.faceGuess.checked;
  showCaption(dom.captions, GREETING);
  announce([GREETING]);
  await setupPet();
  await connect();
  void PET_BRIDGE?.ready();
  continuing.announce();
  setPortraitMode(portraitOnly.value);
  if (!portraitOnly.value && config) await loadModel(config.vrmUrl, null, OWN_AVATARS.model);
  document.body.dataset.ready = "true";
}

void boot();
