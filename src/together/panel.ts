import type { Avatar } from "../avatar";
import type { Room } from "../room";
import { parseFrequency, type CommentaryDeps } from "./commentary";
import { listenToPlayer } from "./listen";
import { FACE_PLAYER_BELOW, FACE_PLAYER_BESIDE, PersonGlance } from "./motion";
import { Watch, type FilmHold } from "./watch";

export const FREQUENCY_KEY = "artybox.together-comments";
const TICK_MS = 250;
const TURN_EASE = 4;
const BESIDE_QUERY = "(min-width: 601px)";
const BESIDE_SHARE = 0.46;
const BELOW_SHARE = 0.32;
const SUBTITLE_NAME = /\.(vtt|srt)$/i;
const NOT_MEDIA_NOTICE = "That is not a video or audio file this browser knows.";
const CANNOT_PLAY_NOTICE = "This browser cannot play that file.";
const NO_CUES_NOTICE = "No subtitle lines were found in that file.";
const DROPPED_NOTICE = "No quiet moment in time, so that comment was dropped.";
const BUSY_NOTICE = "Wait until the talking has stopped, then ask again.";
const UNREADY_NOTICE = "Open a file and set up the connection first.";

const PANEL_HTML = `
  <div class="together-head">
    <span class="together-title">Together</span>
    <button type="button" data-part="close">Close</button>
  </div>
  <p class="together-note">The file stays on this device. A comment sends only its title (no folders or extension), the position and at most the last two subtitle lines. Your messages, the picture and the sound are never sent with it.</p>
  <video data-part="player" controls playsinline preload="metadata" disableremoteplayback></video>
  <div class="together-actions">
    <button type="button" data-part="choose">Open video or music</button>
    <button type="button" data-part="subtitles">Add subtitles</button>
    <label class="check">Comments <select data-part="frequency">
      <option value="off">Off</option>
      <option value="rarely">Rarely</option>
      <option value="sometimes">Sometimes</option>
      <option value="often">Often</option>
    </select></label>
    <button type="button" data-part="now">Say something now</button>
  </div>
  <p class="together-status" data-part="status" role="status">Choose a file or drop one here.</p>
  <input type="file" data-part="media-file" accept="video/*,audio/*,.mkv" hidden />
  <input type="file" data-part="subtitle-file" accept=".vtt,.srt" hidden />
`;

export interface TogetherOptions extends Omit<CommentaryDeps, "onDropped" | "onFailed" | "now" | "random"> {
  toggle: HTMLButtonElement;
  characterSpeaking(): boolean;
  unlockAudio(): void;
  showNotice(message: string): void;
  onFailed(message: string): void;
  onFilmPaused(): void;
  onFilmClosed(): void;
  onPanel(open: boolean): void;
}

export interface Together {
  filmAudible(): boolean;
  holdFilm(): FilmHold;
  personSaid(text: string): void;
  interrupt(): void;
  followSpeech(): void;
  animate(avatar: Avatar, room: Room, deltaSeconds: number, reducedMotion: boolean): void;
  close(): void;
}

