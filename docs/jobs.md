# Background job list

ArtyBox shows its job helper from one read-only route. A server without it shows nothing. The client code is `src/helper/feed.ts`.

## What the server needs to add

`GET {baseUrl}/v1/artybox/jobs`, with the same authorisation and CORS rules as the chat route, answering:

```json
{
  "jobs": [
    { "id": "job_1", "title": "Tidy the photo folder", "state": "running" },
    { "id": "job_2", "title": "Which album first?", "state": "question" },
    { "id": "job_3", "title": "Send the summary", "state": "approval" },
    { "id": "job_4", "title": "Back up the notes", "state": "done" },
    { "id": "job_5", "title": "Fetch the calendar", "state": "failed" }
  ]
}
```

With nothing to list:

```json
{ "jobs": [] }
```

| Field | Meaning |
|---|---|
| `id` | Text of 1 to 64 characters that stays the same for the life of the job. |
| `title` | A short title that is safe to show on screen and to be read aloud by a screen reader. It must never hold results, file contents, paths, keys or anything else private. |
| `state` | `running`, `question`, `approval`, `done` or `failed`. |

- Return only the jobs of the signed-in person. ArtyBox shows whatever it is given and does not filter by person.
- Give each job its own `id`. When two valid entries share one, the first is used and the rest are ignored.
- Keep a `done` or `failed` job listed for at least 30 seconds, then drop it. A job that just disappears is not shown as a success.
- Answer `{ "jobs": [] }` when nothing runs.
- Put the jobs that wait for the person first, then the newest: only the first 50 are read.
- Leave out queued jobs, and drop a cancelled job at once: neither has a state of its own.
- Never give an `id` to a second job, not even after the first one has gone.
- A browser on another address sends an `OPTIONS` question first, because of the `Authorization` header. Answer it like the one for the chat route, with `GET` allowed.
- Released Arty apps add the key only on listed paths. The one to add is exactly `GET /v1/artybox/jobs`: that method and that path, with nothing under it, and the key goes nowhere else for this feature. Until an app has it, the helper stays hidden inside it.

## What the client does with it

- Asks every 2 seconds while something is shown and every 5 seconds otherwise. It does not ask while the page is hidden, after Exit, with the helper switched off or with a plain chat server.
- Has at most one request open, and stops it when the helper is switched off, the page is hidden or left, or the connection changes.
- Gives up on a request after 5 seconds.
- Refuses redirects, so answer on the path itself.
- After an answer it cannot use (any other error status, a redirect, a page that is not this list, a blocked or unreachable server) it asks at growing pauses, from 5 seconds up to 5 minutes.
- Stops asking after a readable 401, 403, 404, 405 or 501 until the connection changes or the page is reloaded.
- Changing the switch or the connection makes it ask again at once.
- Keeps the last view through short failures and clears it after 3 in a row.
- Reads only the three fields above and the first 50 valid jobs: entries with a bad `id` or `state`, and repeats, are skipped and not counted. Other fields are ignored.
- Shows the title as plain text, with control, invisible and direction characters removed, cut to 40 characters. A job with nothing left is shown as "Untitled job".
- Has a screen reader say the title of a new approval and of a finished job.
- Does not show jobs that had already finished when it first asked.

There is no way to answer a question or give an approval from ArtyBox.
