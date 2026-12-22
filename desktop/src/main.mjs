import { app } from "electron";
import { fileURLToPath } from "node:url";
import { startShell } from "./shell.mjs";

const PACKAGED_PAGE = "../web";
const BUILT_PAGE = "../../dist";
const webRoot = fileURLToPath(new URL(app.isPackaged ? PACKAGED_PAGE : BUILT_PAGE, import.meta.url));

startShell({ webRoot })
  .then((shell) => shell?.loaded)
  .catch((error) => {
    console.error("ArtyBox could not start:", error.message);
    app.exit(1);
  });
