<div align="center">

# ArtyBox

**A web client for talking with Arty through an animated VRM character: captions, hold-to-talk or hands-free voice, six procedural 3D backgrounds and a static portrait mode, with two freely licensed default characters bundled and no key in the build.**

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
- [Flashing and sound](#flashing-and-sound)
- [Setup](#setup)
- [Run](#run)
- [In your room](#in-your-room)
- [Stream output for OBS](#stream-output-for-obs)
- [Use with any chat server](#use-with-any-chat-server)
- [Fake brain](#fake-brain)
- [macOS](#macos)
- [Desktop app](#desktop-app)
- [Tests](#tests)
- [Layout](#layout)
- [License](#license)

---

ArtyBox is a client only: Arty's existing brain API owns identity, model choice, tools and conversation history. Arty is an AI, and the page says so in the header badge and in the first caption.

---

## What it does

- Full-window scene: one VRM character, close-up camera with a switch to full length, and a Background picker with six procedural 3D scenes: Starry night (the default), Cosy room, Neon rooftop, Forest at dusk, Beach sunset and Goth chapel. The picker is a native select, so the arrow keys change it; the choice is saved in `localStorage` as `artybox.background` and applies live with no reload. Every scene is built from code (no downloaded models or textures), shares the same neutral key and fill light on the character so its skin looks the same everywhere, and respects the reduced motion option by standing still.
- Scenery picker, saved as `artybox.scenery`: Off (the default), Automatic, Petals, Rain, Snow or Fireflies. Each tints the lights and draws one set of particles behind the character. Automatic follows the current feeling, from the reply's own tags or guessed from the words (happy, laughing and proud bring petals, sad and worried rain, surprised, curious or a guessed question fireflies, every other feeling nothing), holds each mood for at least five seconds and waits four quiet seconds before clearing. With reduced motion only the lighting changes. A device that draws frames slowly gets fewer particles.
- Spoken replies with Arty's own voice, one sentence at a time (see [Speaking](#speaking)). Captions under the character are revealed with the voice, or text-timed when there is no voice.
- Text box and a hold-to-talk button (browser Web Speech API; inside the Arty Android app, when its WebView offers none or refuses to start it, the app's own speech recogniser through its `ArtyBoxVoice` bridge; the button is hidden where neither is there).
- Hands-free voice with talk-over, and a status light (see [Hands-free and talk-over](#hands-free-and-talk-over) and [Status light](#status-light)).
- A small job helper beside the character while the server reports background jobs (see [Job helper](#job-helper)).
- Mute, Stop (also Escape) and Exit. Each one silences the voice at once; Stop and Exit also drop the sentences still waiting, and Mute shows the rest of the reply as captions only. Exit makes the whole page inert, so nothing behind the "You left ArtyBox" screen can be focused, sent or used to open the microphone.
- Captions are capped in height and scroll to the newest text. Screen readers hear one sentence at a time from a separate live region, not every revealed character.
- Character states: listening (breathing, glances, blinking), thinking (small head tilt, "checking" gesture when the stream reports a tool call), speaking (the mouth follows the real audio through the `AudioQueue` analyser, with text-timed visemes when a sentence has no voice), and a light face expression for each spoken sentence.
- [Status badge](#status-badge) over the character's head, [touch reactions](#touch-reactions) and a [photo mode](#photo-mode).
- Continue in ArtyBox: a chat app on another address can hand its conversation over with one button. ArtyBox asks first, shows it under Transcript and sends it along with your next message. The contract is in [docs/continue.md](docs/continue.md), a sender to try in [examples/continue](examples/continue).
- Feelings and gestures that match what is said, sent by the server as tags in the reply or as events, and outfit changes that always ask first (see [Feelings, gestures and outfits](#feelings-gestures-and-outfits)).
- Body movement while speaking: small arm, head, shoulder and torso beats follow the loudness of the voice (or the text timing when there is no voice), with nods and tilts at the end of sentences and a few words such as yes and no. It sits on top of the idle pose, gives way to gestures and animations, and ends on Stop. The Body movement picker (Off, Gentle, Normal, Lively) is saved in `localStorage` as `artybox.body-motion`; reduced motion turns it off.
- Procedural idle and gestures (tilt, check, wave, bounce) with no clip files needed. VRMA clips override them when present.
- Camera director (off by default, the Director box in the menu, saved as `artybox.camera-director`): cuts slowly between face, waist-up and full length from what the character is doing. Moving the view yourself pauses it for 20 seconds; the Auto button gives the camera back at once, or takes it from the director until pressed again. With reduced motion it keeps one waist-up framing.
- With the camera director on, Step closer, Step back, Walk around and Come back move the character inside a small area, from the menu buttons or when a typed or spoken message is exactly one of those phrases (case, full stops, exclamation marks and "please" are ignored). Such a message is not sent to the brain. With the director off the buttons are hidden, the character stays at home and every message goes to the brain. Stop, talking over a reply and Exit end a walk. The buttons are disabled in portrait mode, and reduced motion keeps the character in place.
- Reduced motion option (defaults to the OS setting) and a static portrait plus captions mode for slow devices.
- One interruption function that stops audio, mouth and the reply stream together and records how much was spoken.
- Together mode: play a video or music file beside the character, with an occasional spoken remark (see [Together](#together)).
- Mixed reality on a Quest headset or an Android phone: the character stands in your own room (see [In your room](#in-your-room)).

The mouth follows sounds, not only loudness. While a voice plays, the vowel shape (aa, ih, ou, ee, oh) is worked out from the audio's formant bands, adjusted to that voice as it speaks, and blended with the words of the sentence; hiss keeps it narrow, silence shuts it, and when the sound is unclear and the words give no vowel it follows loudness alone. Text without sound uses English spelling rules (digraphs, silent letters, lips shut on m, b and p); text that does not look English keeps the one-letter-per-shape rule. Shapes move at a limited speed, a smile lowers how far the mouth opens, a model that lacks a shape uses the nearest one, and the audio is not analysed while the page is hidden (loudness still moves the mouth).

---

## Flashing and sound

The aim is that no part of the picture flashes more than three times in any second (WCAG 2.3.1). The built-in scenes, weather, feelings, the talking mouth, the starter animations, outfit changes with each cover and captions at speaking pace are measured from real pixels with `npm run flash`, in squares of a thirty-second of the width on a 16:9 window. The same pictures are also judged by area as WCAG 2.2 does: a flash counts, wherever its parts lie, when more than a quarter of any 341 by 256 pixels gets darker and brighter again.

There are two stages. The first holds back new looks before they are drawn, as listed below. The second looks at the result: after every frame it reads 192 by 144 points from the finished canvas, on the stream page together with the caption, and compares them with the last second by the same rules (light and saturated red, over black and over white where the picture is see-through). Every point keeps its own highest and lowest light and counts its own flashes: a change of a tenth of the light since its last turn, in one step or in many, with the darker side below 80%, and back again. For red, either state must be a saturated red (at least 80% of the colour), and the change must be above 20 in (R - G - B) x 320 or above 0.2 in the CIE 1976 colour diagram. Either of the two makes a red flash, so they are counted as one. A flash is any pair of opposing changes: points that light up and go dark again add up with points that go dark and light up again. Points whose flashes end within a tenth of a second of each other, that tenth included, flash together. When they cover more than a quarter of a window of 341 by 256 pixels, that window has flashed once. Falls that come within a thirtieth of a second of each other are counted in the same way, and so are rises, because flashes that touch or overlap would otherwise hide behind each other. The windows overlap, and count from 23% so that the gaps between the points hide nothing. The same count is made once more on averages of squares of 6 by 8 points (60 pixels on a 16:9 window), for stripes too fine for the points; a square adds only those of its points that flashed in the last second, and pulses and dips of whole squares are counted each on their own. A frame that would make any window flash a fourth time within a second is not shown as it is: on the page and in the desktop app the picture moves a fifth of the way towards it where that stays within the limits, and otherwise the last safe picture stays, for about a second at most. The stream page always keeps the last safe picture. This covers the page, the desktop app and the stream page, whatever file or program the frame came from.

What the first stage holds back:

- Switching background, character, outfit or add-on item, the pose, face and backdrop in photo mode, the status badge and the job helper, also while the window is being resized. They share one limit: at most three new looks in any second, counted together. The picture stands still, for about a second at most, and then shows the newest one. Hiding the badge or the helper is immediate. A photo is taken from the next picture drawn.
- Starting an animation: it waits until two seconds after the last one started, and only the last one you chose is played. Stop is immediate.
- A described move gives each of its steps at least half a second, and no new move or gesture starts while one is running. A touch reaction takes 1.4 seconds, and the next one starts only after it.
- Weather and its light fade over about a second, and the last choice wins.
- In the room view every change of outfit or item is one soft fade of two seconds, with no turn, glitter, animation or move: a dark veil comes up in a second, the clothes are swapped behind it, and it goes in a second. Only one runs at a time. Picks made before the swap are put on together at the swap, later ones wait for the next fade, and the last pick wins. This holds with reduced motion and while the character speaks too. `npm run flash` measures it with white, black and two-sided clothes at 1, 4 and 10 picks a second by a white wall and at 4 by a black one, in every single square.
- The stream page has one such limit for everything it draws: the character, outfit, items, framing, size, light, pose, face, and the text, place and size of the caption, and showing the character again. Three things pass without waiting: light that does not turn back by a visible amount (a tenth of the brightness, or less for red), movement no faster than a body moves, and a caption that grows as it is spoken. Movement faster than that is shown as three still pictures a second. Hiding the character is immediate, and counts in the second stage.
- The wave swings twice instead of four times. With four swings the arm made more than a quarter of a 10 degree view flash four or more times a second on a desktop window. The arm takes over a quarter of the wave to go up and as long to come down.

Not covered:

- Small parts of the picture. What a character file, add-on item or animation draws by itself (blinking textures, fast clips, flashing expressions) is held only when it covers enough of the view. The starter animations stay at three flashes a second by area, also without the second stage: Wave, Laugh, Stretch and the three dances were made smaller or slower for that, and the dances kept their beat. In a desktop window of 30 frames a second the second stage still holds back a few frames: up to 29 of 330 in dance-step, 25 in dance-sway and 11 in dance-twist, and of 210 frames 9 in stretch, 5 in laugh and 2 in bow. These frames move a fifth of the way, and none stands still for more than one frame. The other starter animations, the idle character and the built-in gestures lose none. On a phone none is held, but Clap reads five a second and the Sway and Step dances four in one or two small squares where an arm passes. That is movement, not a flash by the guideline: it is 6% of a 10 degree view at most. `npm run flash` plays every starter animation and allows a tenth of the frames in them to be held and none in gestures. `npm test` plays them too, drawn without a browser, and fails for a file in `public/animations` that goes over three. A change of outfit with a turn that is started anew four times a second reads four in 13 of 702 small squares on a phone, where the arms pass, and none by area, so `npm run flash` judges that one by area too. `npm test` judges starter animations by area, the hostile test patterns by the area of single pixels, and everything else by every single square as well.
- Patterns made to flicker whose parts are finer than the averaged squares, mostly on tall screens. Counted by pixels they stay at three flashes a second, but averaged over other squares some of the test patterns still read four to seven.
- The page's own switches that you press yourself (Portrait mode, Reduce motion, opening and closing photo mode, camera steps with Reduce motion on), the character itself in the room view (holding the picture there would make it lag behind your head), and the film you open under Together. The second stage does not run in the room view either.
- Text and panels over the picture on the main page: the second stage sees only the canvas there.
- Not measured from pixels: the camera director, walking, the status badge, the job helper's figure and bubbles, and a mouth shaped by a real voice.

This is not a medical guarantee.

Sound starts only after a click or key press. If the system suspends it (a phone call, sleep, a changed output device, a hidden tab), ArtyBox asks for it back at once, when the tab is visible again and on your next tap or key press. A system that keeps refusing is asked unprompted at most three times in ten seconds; the tab, a tap and a key press still ask each time. Until sound is back, replies show as captions.

---

## Status badge

A small icon over the character's head shows what is going on: three dots (thinking), a book (reading), a magnifying glass (searching), a pencil (writing), a screen (using the computer) and a gear (any other tool). It follows the head, keeps the same size at every camera distance and sits above the head, or beside it when there is no room above, so it does not cover the face.

It appears when a message is sent, changes with the tool names in the reply stream and goes away when the reply text arrives. Each icon stays at least 0.7 seconds so quick changes do not flicker. Stop, Escape, Exit, an error and a failed request clear it at once. Going offline also hides it until the connection returns, unless the server is on this computer or the home network (private and 100.64.0.0/10 addresses, `.local` and `.lan` names, names without a dot) and may still answer. The Status badge box in the menu turns it off (saved as `artybox.status-badge`). Portrait mode has no badge.

The badge can only show tools the stream names. ArtyBox asks an Arty server for the names (`arty_tool_names` in the request, never sent to another kind of server). A server that does not name them shows the thinking icon until the reply starts.

---

## Touch reactions

Tap or click the character: the head, an arm or hand, and the body (including legs) each get their own face and movement. Touch, mouse and pen all work. A drag still turns the camera and is not a tap, and neither is a press longer than 0.6 seconds or a two-finger pinch. A tap while the character is already reacting or gesturing starts nothing, and a screen reader hears that the character is busy. While the character is speaking, the face and mouth are left to the speech and only the body moves. Reduced motion makes the movement much smaller. A calm idle lets the touch move the body. Any other VRMA clip that is playing keeps control of it, so only the face reacts, and the announcement says only what moved. The buttons are not shown in portrait mode.

Keyboard and screen reader users get the same three reactions from the Pat head, Tap arm and Poke body buttons, which show when focused, and each reaction is announced.

---

## Photo mode

Photo mode (in the menu) hides the interface and holds the character still. Choose the pose (as it was, relaxed, wave, head tilt, cheer), the expression (as it was, neutral, happy, sad, surprised) and the backdrop (the scene, a plain colour or see-through; the last two leave the weather out), move the camera with the usual drag, wheel and camera buttons, then Save photo hands a PNG the size of the view to the browser to download. A page cannot tell whether the download succeeded, and an empty picture or a lost graphics context is reported instead of downloaded. Nothing is uploaded. Done or Escape puts the pose, expression, backdrop and camera back. A reply that is being spoken carries on. While it is open the camera director, walking and the sway beside a film wait. Photo mode needs the 3D view with a character loaded.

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

`npm run build` never ships the key or your own characters, only the two bundled defaults and the starter animations. Local files live outside `public/` (`config.local.json` and `local-assets/` in the project root) and are served by a dev-only middleware, so the build never copies them. The dist guard (`build/dist-guard.ts`) is a safety net: it refuses an `outDir` outside the project (links are followed) or overlapping `public/`, `src/`, `local-assets/` and other project folders, and after the bundle is written it fails the build and names the files, if a `.vrm` or `.vrma` file other than the two bundled defaults and the starter animations at their pinned paths with their pinned sha256 (`build/bundled-avatars.ts`, `build/bundled-animations.ts`), `config.local.json`, the configured key (16 characters or longer) or a value shaped like a bearer token is in the output. It removes an offending file only if that same build wrote it (a bundle file or a copy from `public/`). Any other file it finds, such as one you placed by hand in a kept output folder, is named in the error and left alone, and anything inside a `.git` folder is ignored. A built copy asks for the brain address and key on first load, shows the bundled default character, and other characters come from Load VRM.

### Request shape

The client reuses the brain's OpenAI-style streaming chat route: `POST {baseUrl}/v1/chat/completions` with `{ model, messages, stream: true }` and a Bearer key. It reads `data:` chunks (`delta.content` for text, `delta.tool_calls[].function.name` as a tool event, a `finish_reason` chunk with the `arty.steps` report as end of turn), treats `: working` comments as keepalives and stops at `[DONE]`.

### Speaking

With an Arty brain, ArtyBox splits the streamed reply into sentences and asks `POST {baseUrl}/v1/speech` with `{ text }` for each one, a couple of sentences ahead. Each sentence then travels as one message `{ text, audio, emotion, pauseMs }`, and the next one starts only after the previous audio ended and its pause passed, so the caption, the mouth and the voice always belong to the same sentence. The caption is revealed along the audio's length, the mouth follows the audio's loudness, and the emotion guessed from the words (happy, sad, surprised or neutral) sets a light face expression when the reply names none.

Sound starts only after a user gesture (sending a message, holding the talk button or unmuting), so the browser never blocks it. Before that, while muted, with a plain chat server, or when the brain has no voice (404 or 501), replies show as text-timed captions just like before. When the voice does not speak a sentence's language (422) or does not answer, that sentence is shown as captions only and a short notice says why. Holding the talk button while ArtyBox speaks stops the voice at once.

### Feelings, gestures and outfits

A reply can say how each sentence feels. The server puts a tag such as `[[emotion:happy 0.8 4s]]` in front of the sentence, or sends the same thing as an event in the stream. ArtyBox removes the tags before anything is shown, spoken, announced or kept in the history, starts each feeling when its sentence is heard, blends it over about 0.3 s and lets it fade. While the character speaks the face is kept small, so the mouth shapes win. The exact format, the names and what a server must add are in [docs/emotions.md](docs/emotions.md); the names alone are in [docs/emotions.json](docs/emotions.json).

If a reply says nothing about feelings, ArtyBox guesses a light face from the words. The "Guess feelings" box in the menu turns that off (saved in `localStorage` as `artybox.face-guess`). Reduced motion keeps the faces and drops the gestures. An outfit the server suggests is only put on after you press "Yes, change", each time.

### Moves from words

**Moves** in the menu plays six described moves, and makes new ones: type what the move should be, press **Make and play**, and give it a name to keep it in this browser. ArtyBox sends the words to the connected server as one request with tools off, checks the answer and animates it itself. A server can also send a move with a reply. The format and its limits are in [docs/gestures.md](docs/gestures.md). Moves do not play with reduced motion or in portrait mode. Stop or the Escape key ends a move. The Stop button only shows while a reply is running, so use Escape for a move started from the panel.

### Outfit changes

An outfit or item from Add-ons can come with a short change animation: a clip or a move from words, with the swap in the middle and an optional turn, fade or sparkle. Edit them under **Moves**, **Outfit changes**; they are kept in this browser. With reduced motion, and while the character speaks, outfits switch at once. The format is in [docs/addons.md](docs/addons.md#change-animations).

### Hands-free and talk-over

The **Hands-free** button above the message box keeps the microphone open. It is off every time the page loads, and it switches itself off when the page is hidden, when you press Mute or Exit, when the microphone is unplugged and when speech recognition fails. Off means released: every microphone track is stopped and recognition is cancelled. While it is on the button reads "Mic on: listening" or "Mic on: hearing you", and hold-to-talk is disabled. The button is only there when hold-to-talk is (the words come from the same speech recognition).

ArtyBox finds where you start and stop speaking from the microphone's loudness (`src/speechdetect.ts`), above the room's own noise level. About 0.9 s of quiet ends an utterance, which is then sent like a typed message; anything already typed in the box stays there. Speech recognition text that the loudness check did not count as speech is not sent.

Start speaking while ArtyBox is speaking and it stops: the voice, the mouth and the reply stream end together, waiting sentences are dropped, and an Arty brain is told what was heard (`POST /v1/chat/turns/{id}/stop` with `{ heard }`; the turn is named with `turn_id` in the chat request, only while hands-free is on). An older brain without this answers 404 or ignores it, and a plain chat server is sent neither field. So that ArtyBox does not interrupt itself, the microphone is opened with echo cancellation, and while a reply is being spoken your voice has to be louder and last about half a second: a cough or a short "mm-hm" does not stop it. Words are never cut out of what you say, and nothing heard as speech is thrown away: an utterance that may be the reply's own voice (a repeat of it while it plays, or of its last words just after) is left in the message box for you to check and send. If you are already speaking when a reply starts, it stops. With loud speakers and weak echo cancellation, use headphones.

Speech recognition is the browser's, so your browser may send the audio to its own recognition service, the same as with hold-to-talk.

### Job helper

While background jobs or agents run, a small second character appears above the bottom left corner with two speech bubbles: the job's title and a short fixed phrase. It looks thoughtful while a job runs, happy on a result, worried on a problem and surprised on a question or approval. A question or approval only says to answer where the job was started: the helper has no buttons, makes no sound and grants nothing. Several jobs are summed up in one bubble, with the most urgent one below. A result stays for 8 seconds, then the helper goes away when nothing is left. On a narrow phone it keeps to the left third so the face stays free. On a short screen it shrinks to one bubble, and it hides when there is no room between the top bar and the bottom controls; if something is waiting for you then, a small count appears beside the status light and pressing it lists the jobs. Screen readers hear only a new approval and a finish. **Job helper** in the menu switches it off, which also stops the polling; reduced motion stops it bobbing.

It needs a server that sends the job list described in [docs/jobs.md](docs/jobs.md). The Arty brain sends it; one from before 22 December 2026 does not, so with it nothing is shown. Plain chat servers are never asked.

### Memory

**Memory** in the menu lists what Arty remembers about you, with a search box and, when Arty says so, when and from what each fact was learned. **Edit** and **Forget** ask before anything is sent, and **Undo** appears when Arty offers it. The list is read from Arty each time you open it and nothing is kept on the device after you close it. If a fact changed meanwhile, nothing is overwritten and you see the newer text beside yours. The list closes when the session is no longer yours. It cannot be opened in a shared or guest session, while stream output is on or in photo mode.

The button is only there when the connected server offers the routes in [docs/memory.md](docs/memory.md). They were tried with the fake brain and not yet with a real Arty. Plain chat servers are never asked.

### Status light

The light next to the title is green when everything needed works. Otherwise it shows "!", and pressing it says what is wrong and what to do: no brain address, the brain cannot be reached, signed out (key refused), the microphone blocked, missing, muted or disconnected, speech recognition not working, the voice service not answering or not set up, or the browser blocking sound. The brain is checked with `GET /v1/models` (`GET /v1/artybox/characters` inside the Arty apps, which add the key only on some paths) when the page connects, every 30 s while it is visible, after a failed reply and when you press the light. Microphone and voice problems are noticed when you use them.

### Together

The **Together** button in the menu opens a player beside the character, who turns towards it and looks back at you now and then. Choose a video or music file, or drop one on the page. It is played from your computer: nothing is uploaded and no outside site is embedded. **Add subtitles** takes a `.vtt` or `.srt` file. Music gets a gentle sway, timed from the beat where the browser lets the page listen to its own player and from the clock otherwise; reduced motion turns it off.

**Comments** is off by default and can be set to rarely (about every 5 minutes of play), sometimes (2.5) or often (1). **Say something now** asks for one at once. A comment is one chat request holding the file name without its folders or extension, the position and at most the last two subtitle lines of the last 20 seconds. Your messages, the picture and the sound are never sent with it. The title and subtitle lines are marked as untrusted data and capped, the request asks an Arty brain for no tools and not to remember it (`tool_choice: "none"` and `"private": true`; a plain server is sent neither), a reply that calls a tool is dropped, and comments are not kept in the conversation history. A remark can carry a light feeling, and now and then a nod or a tilt of the head, but never an outfit.

With subtitles loaded, a remark waits for a gap long enough to hold it and stops if a line starts. It is dropped when it cannot be said within 12 seconds. Pausing, seeking or speaking stops it. The player is turned down while the character talks and put back afterwards (iOS does not let a page change this volume). So that the film's own dialogue is never sent as yours, speech heard while the file can be heard, or within about a second and a half after, never goes into the message box. The latest line of it (at most 300 characters) is shown beside the box as "Heard during the film, not sent", with **Send** and **Drop**. It goes away on Drop, pause, Stop, Close and Exit, and after 30 seconds. **Send** sends that line only, marked as heard during the film and with tools off. Holding the talk button pauses the file and plays it on when you let go; if the file was audible those words wait in the same place, and a second hold adds to them. A muted file, or one at volume 0, counts as silent. While the tab is hidden there are no comments and the file is not turned down, and it is never turned down for longer than 30 seconds at a time. **Close** or **Exit** releases the file.

### Characters

Two default characters are bundled in `public/avatars/` and listed in NOTICE: `default.vrm` loads at start, and `placeholder.vrm` (a simple generated figure) loads instead if the default cannot. Both are pinned by sha256 in `build/bundled-avatars.ts`, pass the model guard and are checked by the tests.

To use your own character, set `vrmUrl` to it. Keep your own files in `local-assets/models/` (gitignored, never commit them) and set `vrmUrl` to `/local-assets/models/<name>.vrm` in dev. Load VRM picks any .vrm file from disk (up to 64 MB, or 256 MB in the Arty desktop app's ArtyBox window).

When ArtyBox is served by Arty, the brain decides the character: the owner's folder (`ARTYBOX_VRM_DIR`), else the owner's file (`ARTYBOX_VRM_FILE`), else the bundled default. When the owner's folder offers more than one character, a Character picker appears next to Background; the choice is remembered on the device as `artybox.character`. A character over this device's limit is listed as too big for this device, and one the server skipped as too big says so. Every file still goes through the model guard. A folder character that holds several outfits in one file is shown in the `defaultOutfit` of the folder's `artybox-addons.json` (checked with the same rules as an add-on manifest, see [docs/addons.md](docs/addons.md)), so the outfits never show stacked.

### Animation clips

Drop VRMA files into `local-assets/clips/` (gitignored, dev only: a built copy uses the procedural gestures for these) and add `local-assets/clips/manifest.json`:

```
{ "idle": "idle.vrma", "wave": "wave.vrma", "tilt": "tilt.vrma", "bounce": "bounce.vrma" }
```

Any subset works. `idle` loops; the others play once when that gesture fires.

### Starter animations

The Add-ons panel lists fifteen clips that ship with ArtyBox next to your own: three idles, a wave, a bow, a thumbs up, a clap, a laugh, a thinking pose, a shrug, a stretch, a sit and stand, and three dances. Idles and dances loop until you press Stop animation; the rest play once. An animation of your own with the same id or name replaces the bundled one in the list. With reduced motion on, a dance is held as a still pose. They move the body only, so speech keeps the face and mouth, and a clip is fetched the first time you play it.

They are the project's own, under the Apache License 2.0 (see NOTICE). `python3 scripts/motion/build_pack.py` rebuilds `public/animations/` and its checksum list (`build/bundled-animations.ts`) with Python's standard library only. `node scripts/motion/contact-sheets.mjs <folder outside the repository>` draws every clip on both bundled characters in a headless browser (set `CHROME_BIN` if Chrome is not on PATH).

---

## Run

```
npm run dev:fake
```

starts the fake brain and the Vite dev server together (open http://127.0.0.1:5173 and set the config baseUrl to http://127.0.0.1:8787, or rely on the `VITE_ARTY_BASE_URL` that `dev:fake` sets). Stop it with Ctrl+C.

To point at a real brain instead, set the config and run `npm run dev`.

---

## In your room

**Put me in your room** (in the menu) shows the character in your real room through the camera view. The button is only there where the browser says it supports WebXR `immersive-ar`: the Quest browser and Chrome on an Android phone with AR support. The iPhone browser has no such mode, so no button is shown there and the menu says so. The page must be secure (`https`, or `localhost` on the device itself); on an Android or Quest browser over plain `http` the menu says so instead. `npm run dev` serves plain `http` on this computer only, so a headset or phone needs a built copy behind `https`.

- **Placing.** Where the device can find surfaces, a ring shows on the floor: tap the screen or pull the trigger to place the character. Otherwise it stands 1.5 m in front of you at floor height. To move it, press **Move** (or squeeze the controller), point and tap. In a headset each controller draws a ray with a dot where it lands, and the controller whose trigger you pull is the one that aims.
- **Turning and size.** Two fingers on a phone, the thumbstick in a headset, or the buttons. It starts at real height and **Real size** returns to it. It turns its head to you within a small range; reduced motion keeps the head still.
- **The look.** Your camera view replaces the background scene, scenery and ambience. The character has a soft shadow under it, and follows the room's lighting where the device estimates it, within fixed limits and slowly.
- **Outfits.** Outfits and items change behind a soft fade of two seconds, one at a time, and the last pick wins (see [Flashing and sound](#flashing-and-sound)).
- **Not in the room.** The status badge, touching the character and photo mode are put away, and going in closes photo mode. All three are back on the page.
- **Talking.** Replies, the mouth, gestures and animations work as on the page. On a phone the captions, the message box, hold-to-talk, hands-free, Stop and the outfit question stay on screen. A headset shows a small panel with the latest notice or caption, job news and buttons, including hands-free where the browser has speech recognition. A browser without it cannot hear you from inside the room, and the panel says so; there is no typing there.
- **Questions.** A headset cannot show the page, so an outfit question, a sign-in or a connection question ends the room view and shows it on the page with the reason.
- **Leaving.** **Leave room**, Exit, the system's own way out, a lost session, a hidden page, portrait mode and a change of character all return to the normal page.

**Camera privacy.** ArtyBox never reads, keeps or sends camera pictures. The browser draws the camera view behind the page's drawing, and ArtyBox does not ask for the `camera-access` feature. It receives only where you are looking, where a controller points, where surfaces are and, if offered, a lighting estimate, and uses them on the device. A stream output to OBS still shows only the character, without the turn of its head, because that turn follows where you stand.

This has been tested with a stand-in for WebXR only, not on a real headset or phone.

---

## Stream output for OBS

ArtyBox can show just the character, on a see-through background with optional captions, as a source in OBS on the same computer.

1. Start ArtyBox with `npm run dev`, or `npm run build` and then `npm run preview`. Open it in your browser at the address it prints.
2. In OBS, add a **Browser** source. Set the URL to `http://127.0.0.1:5173/output.html` (preview uses port 4173), the width to 1920 and the height to 1080. Use one browser source per scene.
3. In ArtyBox, open the menu if you see a Menu button, choose **Stream** and then **Switch stream output on**. The character appears in OBS a moment later.
4. In the same panel, set the framing (close up or full length), the character's size and position, and turn captions on or off or move them.
5. **Hide stream** in the top bar blanks the source at once. **Show stream** brings the character back; captions return with the next reply, so nothing said while hidden shows up later.

What the source shows: the character (with the same outfit, items, expression, mouth, body movement and mood lighting as your window, including the lighting from the scenery setting) and, if captions are on, the reply as the character says it, its remarks about a film under Together included. It never shows the address, key, your messages, the chat history, buttons, notices or errors. The greeting on screen at start is not spoken, so it is not shown. A caption stays up until the next reply starts.

It starts off every time the page loads, and Exit, reloading or closing the window switches it off. If the local server stops answering, the panel says it is reconnecting, and it switches the stream off after about 15 seconds. OBS plays no sound from this source: capture ArtyBox's voice from your browser or desktop audio.

Limits:

- It works only with `npm run dev` or `npm run preview`, which pass the picture on inside this computer. A built copy on a web host, the copy served by Arty and the Arty app have no stream output.
- The output view answers only requests made on this computer to `127.0.0.1` or `localhost`. The link holds no key. Other programs and other users on the same computer can open it, so do not rely on it on a shared computer. Do not put a proxy or tunnel in front of the dev or preview server.
- Keep one ArtyBox window switched on. Switching on a second one takes over and switches the first one off.
- It has its own camera. Turning or zooming your window does not move the stream, and the background scene and the scenery particles are left out.
- Portrait mode has no 3D character, so the source is blank while it is on.
- Each browser source, or `output.html` tab, holds one connection open. One browser gets at most four output views and ArtyBox serves eight in all. A view over the limit says so and tries again every few seconds.
- OBS draws the character a second time, which needs some graphics power of its own. The picture updates up to 30 times a second.
- A browser may slow down or suspend a window you have minimised or covered for a long time. ArtyBox keeps itself ticking while hidden, but check this with your browser before a long stream, and turn off any "sleeping tabs" setting for ArtyBox.

---

## Use with any chat server

ArtyBox also works with any OpenAI-compatible chat server, with no Arty brain behind it. Enter its address (and key, if it needs one) in the Connection dialog, with or without `/v1` at the end. The page asks that server straight from your browser, so the server must allow the page's address (CORS). One that sends no CORS headers, such as a model server made for programs only, works in the [desktop app](#desktop-app) or behind a proxy that also serves this page. On connect ArtyBox probes the server: it reads `GET /v1/models`, and the Arty brain is the one whose list has an `auto` entry. Only when there is no usable list does it ask for the Arty character route and look for a JSON `characters` array. Anything else switches to plain mode, with a short notice. The probe never blocks the page loading. No setting is needed, but the Connection dialog also asks for a server type (`auto`, `arty` or `plain`) to override the probe, and for a model name.

In plain mode chat streams through `POST /v1/chat/completions` as usual, and the model comes from the server's `/v1/models` list (the AI model picker shows it, with no personas and no offline entries). When the server has no model list, ArtyBox asks you to type the model name once and remembers it in `localStorage` as `artybox.model`. Off in plain mode: the Arty-only extras (characters served by the brain, the "checking" gesture for tool calls), and the Arty wording of greetings and error messages. With the Arty brain nothing changes. The key handling and CORS notes above apply to any server.

---

## Fake brain

`scripts/fake-brain.mjs` is a tiny Node server that streams a canned reply word by word in the same SSE format. It answers CORS only for http://127.0.0.1 and http://localhost origins and rejects bodies over 1 MB. A message containing "check", "weather" or "look up" first emits a tool call so the checking gesture can be seen. Options by environment: `PORT` (8787), `FAKE_BRAIN_KEY` (require this Bearer key), `FAKE_BRAIN_DELAY_MS` (60), `FAKE_BRAIN_JOB_STEP_MS` (5000), `FAKE_BRAIN_MEMORY` (0 leaves out the memory routes), `FAKE_BRAIN_SESSION` (`owner`; `guest` or `shared` keeps the memory closed). It remembers three made-up facts, and changes to them last until it stops. A message containing "feelings" or "emotions" gets a reply with example tags and events. A message containing "background job" starts an example job on `GET /v1/artybox/jobs`; add "question", "approve" or "fail" to see those states. It never contacts a real server.

---

## Tests

```
npm test        unit tests (vitest)
npm run build   typecheck and production build
npm run smoke   headless Chrome (CDP) against the fake brain
npm run flash   counts flashes from real pixels in headless Chrome (well over an hour; pass a pattern to run part of it; a scenario without a reading after 3 minutes fails, and the whole check ends after 2 hours)
npm run sound   checks in headless Chrome that sound stops and comes back
npm run smoke:continue   headless Chrome, Continue in ArtyBox across origins, with hostile senders
```

The smoke test needs Chrome or Chromium on PATH (or `CHROME_BIN`). On macOS it uses `/Applications/Google Chrome.app`; set `CHROME_BIN` to use another Chromium based browser. Set `SMOKE_SHOTS=/some/dir` to save screenshots. It runs the scene mode, the portrait mode and a 390 by 844 phone layout: AI badge visible, caption cap, Load VRM by keyboard, send, Stop, tool event, status badge, taps, photo mode, Exit mid-reply (stream hung up, room inert, no microphone), and the request history after Exit. It also runs hands-free, talk-over and the status light with a made-up microphone signal and recognizer; it never opens a real microphone and the browser is muted.

The unit tests run a real `vite build` of this project with a fake key set and assert that `dist/` has no key, model or local config, and build a small temporary project that holds a fake VRM, VRMA and config in the same places to check that none of them is copied or deleted, that a VRM in `public/` fails the build, and that `--outDir ../site` and `--outDir public` are refused without touching anything.

---

## macOS

ArtyBox is a web page, so it runs on a Mac in a current Safari, Chrome or Firefox with WebGL2 turned on (the default). Setup, `npm run dev:fake`, `npm test` and `npm run build` use Node and npm and should behave the same as on Linux (not run on a Mac).

- `npm run smoke` drives Chrome through its debugging port. On macOS it starts `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`; set `CHROME_BIN` to a different browser binary if yours lives elsewhere.
- Push to talk needs the browser's speech recognition and the browser's microphone permission. If your browser has none, push to talk is not set up and you type instead. This has not been checked in Safari.
- No app is installed and nothing is signed or notarised here, so there is nothing to approve in System Settings. Keep Gatekeeper on.
- Apple Silicon is untested: nothing in this repository is architecture specific, but it has not been run on an M-series Mac.

---

## Desktop app

`desktop/` holds a small Electron program that shows this page in its own window on Windows, macOS and Linux. It has its own `package.json`, so the web page needs nothing from it.

```
npm install
npm run build
cd desktop
npm install
npm start
```

The first `npm start` downloads Electron. The app asks for the brain address and key like the web page does, then asks once in its own window whether it may connect to that address. It works with any server you allow: it needs no CORS headers from it. It follows no redirects.

| Command in `desktop/` | What it makes |
|---|---|
| `npm run pack:folder` | the program folder for this computer, in `desktop/dist/` |
| `npm run pack:win` | a Windows installer and a portable exe |
| `npm run pack:linux` | an AppImage and a deb (run it on Linux) |
| `npm run pack:mac` | a dmg and a zip (run it on a Mac) |

The packages are not signed, so Windows and macOS warn about an unknown publisher. They never update themselves. These commands build the page with your own `VITE_` settings left out, so your address is not packed.

Closing the window hides it. The tray icon has Show, Mute (the sound only), Desktop pet, Pet habits and Quit, and starting ArtyBox a second time shows the running window. On a Linux desktop that shows no tray icons, such as GNOME without an extension, closing the window quits. Ctrl+Q (Cmd+Q on a Mac) quits everywhere. It never starts with the computer. To start it hidden, quit ArtyBox and set `"startHidden": true` in `settings.json` in its data folder (`%APPDATA%/ArtyBox`, `~/Library/Application Support/ArtyBox` or `~/.config/ArtyBox`). The same file lists the servers you allowed under `servers` (take one out to be asked again) and remembers the window's size and place, which are used only while that spot is on a connected screen.

### Desktop pet

The pet is a small see-through window with only the character and its status light. It is off until you switch it on, with Desktop pet in the tray menu or with the Desktop pet button in the page's menu, and it is closed the same way. It opens again at the next start if you left it open.

| Switch | What it does |
|---|---|
| Walk along the taskbar | walks to and fro on the bottom edge of the screen's free area; not with Reduce motion on |
| Nap when the computer is left alone | sleeps after five minutes without mouse, keyboard or talk, and then moves and draws less often; wakes when you speak to it or come back |
| Let clicks pass through | clicks land on what is behind the pet, except on its status light, what the light opened, the microphone sign and the message box |
| Fade when the mouse comes near | turns fainter, down to a quarter |

All four are off at first. Drag the pet to move it (not while clicks pass through) and pick one of three sizes in the page. Place, size and switches are kept in `pet.json` in the data folder; if that file cannot be read, the pet starts from its defaults. A place on a screen that is gone is not used: the pet then stands in the main screen's lower right corner. Touch reactions do not work on the pet, because pressing it drags it.

**The chat is in one window at a time.** Opening the pet moves the chat, with its words, what is typed or was heard and not sent (up to 20,000 characters; a longer one is cut and the window says so), model, sound setting and hands-free switch, into the pet, and closing it brings the chat back. The app gives the microphone only to the window that has the chat, and ends the page that had it before the other one starts. If the pet cannot take the chat, for example because the microphone is refused, the pet closes and the full window has the chat again, with what was said meanwhile, and says why. While Memory holds typed words or a change that is not saved, the full window keeps the chat and says so, because opening the pet may load its page again. A pet that comes back from a rest and gets no microphone keeps the chat with hands-free off. A window that does not hand over the chat in eight seconds is asked once more before anything is closed; an answer that comes later than that changes nothing. If the pet stops working or never answers, the chat comes back as it was when it was last moved, with hands-free off and without a typed message the pet had sent by then. ArtyBox has no chooser for a microphone or speaker: both windows use the ones your system uses. The pet shows the character from your settings, not one opened from a file. What the status light opens starts with the last reply of the chat, cut to what fits there.

**The status light** is the one from the page. Click it and it says what is not working. The hands-free button shows with it.

**The microphone sign.** While the pet has a microphone open, a button with a red dot, such as "Mic on: listening", stands at its lower edge, in every size, also while it naps or fades and with the status light closed. Press it to stop listening. Notices, words that were heard but not sent, and jobs that wait for your answer show by themselves too.

**Rest.** While the pet is hidden it does not draw, listen or speak. It leaves while another program fills the screen, whichever screen that is, and comes back afterwards. Windows is asked for that through a small PowerShell helper that ends with the app, X11 through `xprop`. Where neither answers, the pet does not stay above other windows and the settings say so. On a Mac, full-screen programs have a space of their own.

**Wayland** does not let a program place its own window, keep it above others, or see the mouse outside it. There the pet is an ordinary see-through window: it does not walk, fade or let clicks through, those switches are greyed out, it opens where the desktop puts it, and it may never nap. Electron's `skipTaskbar` does nothing there, so the pet has an entry in the taskbar like any other window. The settings list these limits. An X11 session has none of them.

Not checked on a real screen yet, so please look: that the window is see-through and stays on top, dragging and clicks passing through, walking on a scaled or second screen, the retreat from a full-screen program on Windows and X11, naps, and the microphone moving with the chat.

### Security rules

- The page runs with context isolation and the sandbox on, Node integration off and web security on.
- The page is served from the app's own files at `artybox://app/`. No port is opened. Only files inside the built page can be named.
- The content policy allows no inline, foreign or evaluated code. The app also stops every request that does not go to its own files or to the one server in use. A server is used only after you allowed its address in the app's own question; one you allowed before is not asked about again, and one you refused stays closed and leaves the kept key of the older server alone.
- The app itself, not the page's browser, sends the requests to that server, without the `Origin` header, and hands the page the answers. For https it trusts the authorities that Node and your system list.
- The question shows the end of the host name, which tells who owns it (the whole host name under shared hosting services it knows, where anyone can register a name), in bold on its own line, and the whole address below it. Look-alike letters appear as `xn--`. A host longer than 100 characters is refused. The buttons work only after a short wait, and Allow or Open only once the whole address was in view. One question is open at a time, and the server question closes any other.
- WebRTC and WebTransport do not pass the request check, so all network traffic of the browser is led to a dead end, and WebRTC may not use UDP. The browser's own name lookup is switched off, so no name in a link hint, an image, a WebSocket, WebTransport, or a STUN, TURN or peer address is looked up.
- A proxy with a fixed address in your system settings is used for the server. Automatic proxy scripts and proxy discovery do not work, and a SOCKS proxy makes the connection fail rather than go around it.
- The page cannot open windows or leave the app. A link opens in the normal browser only after a real click, one for each click, and only after the app has shown you its full address and you said yes. Only `http` and `https` addresses open, and never one that contains your key.
- Every permission request is refused except the microphone, for this page only, only in the window that has the chat and only while that window is shown. Once the page was given the microphone, the tray icon has a red dot and says it is on until that page's process is gone, also when you have stopped talking. Hiding or minimising the window then ends the process and loads the page again, so the chat starts afresh, as with any reload; ArtyBox says so in one sentence when the microphone is first used. A page that never got the microphone is left alone. The page does not use the camera, so the camera is refused.
- The key is encrypted with the system's own secret store (Electron `safeStorage`), tied to its server, and saved as `connection.sealed`. If the system has no secret store, or Linux only offers a fixed password, nothing is saved: ArtyBox says so and forgets the key when you quit, or when you close or minimise the window after using the microphone. The key is never put in a plain file, a log or an address.
- The page gets three functions for the connection, each with checked arguments: ask a question, open a server (and get its kept key back), save or forget a key.
- For the pet it gets a few more, checked the same way: hand over or take up the chat, read and change the pet's switches, and report whether it is talking, whether the typed message was sent and which parts take clicks. The pet runs in a session of its own that is kept in memory only, so its page never shares a process with the full window and ending one leaves the other alone. It gets a copy of the full page's stored settings, without the key, when it opens. The pet's page has the same locks as the full one and fewer rights: it can use a server you already allowed, but cannot ask you anything, open a new server, change the kept key or change the switches. It has no Memory either: the app refuses the memory routes for the pet's session.
- Your own characters and add-on folders are picked in the system's file dialog and only read. The browser feature that can write to a chosen folder is off, so Reopen last folder is not offered.

Programs that already run under your account are outside these rules. On Windows and macOS the packed program checks that its program archive (`app.asar`) is unchanged. Electron has no such check on Linux, so there an altered archive still starts.

Hold-to-talk and hands-free need a speech recognition service. Whether they work in the desktop app has not been checked.

### Desktop tests

`npm test` in `desktop/` checks the rules without a window. `npm run test:start` starts the app several times with a hidden window, no sound, a made-up key and a test server, writes the browser's network log to check that no name is looked up, and `npm run test:packaged` does a shorter check on the program folder that `npm run pack:folder` made for this computer. Without a secret store, the check that the key is used again is skipped and says so. Build first.

---

## Layout

- `src/stream.ts` SSE parser. `src/brain.ts` request and streaming.
- `src/conversation.ts` turn state, history, speech clock. `src/interrupt.ts` the interruption function.
- `src/visemes.ts` text-timed fallback. `src/volume.ts` and `src/audio.ts` audio-driven mouth. `src/keepawake.ts` brings a suspended sound context back.
- `src/phonetics.ts` and `src/mouthtrack.ts` shapes from spelling. `src/vowels.ts` shapes from sound. `src/mouthshape.ts` blending and limits.
- `src/speech.ts` sentence messages (split, emotion, pause). `src/voice.ts` the speech request. `src/voiced.ts` plays the messages in order. `src/expression.ts` face expressions.
- `src/cues/` feelings, gestures and outfits asked for by the reply: `protocol.ts` the names and limits, `tags.ts` removes the tags, `director.ts` times them by the spoken text, `gesturegate.ts` keeps gestures apart, `outfitask.ts` asks before an outfit change. `src/folderwardrobe.ts` the outfits of a character served by Arty.
- `src/avatar.ts` VRM loading, states, gestures, VRMA. `src/room.ts` scene, stars, camera. `src/swapgate.ts` limits how often the room and the stream page change their look. `src/mirror/steps.ts` tells which changes on the stream page are small enough to pass.
- `src/outfitswap.ts` the moment of an outfit swap and its cover, `src/roomfade.ts` the fade that takes its place in the room view, `src/changecover.ts` draws the veil and glitter, `src/addons/change.ts` the format, `src/moves/changeeditor.ts` and `src/moves/changestore.ts` editing and keeping changes.
- `src/mixed/` the room view: `session.ts` the WebXR session, placing and leaving, `setup.ts` the button, touches and support check, `placement.ts` the floor and turning maths, `panel.ts` the headset panel, `surroundings.ts` the lights, shadow and ring.
- `src/speechdetect.ts` finds speech in loudness frames. `src/micinput.ts` the open microphone. `src/handsfree.ts` and `src/handsfreeui.ts` hands-free voice. `src/echo.ts` judges whether what was heard is the reply itself. `src/spokenbox.ts` shows speech in the message box without losing a draft. `src/turnreport.ts` tells the brain about a talk-over. `src/health.ts` and `src/healthlight.ts` the status light.
- `src/helper/` the job helper: `feed.ts` the job list shape, `board.ts` phrases and what is shown, `watcher.ts` polling, `layout.ts` room on screen, `figure.ts` and `setup.ts` the drawing.
- `src/scenery/mood.ts` scenery choice, mood timing and fading. `src/scenery/particles.ts` particle movement and limits. `src/scenery/layer.ts` draws them and tints the lights. `src/scenery/control.ts` the picker.
- `src/continue/` Continue in ArtyBox: `offer.ts` the limits and cleaning, `handover.ts` the message exchange, `flow.ts` when to ask, `trusted.ts` allowed sites, `dialogs.ts` and `transcript.ts` what you see.
- `src/main.ts` page wiring. `src/recognition.ts` push-to-talk. `src/presence.ts` Exit gate. `src/announcer.ts` sentence-wise screen reader text. `src/captions.ts`, `src/framing.ts` (close-up camera from the head bone), `src/latest.ts` (newest VRM load wins).
- `output.html` and `src/mirror/` stream output: the view OBS loads, the checked message format, what may be shown and the panel. `build/mirror-relay.ts` passes it between the two, on this computer only.
- `src/together/` together mode: `subtitles.ts`, `prompt.ts`, `commentary.ts` (when to speak), `duck.ts`, `motion.ts`, `watch.ts` (the open file), `listen.ts`, `panel.ts` (page wiring).
- `build/dist-guard.ts` the Vite plugin that checks `dist/` and refuses unsafe output folders. `build/dev-local.ts` serves `local-assets/` and `config.local.json` in dev only. `src/connection.ts` key and address prompts logic.
- `src/shell.ts` the page's side of the desktop app: questions and the key. `desktop/src/shell.mjs` starts the app, `desktop/src/window.mjs` makes every window, `desktop/src/carrier.mjs` sends the requests to the server, `desktop/src/rules.mjs` holds the address and permission rules.
- `src/memory/` the memory list: `feed.ts` asks the server, `outcome.ts` says what became of a change, `panel.ts` shows it. `src/appname.ts` names the app that asks.
- `src/pet/` the page's side of the desktop pet: `bridge.ts` what the app offers, `chatlink.ts` moving the chat, `body.ts` walking and napping, `reporter.ts` what the app must know, `settings.ts` the switches. `src/legs.ts` puts the legs in a step.
- `desktop/src/pet.mjs` wires the pet up, `desktop/src/petdesk.mjs` decides which window has the chat, `desktop/src/petwindow.mjs` runs the small window, `desktop/src/pagechat.mjs` asks a page for its chat, `desktop/src/petbridge.mjs` checks what the pages say, `desktop/src/fullscreen.mjs` sees full-screen programs. The rules without a window are in `petplace.mjs`, `petrules.mjs`, `petwalk.mjs` and `chatmove.mjs`.

- `src/activity.ts` what the badge shows, `src/statusbadge.ts` and `src/badgeplace.ts` draw and place it. `src/tap.ts`, `src/bodyarea.ts`, `src/reactions.ts` and `src/touch.ts` touch reactions. `src/bodyshapes.ts` the head and limbs on screen. `src/photo.ts` and `src/photomode.ts` photo mode.

Add-ons (your own characters, animations, items and outfits) are described in [docs/addons.md](docs/addons.md), with the routes for items and animations that Arty serves. `npm run check:vrm -- my.vrm` says in plain words what is wrong with a character file; that, and how the test figure, its textures and the example items are made by code, is in [docs/vrm-by-code.md](docs/vrm-by-code.md).

Three tools for Blender in `tools/blender` help to get a VRM character ready: one says what is in it, one writes a lighter copy and one writes clothes or hair as items. They never change the original file. See [docs/blender.md](docs/blender.md).

---

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
