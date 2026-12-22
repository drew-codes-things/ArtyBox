# Feelings, gestures and outfit changes in a reply

This is the contract between ArtyBox and the server that sends the reply. Version 1. The names and limits are in [emotions.json](emotions.json); ArtyBox's tests fail when that file and the code differ, and a server's tests can compare against the same file.

There are three kinds of cue:

| Kind | Value | Settings |
|---|---|---|
| `emotion` | one of `neutral`, `happy`, `laughing`, `sad`, `worried`, `surprised`, `curious`, `thinking`, `proud`, `shy`, `annoyed`, `calm` | strength 0 to 1 (0.6 when left out), length in seconds, 0.5 to 15 (5 when left out) |
| `gesture` | one of `wave`, `nod`, `shake`, `tilt`, `bounce` | none |
| `outfit` | the `id` of an outfit of the character on screen: 1 to 64 lower case letters, digits, dots, dashes or underscores, starting with a letter or digit | none |

A cue can come from two sources. Both do the same thing and can be mixed in one reply.

## Source 1: a tag in the reply text

```
[[emotion:NAME STRENGTH SECONDSs]]
[[gesture:NAME]]
[[outfit:ID]]
```

Example: `[[emotion:happy 0.8 4s]] It is good to see you. [[emotion:worried]] Did the rain catch you?`

- Put the tag directly in front of its sentence. It starts when the text after it is heard. A tag after the last sentence starts when the reply ends.
- Strength is `0`, `1` or a decimal such as `0.7`. The length is a number followed by `s`. Both are optional.
- Capital letters and extra spaces do not matter. A tag is on one line and at most 120 characters long.
- It may be split over any number of stream chunks.

ArtyBox removes tags before the text is shown, spoken, announced, reported as heard or put in the history it sends back. One space after a removed tag goes too when there is already one before it. The rules for damaged tags:

| Text | What happens |
|---|---|
| `[[emotion:hapy]]`, `[[emotion:sleepy]]`, `[[emotoin:happy]]` | removed, no effect |
| `[[emotion:happy]`, `[emotion:happy]` | removed, no effect |
| `[[emotion:happy I am glad.` (never closed on its line) | the tag part is removed, the words stay, no effect |
| `[[emotion:happy [[gesture:nod]]]]` | removed as a whole, no effect |
| any of these inside a code block | the same: tags are removed there too, and a well-formed one works |
| the reply ends in `[[emo` | removed |
| `[[Home page]]`, `[[happy]]`, `[[note:happy]]`, `a[[0]]`, `[text](address)` | not a tag, left exactly as it was |

"Wrongly spelled" means one slip (a letter missing, added, changed or swapped) after a correct first letter. A keyword with a bigger mistake is not recognised and stays visible, so send the exact keywords.

## Source 2: an event in the stream

An extra `data:` chunk in the same event stream, with an empty `choices` list:

```
data: {"object":"chat.completion.chunk","choices":[],"arty":{"cues":[{"type":"emotion","name":"happy","strength":0.8,"seconds":4},{"type":"gesture","name":"nod"}]}}

data: {"object":"chat.completion.chunk","choices":[],"arty":{"cues":[{"type":"outfit","id":"evening"}]}}
```

- Send it just before the text chunk that starts its sentence. It belongs to the text that follows it. `arty.cues` may also sit in a chunk that carries text; it then counts as standing before that text.
- `strength` and `seconds` are JSON numbers and optional. Values out of range are moved to the nearest limit. A value that is not a number counts as left out.
- At most 8 cues are read from one event.

Unknown types, names, ids and fields are ignored, never shown and never an error.

## What ArtyBox does with a cue

- **Feelings** follow the sentences and blend over about 0.3 s. One lasts for its length, until the next one, or until the reply is stopped. `neutral` ends the one before it. While she speaks the face is shown at half size and never blocks the mouth shapes.
- **Gestures** play only when nothing else moves the body, at least 8 s after the last gesture a reply asked for, and never the same one twice in a row. A wave or a bounce also has a 45 s pause. A gesture that cannot start within 1.5 s is dropped. With reduced motion none play.
- **Outfits**: ArtyBox asks "Change into the outfit "Evening dress"?" with the name from the character's own outfit list, and changes only after a yes, every time. The question goes away on Stop, on the next message and when the character changes. At most one question per reply. An id the character does not have, or is already wearing, is ignored.
- At most 40 cues are used per reply.
- Stop, Escape, talking over her, a new message and Exit clear everything that is waiting at once.
- If a reply carries no emotion, a light guess from the words may move the face a little. The person can turn that off.

A character that lacks a face gets the nearest one it has. A face named like the emotion itself is used first, then these, in order: laughing, proud: happy, relaxed. Happy: relaxed. Worried: sad, surprised. Surprised: happy. Curious: surprised, happy, relaxed. Thinking: relaxed, sad. Shy, calm: relaxed, happy. Annoyed: angry, sad. VRM 0 names (joy, sorrow, fun) are read as their VRM 1 names (happy, sad, relaxed).

## What the server must add

1. Add the instruction below to the system prompt of every request that comes from ArtyBox, only there. Other clients would show the tags as text. ArtyBox sends no marker for this today, so the server has to decide it by a setting or by the route.
2. Pass the tags through unchanged in `delta.content`, in the place where the model wrote them. Or take them out of the text and send them as events, in the same place in the stream.
3. Remove the tags from everything the server keeps or uses itself: saved history, titles, search, memory and voice. The history ArtyBox sends back has no tags, so the instruction must be there on every turn. `POST /v1/speech` only gets clean text from ArtyBox.
4. For outfits, list the ids and names of the outfits of the character that is served, taken from the `outfits` of its `artybox-addons.json`. Leave the outfit line out when there are none. ArtyBox never tells the server about add-ons a person opened in the browser.
5. Compare its own list of names with [emotions.json](emotions.json) in a test.

The instruction for the model:

```
Before a sentence that carries a feeling, write one tag: [[emotion:NAME STRENGTH]].
NAME is one of: neutral, happy, laughing, sad, worried, surprised, curious, thinking, proud, shy, annoyed, calm.
STRENGTH is a number from 0 to 1. Use a tag only when the feeling changes, at most one per sentence.
Now and then, when it fits, you may write [[gesture:NAME]] before a sentence. NAME is one of: wave, nod, shake, tilt, bounce.
If the person asks for other clothes, you may write [[outfit:ID]] once. ID is one of: <ids>. The person is asked first, so do not say that you have changed.
Copy the tags exactly, use no other tags, and never mention or explain them.
```

To see it without a real server, run `npm run dev:fake` and send a message with the word "feelings".
