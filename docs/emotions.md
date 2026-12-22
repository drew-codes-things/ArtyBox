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
- Strength is `0`, `1` or a decimal from 0 to 1 such as `0.7`. The length is a number followed by `s`, moved into 0.5 to 15. Both are optional. In a tag any other setting is ignored, so a strength out of range counts as left out and becomes 0.6.
- An outfit tag takes the id and nothing else. With anything more it is removed and does nothing.
- The mark after the keyword is `:`, `=` or `：`. Capital letters and spaces or tabs, any number of them, do not matter. A tag is on one line and at most 120 characters long.
- It may be split over any number of stream chunks.

ArtyBox removes tags before the text is shown, spoken, announced, reported as heard or put in the history it sends back. Only tags with two opening brackets are read. After a removed tag one space or tab goes too when there is already one before it or the tag began a line, and a tag alone on its line takes the line break with it. Other line breaks and indentation stay.

Code stays exactly as written, tags included: text between backticks on one line, and blocks fenced with three or more backticks or tildes at the start of a line. A single backtick with no partner turns tags off until the end of its line.

A tag that is damaged but clearly meant as one is removed. "Wrongly spelled" means one slip (a letter missing, added, changed or swapped) after a correct first letter, in a word of four letters or more. A keyword with a bigger mistake is not recognised and stays visible, so send the exact keywords. A tag built around another tag is removed too: the inner one is taken out first and what is left is read again, to a depth of 8.

Each row below is checked against the code. `\n` stands for a line break.

| Written in the reply | Shown | Effect |
|---|---|---|
| `[[emotion:happy]] Hi` | `Hi` | emotion happy 0.6 5s |
| `[[ Emotion : HAPPY , 1 , 2.5S ]] Hi` | `Hi` | emotion happy 1 2.5s |
| `[[   emotion:happy]] Hi` | `Hi` | emotion happy 0.6 5s |
| `[[emotion=happy]] Hi` | `Hi` | emotion happy 0.6 5s |
| `[[emotion:happy 7]] Hi` | `Hi` | emotion happy 0.6 5s |
| `[[emotion:happy 900s]] Hi` | `Hi` | emotion happy 0.6 15s |
| `[[gesture:nod]] Hi` | `Hi` | gesture nod |
| `[[outfit:red-dress]] Hi` | `Hi` | outfit red-dress |
| `A [[emotion:hapy]] b` | `A b` | none |
| `A [[emotion:sleepy]] b` | `A b` | none |
| `A [[emotoin:joyful]] b` | `A b` | none |
| `A [[emotoin happy]] b` | `A b` | none |
| `A [[outfit:bad id]] b` | `A b` | none |
| `A [[emotion:happy] b` | `A b` | none |
| `A [[emotion:happy [[gesture:nod]]]] b` | `A b` | none |
| `A [[emo[[gesture:nod]]tion:sad]] b` | `A b` | gesture nod, emotion sad 0.6 5s |
| `A [[emotion:happy I am glad.\nNext` | `A I am glad.\nNext` | none |
| `[[emotion:happy]]\n\n    code` | `\n    code` | emotion happy 0.6 5s |
| `a\n[[gesture:nod]]\n    b` | `a\n    b` | gesture nod |
| `A [[emotion:happy I am glad.` | `A [[emotion:happy I am glad.` | none |
| `A [[emotion:happy]` | `A [[emotion:happy]` | none |
| `A [[emo` | `A [[emo` | none |
| `if [[` | `if [[` | none |
| `[outfit: red]` | `[outfit: red]` | none |
| `[Emotion: happy](https://example.test)` | `[Emotion: happy](https://example.test)` | none |
| `[[Home page]] [[happy]] [[note:happy]] a[[0]]` | `[[Home page]] [[happy]] [[note:happy]] a[[0]]` | none |
| `` `[[gesture:nod]]` `` | `` `[[gesture:nod]]` `` | none |
| `` ```\n[[emotion:happy]]\n``` `` | `` ```\n[[emotion:happy]]\n``` `` | none |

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