export function setupTogether(options: TogetherOptions): Together {
  const panel = document.createElement("section");
  panel.id = "together";
  panel.className = "together";
  panel.setAttribute("aria-label", "Together");
  panel.hidden = true;
  panel.innerHTML = PANEL_HTML;
  document.body.append(panel);
  const bar = document.querySelector("header")!;
  new ResizeObserver(() => panel.style.setProperty("--together-top", `${Math.ceil(bar.getBoundingClientRect().bottom)}px`)).observe(bar);
  const part = <T extends HTMLElement>(name: string): T => panel.querySelector<T>(`[data-part="${name}"]`)!;
  const player = part<HTMLVideoElement>("player");
  const status = part("status");
  const frequency = part<HTMLSelectElement>("frequency");
  const mediaFile = part<HTMLInputElement>("media-file");
  const subtitleFile = part<HTMLInputElement>("subtitle-file");
  const beside = window.matchMedia(BESIDE_QUERY);
  const glance = new PersonGlance(Math.random);
  let timer = 0;
  let settledAvatar = true;
  let turned = 0;
  let swayed = 0;

  const watch = new Watch({
    ...options,
    ready: () => !document.hidden && options.ready(),
    characterSpeaking: () => !document.hidden && options.characterSpeaking(),
    player,
    say: (text, cues) => {
      status.textContent = "";
      return options.say(text, cues);
    },
    onFailed: (message) => {
      status.textContent = "";
      options.onFailed(message);
    },
    links: URL,
    listen: () => listenToPlayer(player),
    now: () => performance.now(),
    random: Math.random,
    onDropped: (askedByPerson) => {
      if (askedByPerson) status.textContent = DROPPED_NOTICE;
    },
  });

  function openPanel(): void {
    panel.hidden = false;
    document.body.dataset.together = "open";
    options.toggle.setAttribute("aria-expanded", "true");
    options.onPanel(true);
    window.clearInterval(timer);
    timer = window.setInterval(() => watch.tick(), TICK_MS);
  }

  function close(): void {
    window.clearInterval(timer);
    watch.close();
    options.onFilmClosed();
    panel.hidden = true;
    options.onPanel(false);
    delete document.body.dataset.together;
    options.toggle.setAttribute("aria-expanded", "false");
    status.textContent = "Choose a file or drop one here.";
  }

  async function addSubtitles(file: File): Promise<void> {
    if (!watch.isOpen()) {
      status.textContent = "Open the video or music first, then add its subtitles.";
      return;
    }
    const count = await watch.addSubtitles(file);
    status.textContent = count > 0 ? `${count} subtitle lines added from ${file.name}.` : NO_CUES_NOTICE;
  }

  function take(files: FileList | null): void {
    const chosen = [...(files ?? [])];
    const media = chosen.find((file) => !SUBTITLE_NAME.test(file.name));
    const subtitles = chosen.find((file) => SUBTITLE_NAME.test(file.name));
    if (media) {
      options.unlockAudio();
      if (!watch.load(media)) {
        status.textContent = NOT_MEDIA_NOTICE;
        return;
      }
      options.onFilmClosed();
      status.textContent = media.name;
    }
    if (subtitles) void addSubtitles(subtitles).catch((error: Error) => options.showNotice(`Could not read the subtitles: ${error.message}`));
  }

  function wireFileInput(input: HTMLInputElement, button: string): void {
    part(button).addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      take(input.files);
      input.value = "";
    });
  }

  options.toggle.addEventListener("click", () => (panel.hidden ? openPanel() : close()));
  part("close").addEventListener("click", close);
  wireFileInput(mediaFile, "choose");
  wireFileInput(subtitleFile, "subtitles");
  for (const type of ["dragover", "drop"] as const) {
    window.addEventListener(type, (event) => {
      if (panel.hidden || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (type === "drop") take(event.dataTransfer.files);
    });
  }
  frequency.value = parseFrequency(localStorage.getItem(FREQUENCY_KEY));
  watch.setFrequency(parseFrequency(frequency.value));
  frequency.addEventListener("change", () => {
    localStorage.setItem(FREQUENCY_KEY, frequency.value);
    watch.setFrequency(parseFrequency(frequency.value));
  });
  part("now").addEventListener("click", () => {
    options.unlockAudio();
    const outcome = watch.askNow();
    if (outcome === "asked") status.textContent = "Thinking of something to say.";
    else status.textContent = outcome === "busy" ? BUSY_NOTICE : UNREADY_NOTICE;
  });
  player.addEventListener("pause", () => {
    watch.noteStopped();
    if (watch.isWaitingToSpeak()) status.textContent = "";
    watch.interrupt();
    options.onFilmPaused();
  });
  player.addEventListener("seeking", () => watch.interrupt());
  player.addEventListener("play", () => watch.noteStarted());
  player.addEventListener("volumechange", () => watch.noteSound());
  player.addEventListener("playing", () => watch.startListening());
  player.addEventListener("error", () => {
    if (watch.isOpen()) status.textContent = CANNOT_PLAY_NOTICE;
  });
  window.addEventListener("pagehide", close);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    if (watch.isWaitingToSpeak()) status.textContent = "";
    watch.hide();
  });

  function animate(avatar: Avatar, room: Room, deltaSeconds: number, reducedMotion: boolean): void {
    const open = !panel.hidden;
    if (!open && settledAvatar) return;
    const share = open ? (beside.matches ? BESIDE_SHARE : BELOW_SHARE) : 0;
    room.setViewInset(beside.matches ? share : 0, beside.matches ? 0 : share);
    const turn = open ? (beside.matches ? FACE_PLAYER_BESIDE : FACE_PLAYER_BELOW) : 0;
    if (avatar.bodyHeld) {
      avatar.lookYaw = 0;
      return;
    }
    const blend = open && !reducedMotion ? 1 - Math.exp(-TURN_EASE * deltaSeconds) : 1;
    const nextTurn = turned + (turn - turned) * blend;
    const nextSway = open ? watch.swayAngle(deltaSeconds, reducedMotion) : 0;
    avatar.root.rotation.y += nextTurn - turned;
    avatar.root.rotation.z += nextSway - swayed;
    turned = nextTurn;
    swayed = nextSway;
    avatar.lookYaw = open ? glance.step(deltaSeconds, turn, reducedMotion) : 0;
    settledAvatar = !open;
  }

  return {
    filmAudible: () => watch.filmAudible(),
    holdFilm: () => watch.holdFilm((error) => options.showNotice(`Could not resume the file: ${error.message}`)),
    personSaid: (text) => watch.personSaid(text),
    interrupt: () => watch.interrupt(),
    followSpeech: () => watch.followSpeech(),
    animate,
    close,
  };
}
