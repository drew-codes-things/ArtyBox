# Memory

ArtyBox can show what the server remembers about its owner, and let the owner edit, forget and undo. The client code is `src/memory/feed.ts` and `src/memory/panel.ts`.

These routes and the shape of every answer are ArtyBox's proposal. They were written without a server to check them against, so compare them with your server before relying on them.

## What the server needs to add

All routes use the same authorisation and CORS rules as the chat route. A browser on another address asks with `OPTIONS` first; allow `GET`, `POST`, `PATCH` and `DELETE`, and the `If-Match` header besides those of the chat route.

Send `Cache-Control: no-store` with every answer on these routes, errors included.

| Route | Sent | Answer |
|---|---|---|
| `GET /v1/artybox/memory` | nothing | whose session it is and what can be changed, no facts |
| `GET /v1/artybox/memory/facts` | nothing | the facts |
| `PATCH /v1/artybox/memory/facts/{id}` | `If-Match` and `{ "text": "New words" }` | any 2xx, with `undo` if it can be undone |
| `DELETE /v1/artybox/memory/facts/{id}` | `If-Match` | any 2xx, with `undo` if it can be undone |
| `POST /v1/artybox/memory/undo` | `{ "undo": "undo_1" }` | any 2xx |

`GET /v1/artybox/memory`:

```json
{ "session": "owner", "can": ["edit", "forget"] }
```

| Field | Meaning |
|---|---|
| `session` | `owner` when only the owner uses this session. Any other text, such as `shared` or `guest`, keeps the panel closed. |
| `can` | Which of `edit` and `forget` the server allows. A button is shown only for those. |

`GET /v1/artybox/memory/facts`:

```json
{
  "facts": [
    { "id": "fact_1", "version": "7", "text": "Prefers tea to coffee.", "learned_at": "2026-12-03T18:20:00Z", "source": "A chat about breakfast" },
    { "id": "fact_2", "version": "3", "text": "Has a cat called Biscuit.", "learned_at": "2026-11-21" },
    { "id": "fact_3", "version": "1", "text": "Is learning to play the ukulele." }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | 1 to 128 letters, digits, `_` or `-`. |
| `version` | 1 to 128 letters, digits, `.`, `_` or `-`. A new one every time the fact changes, never used again for that fact. A fact without one is shown, but cannot be edited or forgotten. |
| `text` | The fact in plain words, within the limits below. |
| `learned_at` | Optional. A date, or a date and time with its time zone. |
| `source` | Optional. From what it was learned, in plain words. |

### Edit and forget

`PATCH` and `DELETE` send the version the person was looking at, in double quotes: `If-Match: "7"`. Compare it and make the change in one step, so that nothing can come in between. When the fact has another version now, change nothing and answer 412. ArtyBox then reads the list again and shows the newer text beside the words the person typed.

An answer to an edit or a forget that can be undone, with an `undo` of at most 200 characters:

```json
{ "undo": "undo_1" }
```

A 2xx means that the change is made, not that it is planned: ArtyBox reads the list next and only says "Forgotten" when the fact is no longer in it.

### Undo

- An `undo` puts one fact back as it was before the change: the same `id` and text, and a new `version`.
- Only the latest change can be undone, once, for 10 minutes. After that answer 404.
- It works only in the owner session that made the change. In any other session of the owner answer 404, the same as for one that never existed.
- When the fact was changed again meanwhile, or its `id` is in use again, change nothing and answer 409.
- Deleting for good happens at the latest when the 10 minutes are over. Say so where you describe what is kept.

### Text

A text has 1 to 2000 characters, counted as Unicode code points. Line feeds and tabs are allowed. These are not:

- other control characters (U+0000 to U+0008, U+000B to U+001F, U+007F to U+009F) and unpaired surrogates,
- line and paragraph separators (U+2028, U+2029),
- characters that set or reverse the direction of text (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069),
- characters that cannot be seen (U+200B, U+2060 to U+2065, U+206A to U+206F, U+FEFF).

The joiners U+200C and U+200D are allowed, because some languages and emoji need them. A text of only spaces and characters that cannot be seen counts as empty.

### What the server must refuse by itself

ArtyBox checks most of this before it sends, but anyone with a key can ask without ArtyBox.

| Answer | When |
|---|---|
| 401 | The key is missing or wrong. |
| 403 | The facts, a change or an undo in a session that is not the owner's, decided again on every request. |
| 400 | A text that is missing, empty, too long or holds a character that is not allowed, or a body that is not JSON. |
| 404 | A fact or an `undo` that is gone. |
| 405 or 501 | A change that is not in `can`. |
| 409 | An undo of a fact that changed meanwhile. |
| 412 | An edit or a forget with an old version. |
| 428 | An edit or a forget without `If-Match`. |

- Released Arty apps add the key only on listed paths. Until an app lists these, the button stays hidden inside it.

## What the client does with it

- Asks `GET /v1/artybox/memory` once per connection. The button appears only after a valid answer. A plain chat server is never asked.
- Asks again when the menu is opened if the server failed to answer.
- Asks for the session again each time the panel is opened, before it asks for the facts.
- Asks for the session again when the window comes back to the front and before each change. When it is no longer the owner's, or the server does not say, nothing is sent. On coming back to the front the panel also closes.
- Reads the first 1000 facts and says when there were more. Entries it cannot use are counted, not shown.
- Searches on the device: the words typed in the search box are not sent.
- Shows facts as plain text. The characters listed under Text are removed, and a fact with nothing left to see counts as one it cannot use.
- Reads the list again after every change, whatever the answer was, and says what the list shows now. After no answer, a 408 or a status from 502 up it says that the change may still come when the list does not show it.
- Keeps the typed words when the fact changed or went away meanwhile, until the person drops them or the panel closes.
- Asks before every edit and every forget, and sends one change at a time. Only the latest change can be undone, while the panel stays open.
- Closes after a 401 or 403, also when another request of the page finds that the key is refused, gives up on a request after 10 seconds and refuses redirects.
- Stores nothing. Closing the panel, Exit, leaving the page or changing the connection clears the facts, the search, the draft and the undo.
- Cannot be opened while stream output is on, also while it is hidden, or in photo mode. Starting either closes it. A picture of the whole screen taken by another program is outside its control.
