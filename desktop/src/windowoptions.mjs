const ROOM_COLOUR = "#05060f";

export function lockedOptions(look, preload) {
  return {
    backgroundColor: ROOM_COLOUR,
    ...look,
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      disableBlinkFeatures: "FileSystemAccessLocal",
    },
  };
}
