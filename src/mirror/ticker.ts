const TICK_MS = 33;

self.setInterval(() => self.postMessage(null), TICK_MS);