A cue of type `move` describes a new motion. It has no tag, so it can only be sent as an event; see [gestures.md](gestures.md).

## What ArtyBox does with a cue

- **Feelings** follow the sentences and blend over about 0.3 s. One lasts for its length, until the next one, or until the reply is stopped. `neutral` ends the one before it. While the character speaks the face is shown at half size and never blocks the mouth shapes.
- **Gestures** play only when nothing else moves the body, at least 8 s after the last gesture a reply asked for, and never the same one a reply asked for last. Movements ArtyBox makes by itself, such as the head tilt on sending, do not count for either rule. A wave or a bounce also has a 45 s pause, however it was started. A gesture that cannot start within 1.5 s is dropped. With reduced motion or in portrait mode none play.
- **Outfits**: ArtyBox asks "Change into the outfit "Evening dress"?" with the name from the character's own outfit list, and changes only after a yes, every time. The question goes away on Stop, on the next message and when the character changes. At most one question per reply. An id the character does not have, or is already wearing, is ignored and does not use up that question. In portrait mode no outfit is asked about. For a character served by Arty, only outfits without `items` can be worn this way.
- A remark beside a playing file uses at most one feeling, at strength 0.5 or less, and one `nod` or `tilt` every 3 minutes. Its request has an empty outfit list and an open outfit question stays.
- At most 40 cues are used per reply.
- Stop, Escape, talking over her, a new message and Exit clear everything that is waiting at once.
- If a reply carries no emotion, a light guess from the words may move the face a little. The person can turn that off.

A character that lacks a face gets the nearest one it has. A face named like the emotion itself is used first, then these, in order: laughing, proud: happy, relaxed. Happy: relaxed. Worried: sad, surprised. Surprised: happy. Curious: surprised, happy, relaxed. Thinking: relaxed, sad. Shy, calm: relaxed, happy. Annoyed: angry, sad. VRM 0 names (joy, sorrow, fun) are read as their VRM 1 names (happy, sad, relaxed).

## How a server knows the page reads tags

When the server type is Arty, the chat request for a reply carries one extra field. A film remark request carries it too, and the request the Moves panel makes does not. A plain server is sent nothing, and a server that does not know the field can ignore it.

```json
{"reply_tags":{"version":1,"outfits":["day","evening"]}}
```

When the page can show a move at that moment, the field also holds `"moves": true`:

```
{"reply_tags":{"version":1,"outfits":["day","evening"],"moves":true}}
```

It is there only while a character is loaded, nothing else holds its body, reduced motion is off and the page is not in portrait mode. Otherwise it is left out, never `false`. Film remarks never carry it. Send a `move` cue only for a request that has it, and only when the person asks for a move or one clearly fits. The format, an example event and the limits are in [gestures.md](gestures.md).

`outfits` holds the ids the reply can ask for at that moment: outfits without `items` of the character served by Arty that is on screen, including the one being worn. They are plain ids (the form described above), at most 32. The list is empty in portrait mode, for a character loaded from a file or an add-on folder, and before a character has loaded. Ids from add-ons a person opened in the browser are never sent.

## What the server must add

1. Add the instruction below to the system prompt of a request only when its body has `reply_tags`. Other clients would show the tags as text.
2. Pass the tags through unchanged in `delta.content`, in the place where the model wrote them. Or take them out of the text and send them as events, in the same place in the stream.
3. Remove the tags from everything the server keeps or uses itself: saved history, titles, search, memory and voice. The history ArtyBox sends back has no tags, so the instruction must be there on every turn. `POST /v1/speech` only gets clean text from ArtyBox.
4. For outfits, list the ids in `reply_tags.outfits`, with names taken from the `outfits` of the character's `artybox-addons.json` if the model needs them. Leave the outfit line out when the list is empty.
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
