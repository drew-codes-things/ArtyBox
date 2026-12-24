import { app, powerMonitor, screen } from "electron";
import { connectBridge } from "./bridge.mjs";
import { withinTime } from "./chatmove.mjs";
import { watchFullScreen } from "./fullscreen.mjs";
import { Microphone } from "./microphone.mjs";
import { PageChat } from "./pagechat.mjs";
import { connectFullPage, connectPetPage, petConnection } from "./petbridge.mjs";
import { PetDesk } from "./petdesk.mjs";
import { mainAreaFirst, placePet, petSizeName, resizePet } from "./petplace.mjs";
import { petLimits, petSupport, sessionWindowSystem, unavailableHabits } from "./petrules.mjs";
import { PET_LOOK, PetWindow } from "./petwindow.mjs";
import { petPage } from "./rules.mjs";
import { readPetSettings, savePetSettings } from "./settings.mjs";
import { createShellWindow } from "./window.mjs";

export const PET_SESSION = "pet";
export const STORED_WAIT_MS = 8000;
const PET_LOAD_WAIT_MS = 20000;
const FULL_SCREEN_ANSWER_WAIT_MS = 10000;
const NOT_SAVED = "The pet's settings could not be saved, so they are forgotten when you quit.";
const DISPLAY_CHANGES = ["display-added", "display-removed", "display-metrics-changed"];

const workAreas = () => mainAreaFirst(screen.getPrimaryDisplay(), screen.getAllDisplays());

export function setupPet({ file, preload, connection, full, mayShow, isQuitting, isMuted, onChange, onMicrophone }) {
  const windowSystem = process.platform === "linux" ? sessionWindowSystem(process.env) : undefined;
  const support = petSupport({ platform: process.platform, windowSystem });
  let kept = readPetSettings(file);
  let pet = null;
  let problem = "";
  let hearStored = () => undefined;
  const senses = { mouse: () => screen.getCursorScreenPoint(), idleSeconds: () => powerMonitor.getSystemIdleTime() };

  const read = () => ({
    switches: { isOpen: kept.isOpen, walks: kept.walks, naps: kept.naps, letsClicksThrough: kept.letsClicksThrough, fades: kept.fades },
    size: petSizeName(kept.bounds),
    limits: petLimits(support, pet?.fullScreen.state() ?? "no"),
    unavailable: unavailableHabits(support),
    problem,
  });
  const tell = () => {
    onChange();
    if (!full.window.isDestroyed()) full.window.webContents.send("pet:settings", read());
  };
  const keep = (changes) => {
    kept = { ...kept, ...changes };
    try {
      savePetSettings(file, changes);
    } catch (error) {
      console.error("ArtyBox could not save the pet's settings:", error.code ?? error.message);
      problem = NOT_SAVED;
      tell();
    }
  };

  async function askWhatIsStored() {
    await fullPage.ready();
    const answer = new Promise((resolve) => (hearStored = resolve));
    full.window.webContents.send("pet:look-up-stored");
    return answer;
  }

  async function openPet() {
    const stored = await withinTime(askWhatIsStored, STORED_WAIT_MS, "The full window did not answer in time.");
    const place = placePet(kept.bounds, workAreas());
    const { window, loaded } = createShellWindow({ page: petPage(), preload, look: { ...PET_LOOK, ...place }, partition: PET_SESSION });
    const microphone = new Microphone({
      isShown: () => desk.mayListen("pet") && opened.isShown(),
      onChange: onMicrophone,
      onPageEnded: () => undefined,
      onPageLost: () => void desk.petIsGone(opened),
    });
    microphone.watch(window.webContents);
    const page = new PageChat({ contents: window.webContents, microphone });
    const changed = () => {
      tell();
      void desk.refresh();
    };
    const fullScreen = watchFullScreen({ platform: process.platform, windowSystem, onChange: changed });
    const opened = new PetWindow({ window, page, support, fullScreen, switches: () => kept, savePlace: (bounds) => keep({ bounds }), place, areas: workAreas, senses, mayShow, onChange: changed });
    opened.microphone = microphone;
    window.webContents.setAudioMuted(isMuted());
    connectBridge(window.webContents, petConnection(connection));
    const hear = (report) => {
      opened.hear(report);
      if (report.isDraftSent) desk.draftIsSent();
    };
    connectPetPage(window.webContents, { page, stored, hear });
    window.on("close", (event) => {
      opened.keepPlace();
      if (isQuitting()) return;
      event.preventDefault();
      change({ isOpen: false });
    });
    window.once("closed", () => {
      fullScreen.stop();
      if (pet === opened) pet = null;
      onMicrophone();
    });
    pet = opened;
    try {
      await loaded;
      await withinTime(() => page.ready(), PET_LOAD_WAIT_MS, "Its window did not load in time.");
      await withinTime(() => fullScreen.known, FULL_SCREEN_ANSWER_WAIT_MS, "").catch(() => undefined);
    } catch (error) {
      opened.destroy();
      throw error;
    }
    return opened;
  }

  const fullPage = new PageChat({ contents: full.window.webContents, microphone: full.microphone });
  const desk = new PetDesk({
    full: { handOver: () => fullPage.handOver(), receive: (chat) => fullPage.receive(chat, full.isShown()), recall: () => fullPage.take(), discard: () => fullPage.discard(), given: () => fullPage.given(), carryOn: () => fullPage.carryOn() },
    openPet,
    isWanted: () => kept.isOpen,
    isQuitting,
    setWanted: (isOpen) => {
      keep({ isOpen });
      tell();
    },
    tellProblem: (message) => {
      problem = message;
      tell();
    },
  });

  function change(changes) {
    problem = "";
    const { size, ...switches } = changes;
    keep(switches);
    if (size !== undefined) {
      if (pet === null) keep({ bounds: resizePet(placePet(kept.bounds, workAreas()), size, workAreas()) });
      else pet.resize(size);
    }
    tell();
    void desk.refresh();
    return read();
  }

  connectFullPage(full.window.webContents, { page: fullPage, isChatHere: () => desk.isHere("full"), onReady: () => void desk.refresh(), read, change, hearStored: (stored) => hearStored(stored) });
  for (const name of DISPLAY_CHANGES) screen.on(name, () => pet?.comeBackOnScreen());
  app.once("will-quit", () => pet?.fullScreen.stop());

  return {
    read,
    change,
    mayFullListen: () => desk.mayListen("full"),
    microphoneOf: (contents) => (pet !== null && contents === pet.window.webContents ? pet.microphone : null),
    isListening: () => pet?.microphone.isOn() ?? false,
    setMuted: (muted) => pet?.window.webContents.setAudioMuted(muted),
  };
}
