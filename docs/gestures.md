# Moves described in words

This is the contract for a move that the server sends with a reply, or writes when a person asks for one in the Moves panel. Version 1. The names and limits are in [gestures.json](gestures.json); ArtyBox's tests fail when that file and the code differ.

A move is a short list of steps. ArtyBox turns it into a smooth motion on any VRM 0 or VRM 1 character. Nobody animates it by hand.

## Sending one with a reply

Send one only when the request has `"moves": true` in `reply_tags` (see [emotions.md](emotions.md)). One move is taken from each reply, the first valid one; the rest are ignored. It starts when the text after the event is heard, as other cues do. A move that is not valid is dropped and the reply goes on.

A move is a cue of type `move` in the event described in [emotions.md](emotions.md):

```
data: {"object":"chat.completion.chunk","choices":[],"arty":{"cues":[{"type":"move","steps":[{"seconds":0.7,"rightHand":"chin","head":{"tilt":8}},{"seconds":0.5,"head":{"nod":15}},{"seconds":0.5,"head":{"nod":0}}]}]}}
```

It cannot be written as a tag in the reply text. A client that does not know moves ignores the cue, so it is safe to send.

## The move

```json
{
  "name": "Small bow",
  "steps": [
    { "seconds": 1, "torso": { "lean": 35 }, "head": { "nod": 15 } },
    { "seconds": 0.8 },
    { "seconds": 1, "torso": { "lean": 0 }, "head": { "nod": 0 } }
  ]
}
```

`name` is optional: letters, numbers, spaces, `'` and `-`, starting and ending with a letter or number, at most 40 characters. `steps` holds 1 to 12 steps.

Each step has `seconds`, the time taken to reach its pose, and any of the parts below. A part keeps its place until a later step changes it, so a step with only `seconds` holds still. Left and right are the character's own.

| Part | Value | Meaning |
|---|---|---|
| `head` | `turn`, `nod`, `tilt` in degrees | positive turns to its left, puts the chin down, tilts to its left shoulder |
| `torso` | `lean`, `turn`, `side` in degrees | positive leans forward, turns left, bends to its left |
| `leftHand`, `rightHand` | one of `rest`, `chin`, `chest`, `belly`, `hip`, `open`, `forward`, `point`, `side`, `up` | where the hand goes; `open` turns the palm up, `point` points at the viewer |
| `leftArm`, `rightArm` | `raise`, `forward`, `elbow` in degrees | raise 0 hangs and 90 is level; forward 0 is to the side and 90 to the front; elbow 0 is straight |
| `shoulders` | 0 to 1 | how far both shoulders lift |
| `knees` | 0 to 1 | how far both knees bend |
| `sway` | -1 to 1 | hips moved to its right (-1) or left (1) |

A step names a side once: a hand or an arm, not both. An angle left out of `head`, `torso` or an arm counts as 0. The feet stay where they are.

## Limits

- Angles and amounts beyond the ranges in [gestures.json](gestures.json) are moved to the nearest limit. `seconds` below 0.1 becomes 0.1.
- The whole move is refused, and nothing moves, for any other fault: an unknown field, joint or target, a value that is not a finite number where a number belongs, more than 12 steps, more than 10 seconds in all, more than 4000 characters of JSON, a name outside the rule above, or no part in any step.
- No joint turns faster than 4 radians a second, about the speed of a quick wave. No step is shorter than a third of a second either, so a hand crosses the same spot at most three times a second. A step that asks for more takes longer. A move that would then run past 10 seconds is not played.
- After the last step the character eases back to rest, which takes under a second more.

## When it plays

A move from a reply counts as a gesture: it starts only when nothing else moves the body, at least 8 s after the last gesture or move a reply asked for, never the same one a reply asked for last, and it is dropped if it cannot start within 1.5 s. It does not play with reduced motion, in portrait mode or while something else holds the body. Stop, Escape, talking over it and Exit send the character back to rest. An animation that takes over the body ends it.

## Asking for one in the Moves panel

The panel sends one chat request with the person's words and the rules above, with tools off and nothing remembered, and reads the whole reply as one move. Markdown code fences around the JSON are removed; anything else that is not a valid move is refused. Saved moves stay in this browser.
