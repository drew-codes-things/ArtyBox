const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ArtyBoxShell", {
  ask: (message, initial) => ipcRenderer.sendSync("shell:ask", message, initial),
  openServer: (address) => ipcRenderer.invoke("shell:open-server", address),
  saveKey: (address, key) => ipcRenderer.invoke("shell:save-key", address, key),
});

function trackMicrophone(report) {
  const { apply } = Reflect;
  const { then } = Promise.prototype;
  const { addEventListener } = EventTarget.prototype;
  const { getUserMedia } = MediaDevices.prototype;
  const { getAudioTracks, clone: cloneStream } = MediaStream.prototype;
  const { stop: stopTrack, clone: cloneTrack } = MediaStreamTrack.prototype;
  const readState = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, "readyState").get;
  const readKind = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, "kind").get;
  const Speech = window.webkitSpeechRecognition;
  let held = null;

  const recount = () => {
    let live = null;
    let entry = held;
    while (entry !== null) {
      const { next } = entry;
      if (entry.isLive()) {
        entry.next = live;
        live = entry;
      }
      entry = next;
    }
    held = live;
    report(held !== null);
  };

  const holdTrack = (track) => {
    if (apply(readKind, track, []) !== "audio") return;
    held = { __proto__: null, isLive: () => apply(readState, track, []) === "live", end: () => apply(stopTrack, track, []), next: held };
    apply(addEventListener, track, ["ended", recount]);
  };

  const holdStream = (stream) => {
    const tracks = apply(getAudioTracks, stream, []);
    for (let index = 0; index < tracks.length; index += 1) holdTrack(tracks[index]);
    recount();
  };

  MediaDevices.prototype.getUserMedia = function (constraints) {
    const opening = apply(getUserMedia, this, [constraints]);
    apply(then, opening, [holdStream, recount]);
    return opening;
  };
  MediaStream.prototype.clone = function () {
    const copy = apply(cloneStream, this, []);
    holdStream(copy);
    return copy;
  };
  MediaStreamTrack.prototype.clone = function () {
    const copy = apply(cloneTrack, this, []);
    holdTrack(copy);
    recount();
    return copy;
  };
  MediaStreamTrack.prototype.stop = function () {
    apply(stopTrack, this, []);
    recount();
  };
  delete Navigator.prototype.getUserMedia;
  delete Navigator.prototype.webkitGetUserMedia;

  if (Speech) {
    const { start, abort } = Speech.prototype;
    Speech.prototype.start = function (...given) {
      let isLive = true;
      apply(start, this, given);
      const finish = (event) => {
        if (!event.isTrusted) return;
        isLive = false;
        recount();
      };
      apply(addEventListener, this, ["end", finish]);
      held = {
        __proto__: null,
        isLive: () => isLive,
        end: () => {
          isLive = false;
          apply(abort, this, []);
        },
        next: held,
      };
    };
  }

  return () => {
    for (let entry = held; entry !== null; entry = entry.next) entry.end();
    recount();
  };
}

const stopMicrophone = contextBridge.executeInMainWorld({ func: trackMicrophone, args: [(isLive) => ipcRenderer.send("shell:microphone", isLive)] });
ipcRenderer.on("shell:stop-microphone", () => stopMicrophone());
