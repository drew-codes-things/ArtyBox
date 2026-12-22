import { defineConfig } from "vitest/config";
import { devLocalFiles } from "./build/dev-local.ts";
import { distGuard } from "./build/dist-guard.ts";
import { mirrorRelay } from "./build/mirror-relay.ts";

export default defineConfig({
  base: process.env.ARTYBOX_BASE ?? "/",
  plugins: [devLocalFiles(), mirrorRelay(), distGuard()],
  server: { host: "127.0.0.1", port: 5173 },
  preview: { host: "127.0.0.1", port: 4173 },
  build: { chunkSizeWarningLimit: 1500, rolldownOptions: { input: ["index.html", "output.html"] } },
  test: { environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 30_000 },
});
