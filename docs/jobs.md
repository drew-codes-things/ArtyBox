# Background job list

ArtyBox shows its job helper from one read-only route. A server without it shows nothing. The client code is `src/helper/feed.ts`.

## What the server needs to add

`GET {baseUrl}/v1/artybox/jobs`, with the same authorisation and CORS rules as the chat route, answering:

```json
{
  "jobs": [
    { "id": "job_1", "title": "Tidy the photo folder", "state": "running" }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | Text of 1 to 64 characters that stays the same for the life of the job. |
| `title` | A short title that is safe to show on screen. It must never hold results, file contents, paths, keys or anything else private. |
| `state` | `running`, `question`, `approval`, `done` or `failed`. |

- List only the jobs of the signed-in person.
- Keep a `done` or `failed` job listed for at least 30 seconds, then drop it. A job that just disappears is not shown as a success.
- Answer `{ "jobs": [] }` when nothing runs.
- Released Arty apps add the key only on listed paths, so they need `/v1/artybox/jobs` added to that list. Until then the helper stays hidden inside them.

## What the client does with it

- Asks every 2 seconds while something is shown and every 5 seconds otherwise. It does not ask while the page is hidden, after Exit, with the helper switched off or with a plain chat server.
- Stops asking after 401, 403, 404, 405 or 501 until the connection changes or the page is reloaded.
- Keeps the last view through short failures and clears it after 3 in a row.
- Reads only the three fields above and the first 50 jobs. Other fields are ignored.
- Shows the title as plain text, with control and hidden formatting characters removed, cut to 40 characters.
- Does not show jobs that had already finished when it first asked.

There is no way to answer a question or give an approval from ArtyBox.
