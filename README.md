<div align="center">

# ArtyBox

**A web client for talking with Arty through an animated VRM character: captions, hold-to-talk, six procedural 3D backgrounds and a static portrait mode, with two freely licensed default characters bundled and no key in the build.**

[![TypeScript](https://img.shields.io/badge/typescript-7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![three.js](https://img.shields.io/badge/three.js-0.187-black?style=flat-square&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](LICENSE)

</div>

![ArtyBox showing the starry night scene with a character, a caption and the message box](docs/screenshot.png)

<sub>Screenshot character: the bundled default, VRM1_Constraint_Twist_Sample by pixiv Inc., VRM Public License 1.0 (see NOTICE).</sub>

---

## Contents

- [What it does](#what-it-does)
- [Setup](#setup)
- [Run](#run)
- [Use with any chat server](#use-with-any-chat-server)
- [Fake brain](#fake-brain)
- [macOS](#macos)
- [Tests](#tests)
- [Layout](#layout)
- [License](#license)

---

ArtyBox is a client only: Arty's existing brain API owns identity, model choice, tools and conversation history. Arty is an AI, and the page says so in the header badge and in the first caption.

---

## What it does

- Full-window scene: one VRM character, close-up camera with a switch to full length, and a Background picker with six procedural 3D scenes: Starry night (the default), Cosy room, Neon rooftop, Forest at dusk, Beach sunset and Goth chapel. The picker is a native select, so the arrow keys change it; the choice is saved in `localStorage` as `artybox.background` and applies live with no reload. Every scene is built from code (no downloaded models or textures), shares the same neutral key and fill light on the character so her skin looks the same everywhere, and respects the reduced motion option by standing still.
- Spoken replies with Arty's own voice, one sentence at a time (see [Speaking](#speaking)). Captions under the character are revealed with the voice, or text-timed when there is no voice.
- Text box and a hold-to-talk button (browser Web Speech API; inside the Arty Android app, when its WebView offers none or refuses to start it, the app's own speech recogniser through its `ArtyBoxVoice` bridge; the button is hidden where neither is there).
- Mute, Stop (also Escape) and Exit. Each one silences the voice at once; Stop and Exit also drop the sentences still waiting, and Mute shows the rest of the reply as captions only. Exit makes the whole page inert, so nothing behind the "You left ArtyBox" screen can be focused, sent or used to open the microphone.
- Captions are capped in height and scroll to the newest text. Screen readers hear one sentence at a time from a separate live region, not every revealed character.
- Character states: listening (breathing, glances, blinking), thinking (small head tilt, "checking" gesture when the stream reports a tool call), speaking (the mouth follows the real audio through the `AudioQueue` analyser, with text-timed visemes when a sentence has no voice), and a light face expression for each spoken sentence.
- [Status badge](#status-badge) over the character's head, [touch reactions](#touch-reactions) and a [photo mode](#photo-mode).
- Procedural idle and gestures (tilt, check, wave, bounce) with no clip files needed. VRMA clips override them when present.
- Reduced motion option (defaults to the OS setting) and a static portrait plus captions mode for slow devices.
- One interruption function that stops audio, mouth and the reply stream together and records how much was spoken.

---

## Status badge

A small icon over the character's head shows what is going on: three dots (thinking), a book (reading), a magnifying glass (searching), a pencil (writing), a screen (using the computer) and a gear (any other tool). It follows the head, keeps the same size at every camera distance and sits above the head, or beside it when there is no room above, so it does not cover the face.

It appears when a message is sent, changes with the tool names in the reply stream and goes away when the reply text arrives. Each icon stays at least 0.7 seconds so quick changes do not flicker. Stop, Escape, Exit, an error and a failed request clear it at once. Going offline also clears it, unless the server is on this computer or the local network and may still answer. The Status badge box in the menu turns it off (saved as `artybox.status-badge`). Portrait mode has no badge.

The badge can only show tools the stream names. A brain that runs its tools on the server without naming them in the stream (the Arty brain does this today) shows the thinking icon until the reply starts.

---

## Touch reactions

Tap or click the character: the head, an arm or hand, and the body (including legs) each get their own face and movement. Touch, mouse and pen all work. A drag still turns the camera and is not a tap, and neither is a press longer than 0.6 seconds or a two-finger pinch. A tap while the character is already reacting or gesturing starts nothing, and a screen reader hears that the character is busy. While the character is speaking, the face and mouth are left to the speech and only the body moves. Reduced motion makes the movement much smaller. A VRMA clip that is playing keeps control of the body, so only the face reacts, and the announcement says only what moved. The buttons are not shown in portrait mode.

Keyboard and screen reader users get the same three reactions from the Pat head, Tap arm and Poke body buttons, which show when focused, and each reaction is announced.

---

## Photo mode

Photo mode (in the menu) hides the interface and holds the character still. Choose the pose (as it was, relaxed, wave, head tilt, cheer), the expression (as it was, neutral, happy, sad, surprised) and the backdrop (the scene, a plain colour or see-through), move the camera with the usual drag, wheel and camera buttons, then Save photo hands a PNG the size of the view to the browser to download. A page cannot tell whether the download succeeded, and an empty picture or a lost graphics context is reported instead of downloaded. Nothing is uploaded. Done or Escape puts the pose, expression, backdrop and camera back. A reply that is being spoken carries on. Photo mode needs the 3D view with a character loaded.

---

## Setup

Requires Node 22 or newer.

```
npm install
```

### Config

The brain URL and key are never hard-coded, and the key is read at run time only. Per field, the first of these that has a value wins:

1. `config.local.json` in the project root (gitignored), served by the dev server only and never copied to a build. Copy `config.example.json`.
2. What you typed when the page asked (the address is remembered in local storage, the key only for the browser session). A saved address with no key for this session asks for the key again; a refused key (401 or 403) is forgotten and asked for again. The Connection button changes the address and key, or forgets both when you leave the address empty.
3. `VITE_ARTY_BASE_URL`, `VITE_ARTY_MODEL`, `VITE_ARTY_VRM_URL` from a gitignored `.env.local`. See `.env.example`. There is deliberately no env variable for the key: Vite would copy it into the bundle.

The **AI model** picker in the menu lists the connected brain's models, including private personas when the brain offers them. Selecting a model stops the current reply and starts a fresh conversation with that model. Reopening the menu refreshes the list. Offline models are shown but cannot be selected.

Fields: `baseUrl` (required, http or https), `apiKey` (sent as `Authorization: Bearer`), `model` (default `arty`), `vrmUrl` (empty means the bundled default character, `/avatars/default.vrm` under the page's base).

A key sent over plain http to a host that is not loopback triggers a notice. The brain must allow the client's origin (CORS), or be reached through a same-origin proxy.

### Build

`npm run build` never ships the key or your own characters, only the two bundled defaults. Local files live outside `public/` (`config.local.json` and `local-assets/` in the project root) and are served by a dev-only middleware, so the build never copies them. The dist guard (`build/dist-guard.ts`) is a safety net: it refuses an `outDir` outside the project (links are followed) or overlapping `public/`, `src/`, `local-assets/` and other project folders, and after the bundle is written it fails the build and names the files, if a `.vrm` or `.vrma` file other than the two bundled defaults at their pinned paths with their pinned sha256 (`build/bundled-avatars.ts`), `config.local.json`, the configured key (16 characters or longer) or a value shaped like a bearer token is in the output. It removes an offending file only if that same build wrote it (a bundle file or a copy from `public/`). Any other file it finds, such as one you placed by hand in a kept output folder, is named in the error and left alone, and anything inside a `.git` folder is ignored. A built copy asks for the brain address and key on first load, shows the bundled default character, and other characters come from Load VRM.

### Request shape

The client reuses the brain's OpenAI-style streaming chat route: `POST {baseUrl}/v1/chat/completions` with `{ model, messages, stream: true }` and a Bearer key. It reads `data:` chunks (`delta.content` for text, `delta.tool_calls[].function.name` as a tool event, a `finish_reason` chunk with the `arty.steps` report as end of turn), treats `: working` comments as keepalives and stops at `[DONE]`.

### Speaking

With an Arty brain, ArtyBox splits the streamed reply into sentences and asks `POST {baseUrl}/v1/speech` with `{ text }` for each one, a couple of sentences ahead. Each sentence then travels as one message `{ text, audio, emotion, pauseMs }`, and the next one starts only after the previous audio ended and its pause passed, so the caption, the mouth and the voice always belong to the same sentence. The caption is revealed along the audio's length, the mouth follows the audio's loudness, and the emotion (happy, sad, surprised or neutral) sets a light face expression.

Sound starts only after a user gesture (sending a message, holding the talk button or unmuting), so the browser never blocks it. Before that, while muted, with a plain chat server, or when the brain has no voice (404 or 501), replies show as text-timed captions just like before. When the voice does not speak a sentence's language (422) or does not answer, that sentence is shown as captions only and a short notice says why. Holding the talk button while ArtyBox speaks stops the voice at once.

### Characters

Two default characters are bundled in `public/avatars/` and listed in NOTICE: `default.vrm` loads at start, and `placeholder.vrm` (a simple generated figure) loads instead if the default cannot. Both are pinned by sha256 in `build/bundled-avatars.ts`, pass the model guard and are checked by the tests.

To use your own character, set `vrmUrl` to it. Keep your own files in `local-assets/models/` (gitignored, never commit them) and set `vrmUrl` to `/local-assets/models/<name>.vrm` in dev. Load VRM picks any .vrm file from disk (up to 64 MB, or 256 MB in the Arty desktop app's ArtyBox window).

When ArtyBox is served by Arty, the brain decides the character: the owner's folder (`ARTYBOX_VRM_DIR`), else the owner's file (`ARTYBOX_VRM_FILE`), else the bundled default. When the owner's folder offers more than one character, a Character picker appears next to Background; the choice is remembered on the device as `artybox.character`. A character over this device's limit is listed as too big for this device, and one the server skipped as too big says so. Every file still goes through the model guard. A folder character that holds several outfits in one file is shown in the `defaultOutfit` of the folder's `artybox-addons.json` (checked with the same rules as an add-on manifest, see [docs/addons.md](docs/addons.md)), so the outfits never show stacked.

### Animation clips

Drop VRMA files into `local-assets/clips/` (gitignored, dev only: a built copy uses the procedural gestures) and add `local-assets/clips/manifest.json`:

```
{ "idle": "idle.vrma", "wave": "wave.vrma", "tilt": "tilt.vrma", "bounce": "bounce.vrma" }
```

Any subset works. `idle` loops; the others play once when that gesture fires.

---

## Run

```
npm run dev:fake
```

starts the fake brain and the Vite dev server together (open http://127.0.0.1:5173 and set the config baseUrl to http://127.0.0.1:8787, or rely on the `VITE_ARTY_BASE_URL` that `dev:fake` sets). Stop it with Ctrl+C.

To point at a real brain instead, set the config and run `npm run dev`.

---

## Use with any chat server

ArtyBox also works with any OpenAI-compatible chat server, with no Arty brain behind it. Enter its address (and key, if it needs one) in the Connection dialog. On connect ArtyBox probes the server: it reads `GET /v1/models`, and the Arty brain is the one whose list has an `auto` entry. Only when there is no usable list does it ask for the Arty character route and look for a JSON `characters` array. Anything else switches to plain mode, with a short notice. The probe never blocks the page loading. No setting is needed, but the Connection dialog also asks for a server type (`auto`, `arty` or `plain`) to override the probe, and for a model name.

In plain mode chat streams through `POST /v1/chat/completions` as usual, and the model comes from the server's `/v1/models` list (the AI model picker shows it, with no personas and no offline entries). When the server has no model list, ArtyBox asks you to type the model name once and remembers it in `localStorage` as `artybox.model`. Off in plain mode: the Arty-only extras (characters served by the brain, the "checking" gesture for tool calls), and the Arty wording of greetings and error messages. With the Arty brain nothing changes. The key handling and CORS notes above apply to any server.

---

## Fake brain

`scripts/fake-brain.mjs` is a tiny Node server that streams a canned reply word by word in the same SSE format. It answers CORS only for http://127.0.0.1 and http://localhost origins and rejects bodies over 1 MB. A message containing "check", "weather" or "look up" first emits a tool call so the checking gesture can be seen. Options by environment: `PORT` (8787), `FAKE_BRAIN_KEY` (require this Bearer key), `FAKE_BRAIN_DELAY_MS` (60). It never contacts a real server.

---

## Tests

```
npm test        unit tests (vitest)
npm run build   typecheck and production build
npm run smoke   headless Chrome (CDP) against the fake brain
```

The smoke test needs Chrome or Chromium on PATH (or `CHROME_BIN`). On macOS it uses `/Applications/Google Chrome.app`; set `CHROME_BIN` to use another Chromium based browser. Set `SMOKE_SHOTS=/some/dir` to save screenshots. It runs the scene mode, the portrait mode and a 390 by 844 phone layout: AI badge visible, caption cap, Load VRM by keyboard, send, Stop, tool event, status badge, taps, photo mode, Exit mid-reply (stream hung up, room inert, no microphone), and the request history after Exit.

The unit tests run a real `vite build` of this project with a fake key set and assert that `dist/` has no key, model or local config, and build a small temporary project that holds a fake VRM, VRMA and config in the same places to check that none of them is copied or deleted, that a VRM in `public/` fails the build, and that `--outDir ../site` and `--outDir public` are refused without touching anything.

---

## macOS

ArtyBox is a web page, so it runs on a Mac in a current Safari, Chrome or Firefox with WebGL2 turned on (the default). Setup, `npm run dev:fake`, `npm test` and `npm run build` use Node and npm and should behave the same as on Linux (not run on a Mac).

- `npm run smoke` drives Chrome through its debugging port. On macOS it starts `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`; set `CHROME_BIN` to a different browser binary if yours lives elsewhere.
- Push to talk needs the browser's speech recognition and the browser's microphone permission. If your browser has none, push to talk is not set up and you type instead. This has not been checked in Safari.
- No app is installed and nothing is signed or notarised here, so there is nothing to approve in System Settings. Keep Gatekeeper on.
- Apple Silicon is untested: nothing in this repository is architecture specific, but it has not been run on an M-series Mac.

---

## Layout

- `src/stream.ts` SSE parser. `src/brain.ts` request and streaming.
- `src/conversation.ts` turn state, history, speech clock. `src/interrupt.ts` the interruption function.
- `src/visemes.ts` text-timed fallback. `src/volume.ts` and `src/audio.ts` audio-driven mouth.
- `src/speech.ts` sentence messages (split, emotion, pause). `src/voice.ts` the speech request. `src/voiced.ts` plays the messages in order. `src/expression.ts` face expressions.
- `src/avatar.ts` VRM loading, states, gestures, VRMA. `src/room.ts` scene, stars, camera.
- `src/main.ts` page wiring. `src/recognition.ts` push-to-talk. `src/presence.ts` Exit gate. `src/announcer.ts` sentence-wise screen reader text. `src/captions.ts`, `src/framing.ts` (close-up camera from the head bone), `src/latest.ts` (newest VRM load wins).
- `build/dist-guard.ts` the Vite plugin that checks `dist/` and refuses unsafe output folders. `build/dev-local.ts` serves `local-assets/` and `config.local.json` in dev only. `src/connection.ts` key and address prompts logic.

- `src/activity.ts` what the badge shows, `src/statusbadge.ts` and `src/badgeplace.ts` draw and place it. `src/tap.ts`, `src/bodyarea.ts`, `src/reactions.ts` and `src/touch.ts` touch reactions. `src/bodyshapes.ts` the head and limbs on screen. `src/photo.ts` and `src/photomode.ts` photo mode.

Add-ons (your own characters, animations, items and outfits) are described in [docs/addons.md](docs/addons.md).

---

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
