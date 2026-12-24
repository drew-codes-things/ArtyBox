# Memory

ArtyBox can show what the server remembers about its owner, and let the owner edit, forget and undo. The client code is `src/memory/feed.ts` and `src/memory/panel.ts`.

This follows the description of Arty's own routes. ArtyBox was tried against `scripts/fake-brain.mjs`, which copies them, and not yet against a real Arty.

## What the server does

All routes use the same authorisation and CORS rules as the chat route. Arty sends no CORS headers, so with it the page has to come from the same address, or from the ArtyBox desktop window. Any other server is asked with `OPTIONS` first by a page on another address: it has to allow `GET`, `POST`, `PATCH` and `DELETE`, and the `If-Match` and `X-Arty-Via` headers besides those of the chat route.

Every answer on these routes has `Cache-Control: no-store`, errors included.

| Route | Sent | Answer |
|---|---|---|
| `GET /v1/artybox/memory` | nothing | whose session it is and what can be changed, no facts |
| `GET /v1/artybox/memory/facts` | nothing | the facts |
| `PATCH /v1/artybox/memory/facts/{id}` | `If-Match` and `{ "text": "New words" }` | `undo`, or `{}` when the words were the same |
| `DELETE /v1/artybox/memory/facts/{id}` | `If-Match` | `undo` |
| `POST /v1/artybox/memory/undo` | `{ "undo": "undo_1" }` | `{}` |

### Whose session it is

An approved device key is the owner's. Arty's own key is shared with its bots, so with that key a request is the owner's only when it names its app in the `X-Arty-Via` header:

| Name | Sent by |
|---|---|
| `desktop` | the ArtyBox desktop window, and the page inside the Arty desktop app |
| `android` | the page inside the Android app |
| `iphone` | the page that Arty serves, on an iPhone or on an iPad that says it is one |
| `web` | any other browser |

ArtyBox cannot tell the two kinds of key apart, so it sends the name with every request on these routes. The name is only what the caller says and proves nothing.

`GET /v1/artybox/memory`:

```json
{ "session": "owner", "can": ["edit", "forget"] }
```

| Field | Meaning |
|---|---|
| `session` | `owner` for the owner. Any other text keeps the panel closed: Arty says `other`, with an empty `can`. |
| `can` | Which of `edit` and `forget` the server allows. A button is shown only for those. |

`GET /v1/artybox/memory/facts`:

