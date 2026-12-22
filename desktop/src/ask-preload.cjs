const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ArtyBoxAsk", {
  question: () => ipcRenderer.invoke("ask:question"),
  shown: () => ipcRenderer.invoke("ask:shown"),
  answer: (given) => ipcRenderer.invoke("ask:answer", given),
});
