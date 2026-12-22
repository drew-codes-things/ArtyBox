# Example sender for Continue in ArtyBox

A tiny page that plays the part of a chat app. It has to be served over http or https: a page opened from a file has no origin, and ArtyBox ignores it.

1. In the project root run `npm run dev:fake` (ArtyBox on http://127.0.0.1:5173 with the fake brain).
2. In a second terminal run `node examples/continue/serve.mjs`.
3. Open http://127.0.0.1:5175 and press **Continue in ArtyBox**.

The contract is in [docs/continue.md](../../docs/continue.md).
