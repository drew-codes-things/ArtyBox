const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ArtyBoxShell", {
  ask: (message, initial) => ipcRenderer.sendSync("shell:ask", message, initial),
  openServer: (address) => ipcRenderer.invoke("shell:open-server", address),
  saveKey: (address, key) => ipcRenderer.invoke("shell:save-key", address, key),
});

function removeOldMicrophoneCalls() {
  delete Navigator.prototype.getUserMedia;
  delete Navigator.prototype.webkitGetUserMedia;
}

contextBridge.executeInMainWorld({ func: removeOldMicrophoneCalls });
