import { defineConfig } from "vitest/config";
import { devLocalFiles } from "./build/dev-local.ts";
import { distGuard } from "./build/dist-guard.ts";

export default defineConfig({
  base: process.env.ARTYBOX_BASE ?? "/",
  plugins: [devLocalFiles(), distGuard()],
  server: { host: "127.0.0.1", port: 5173 },
  preview: { host: "127.0.0.1", port: 4173 },
  build: { chunkSizeWarningLimit: 1500 },
  test: { environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 30_000 },
});