```json
{
  "facts": [
    { "id": "fact_1", "version": "7", "entity": "Sam", "text": "Prefers tea to coffee.", "learned_at": "2026-12-03T18:20:00Z", "source": "picked out of a chat" },
    { "id": "fact_2", "version": "3", "entity": "Sam", "text": "Has a cat called Biscuit.", "learned_at": "2026-11-21T09:05:00Z", "source": "saved by Arty with its memory tools" },
    { "id": "fact_3", "version": "1", "entity": "Biscuit", "text": "Is afraid of the vacuum cleaner." }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | 1 to 128 letters, digits, `_` or `-`. |
| `version` | 1 to 128 letters, digits, `.`, `_` or `-`. A new one every time the fact changes, never used again for that fact. A fact without one is shown, but cannot be edited or forgotten. |
| `entity` | The name the fact is saved under. It tells two facts with the same words apart. A fact without one is shown too. |
| `text` | The fact in plain words, within the limits below. |
| `learned_at` | Optional. A date, or a date and time with its time zone. |
| `source` | Optional. From what it was learned, in plain words. |

### Edit and forget

`PATCH` and `DELETE` send the version the person was looking at, in double quotes: `If-Match: "7"`. When the fact has another version now, nothing is changed and the answer is 412. ArtyBox then reads the list again and shows the newer text beside the words the person typed.

An edit here or on Arty's memory page keeps the `id`. A fact that is reworded any other way, such as in a chat, is a new fact with a new `id`, so an edit or a forget of the old one is 404, the same as for a fact that was forgotten. ArtyBox says that it can be either.

Words that are already saved under the same name are 409. ArtyBox says so and keeps the draft.

An answer to an edit or a forget that can be undone, with an `undo` of at most 200 characters:

```json
{ "undo": "undo_1" }
```

A 2xx means that the change is made, not that it is planned: ArtyBox reads the list next and only says "Forgotten" when the fact is no longer in it.

### Undo

- An `undo` puts one fact back as it was before the change: the same `id` and text, and a new `version`.
- Only the latest change can be undone, once, for 10 minutes. After that the answer is 404.
- The server keeps it in its own memory and not on disk, so a restart loses it. The answer is 404 then too.
- It works only for the session that made the change: the same device key, or the same one of Arty's own keys with the same app name. For any other the answer is 404, the same as for one that never existed.
- When the fact was changed again meanwhile, nothing is changed and the answer is 409.
- A forgotten fact is gone for good after the 10 minutes, at the next change or when the server restarts. An edit leaves the old words in the history, as on Arty's memory page.

### Text

A text has 1 to 2000 characters, counted as Unicode code points. A fact is one line, so line feeds and tabs are saved as single spaces. These are not allowed:

- other control characters (U+0000 to U+0008, U+000B to U+001F, U+007F to U+009F) and unpaired surrogates,
- line and paragraph separators (U+2028, U+2029),
- characters that set or reverse the direction of text (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069),
- characters that cannot be seen (U+200B, U+2060 to U+2065, U+206A to U+206F, U+FEFF).

The joiners U+200C and U+200D are allowed, because some languages and emoji need them. A text of only spaces and characters that cannot be seen counts as empty. A text that looks like a password, key, code or card detail is refused too.

### What the server refuses by itself

ArtyBox checks most of this before it sends, but anyone with a key can ask without ArtyBox.

| Answer | When |
|---|---|
| 401 | The key is missing or wrong. |
| 403 | The facts, a change or an undo in a session that is not the owner's, decided again on every request. |
| 400 | A text that is missing, empty, too long, holds a character that is not allowed or looks like a secret, or a body that is not JSON. |
| 404 | A fact that was forgotten or reworded elsewhere, or an `undo` that is gone. |
| 405 or 501 | A change that is not in `can`. |
| 409 | An edit to words that are already saved under the same name, or an undo of a fact that changed meanwhile. |
| 412 | An edit or a forget with an old version. |
| 428 | An edit or a forget without `If-Match`. |
| 503 | The memory store is down. |

- An answer can hold a `warning`, a plain sentence for the owner. ArtyBox does not show it yet.
- Released Arty apps add the key only on listed paths. Until an app lists these, the button stays hidden inside it.

## What the client does with it

- Asks `GET /v1/artybox/memory` once per connection. The button appears only after a valid answer. A plain chat server is never asked.
- Asks again when the menu is opened if the server failed to answer.
- Asks for the session again each time the panel is opened, before it asks for the facts.
- Asks for the session again when the window comes back to the front and before each change. When it is no longer the owner's, or the server does not say, nothing is sent. On coming back to the front the panel also closes, and the notice says when a draft or a change that was not sent is lost, without showing the words.
- Reads the first 1000 facts and says when there were more. Entries it cannot use are counted, not shown.
- Shows the name a fact is saved under in the list, in the question before forgetting and to a screen reader.
- Searches the text, the name and the source on the device: the words typed in the search box are not sent.
- Shows facts as plain text. The characters listed under Text are removed, and a fact with nothing left to see counts as one it cannot use.
- Puts a draft on one line and shows that line before it is sent. Words that come back on one line, or with accents composed another way, count as the ones typed.
- Reads the list again after every change, whatever the answer was, and says what the list shows now. After no answer, a 408 or a status from 502 up it says that the change may still come when the list does not show it.
- Keeps the typed words when the fact changed or went away meanwhile, until the person drops them or the panel closes.
- Asks before every edit and every forget, and sends one change at a time. Only the latest change can be undone, while the panel stays open.
- Closes after a 401 or 403, also when another request of the page finds that the key is refused. When that was the answer to a change, or to reading the list after one, the notice says when typed words are lost and when the change was not made or may not have been. It gives up on a request after 10 seconds and refuses redirects.
- Stores nothing. Closing the panel, Exit, leaving the page or changing the connection clears the facts, the search, the draft and the undo.
- Says that a change was not sent when the panel is closed before it was, and that it may not have been made when the panel is closed after that and the answer is not a yes.
- Has no button, list or request in the desktop pet. The desktop app refuses these routes for the pet's window too, by the decoded path and in any spelling, and refuses an address it cannot decode.
- Cannot be opened while stream output is on, also while it is hidden, or in photo mode. Starting either closes it. A picture of the whole screen taken by another program is outside its control.
