# Roadmap

Maps the remaining parts of checklist items 3 to 6 and 42.

## Item 3: an ordinary place to talk

Done: starry scene, centred character, close-up and full-length camera, captions, reduced motion, AI disclosure, text path.

Remaining:
- Spoken reply voice: a TTS source feeding `AudioQueue.enqueue`. The mouth already switches to the analyser when audio plays.
- Conversation style: short spoken replies, natural pauses, follow-up questions and silence while the user thinks. This belongs in the request (system hint) and the turn logic, not the brain.
- Camera move from close-up to full length during a conversation, not only by the switch.
- Per-user handoff from a chat thread (item 2), and returning the transcript.
- Releases and a deploy target for the client.
- Check the brain allows the client origin (CORS), or add a same-origin proxy.

## Item 4: interruption

Done: `interruptReply` stops audio, mouth and the reply stream together and records spoken text and character counts. Wired to Stop, Escape, Exit, page hide, push-to-talk press (barge-in) and sending while busy.

Remaining:
- Send the spoken-so-far record back to the brain so the next turn knows what was heard (the history already holds only the spoken part).
- Server-side stop for the running turn, if the brain offers one.
- Voice barge-in detection (reuse the voice branch's barge-in logic), echo handling and a nearby second speaker.
- Mid-sentence correction and thoughtful-pause handling.
- Measure end-of-speech to first audible word, and interruption to silence.
- Continuous or wake mode alongside hold-to-talk; captions are already shown.

## Item 5: expressive face

Done: three states, blink, breathing, glance, tool-call "checking" gesture, small acknowledgment on send, audio-driven or text-timed mouth, rare large gestures with a cooldown, VRMA loading, static portrait mode.

Remaining:
- Try the prototype on a phone and tune the slow-device threshold (automatic portrait fallback).
- Licensed VRM for Arty and an original character; expression presets beyond the mouth (happy, relaxed).
- Real clip pack for idle and gestures.
- Streamed tool events: the brain's stream only reports client tool calls and a final step count, so live "checking" for server tools needs a stream event from the brain.
- Visemes from real phonemes once a TTS provides timings.

## Item 6: webcam switch

Not started. Slot: a `src/camera.ts` module with an off-by-default switch in the toolbar.
- Explain what Arty receives, local preview, active indicator, release on switch-off and on Exit (hook into `leaveRoom`).
- Local, transient cues only (MediaPipe face landmarker); no inferred mood stored as a fact.
- "Look at this" sends one deliberately shared frame, user decides whether it enters the chat.
- Stay usable when permission is denied. Ask "Want to pause or keep going?" when a cue is ambiguous.
- Tests: poor lighting, empty frame, second person.

## Item 42: flash safety and Web Audio

Partly: reduced-motion option and a slow, bounded voice-reactive star opacity (`Room.setAmbience`).

Remaining:
- Adopt the photosensitivity guardrails and the automated flash-counter test for the starfield and ambience.
- Adopt the spectrum analysis module for richer voice-reactive ambience, behind reduced motion.
