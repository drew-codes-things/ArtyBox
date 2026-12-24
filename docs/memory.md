# Memory

ArtyBox can show what the server remembers about its owner, and let the owner edit, forget and undo. The client code is `src/memory/feed.ts` and `src/memory/panel.ts`.

These routes and the shape of every answer are ArtyBox's proposal. They were written without a server to check them against, so compare them with your server before relying on them.

## What the server needs to add

All routes use the same authorisation and CORS rules as the chat route. A browser on another address asks with `OPTIONS` first; allow `GET`, `POST`, `PATCH` and `DELETE`.

| Route | Sent | Answer |
|---|---|---|
| `GET /v1/artybox/memory` | nothing | whose session it is and what can be changed, no facts |
| `GET /v1/artybox/memory/facts` | nothing | the facts |
| `PATCH /v1/artybox/memory/facts/{id}` | `{ "text": "New words" }` | any 2xx, with `undo` if it can be undone |
| `DELETE /v1/artybox/memory/facts/{id}` | nothing | any 2xx, with `undo` if it can be undone |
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
    { "id": "fact_1", "text": "Prefers tea to coffee.", "learned_at": "2026-12-03T18:20:00Z", "source": "A chat about breakfast" },
    { "id": "fact_2", "text": "Has a cat called Biscuit.", "learned_at": "2026-11-21" },
    { "id": "fact_3", "text": "Is learning to play the ukulele." }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | 1 to 128 letters, digits, `_` or `-`. |
| `text` | The fact in plain words. |
| `learned_at` | Optional. A date, or a date and time with its time zone. |
| `source` | Optional. From what it was learned, in plain words. |

An answer to an edit or a forget that can be undone, with an `undo` of at most 200 characters:

```json
{ "undo": "undo_1" }
```

- Refuse the facts and every change with 403 in a session that is not the owner's. ArtyBox keeps its panel closed, but only the server can keep the facts from someone who asks for them another way.
- Answer 404 for a fact or an `undo` that is gone.
- Released Arty apps add the key only on listed paths. Until an app lists these, the button stays hidden inside it.

## What the client does with it

- Asks `GET /v1/artybox/memory` once per connection. The button appears only after a valid answer. A plain chat server is never asked.
- Asks again when the menu is opened if the server failed to answer.
- Asks for the session again each time the panel is opened, before it asks for the facts.
- Reads the first 1000 facts and says when there were more. Entries it cannot use are counted, not shown.
- Searches on the device: the words typed in the search box are not sent.
- Shows facts as plain text. Control characters and characters that reorder text are removed.
- Asks before every edit and every forget, and sends one change at a time. Only the latest change can be undone, while the panel stays open.
- Closes after a 401 or 403, gives up on a request after 10 seconds and refuses redirects.
- Stores nothing. Closing the panel, Exit, leaving the page or changing the connection clears the facts, the search, the draft and the undo.
- Cannot be opened while stream output is on, also while it is hidden, or in photo mode. Starting either closes it. A picture of the whole screen taken by another program is outside its control.
