const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ArtyBoxAsk", {
  question: () => ipcRenderer.invoke("ask:question"),
  answer: (given) => ipcRenderer.invoke("ask:answer", given),
});
