const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ArtyBoxShell", {
  ask: (message, initial) => ipcRenderer.sendSync("shell:ask", message, initial),
  openServer: (address) => ipcRenderer.invoke("shell:open-server", address),
  saveKey: (address, key) => ipcRenderer.invoke("shell:save-key", address, key),
});

const listenTo = (channel) => (listener) => {
  ipcRenderer.on(channel, (_event, value) => listener(value));
};

function takeOverStored() {
  const stored = ipcRenderer.sendSync("pet:read-stored");
  if (stored === null) return;
  localStorage.clear();
  for (const [name, value] of Object.entries(stored)) localStorage.setItem(name, value);
}

if (new URLSearchParams(location.search).get("view") === "pet") takeOverStored();
ipcRenderer.on("pet:look-up-stored", () => void ipcRenderer.invoke("pet:stored", { ...localStorage }));

contextBridge.exposeInMainWorld("ArtyBoxPet", {
  isChatHere: () => ipcRenderer.invoke("pet:is-chat-here"),
  ready: () => ipcRenderer.invoke("pet:ready"),
  answer: (id, result) => ipcRenderer.invoke("pet:answer", id, result),
  report: (report) => ipcRenderer.invoke("pet:report", report),
  read: () => ipcRenderer.invoke("pet:read"),
  change: (name, value) => ipcRenderer.invoke("pet:change", name, value),
  onChat: listenTo("pet:chat"),
  onLook: listenTo("pet:look"),
  onSettings: listenTo("pet:settings"),
});

function removeOldMicrophoneCalls() {
  delete Navigator.prototype.getUserMedia;
  delete Navigator.prototype.webkitGetUserMedia;
}

contextBridge.executeInMainWorld({ func: removeOldMicrophoneCalls });
