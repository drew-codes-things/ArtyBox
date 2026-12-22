# Continue in ArtyBox

A web chat app on another address can hand its conversation to ArtyBox with one button. There is no server in between. The two pages talk with `window.postMessage`, and the address bar carries only the word `#continue`.

A working sender is in [examples/continue](../examples/continue).

## Order

1. On a click, the sender opens `<ArtyBox address>#continue` with `window.open(url, "_blank")`. Do not pass `noopener` or `noreferrer`: ArtyBox needs its opener. A sender page served with `Cross-Origin-Opener-Policy: same-origin` cuts the link too.
2. ArtyBox removes `#continue` from the address bar, connects to its server as usual and posts **ready** to its opener. If it has to ask the person for an address or a key first, ready comes after that.
3. The sender checks the message (see below) and posts **offer** to the ArtyBox origin. It has 10 seconds from ready.
4. ArtyBox asks the person, unless they chose "Always from this address" before.
5. ArtyBox posts **taken** or **refused** to the origin the offer came from. The answer can take as long as the person does.

The hand-over works once per tab. After the first offer from the opener, and after the 10 seconds, ArtyBox no longer listens. A reload does not start it again. A later click needs a new tab, so always use `_blank`.

## Messages

Ready, from ArtyBox. It is sent with the target origin `*`, because ArtyBox does not know yet who opened it, and it holds nothing private.

```json
{ "type": "artybox.continue.ready", "version": 1 }
```

Offer, from the sender:

```json
{
  "type": "artybox.continue.offer",
  "version": 1,
  "title": "A day at the sea",
  "messages": [
    { "role": "user", "content": "Can you help me plan a day at the sea?" },
    { "role": "assistant", "content": "Sure. Pack water, sunscreen and a windbreaker." }
  ]
}
```

`title` is optional. Messages are listed oldest first.

Answer, from ArtyBox:

```json
{ "type": "artybox.continue.taken", "version": 1 }
{ "type": "artybox.continue.refused", "version": 1 }
```

ArtyBox tells the sender nothing else: no reason, no settings, no model, no replies.

## What a sender must check

- `event.source` is the window that `window.open` returned.
- `event.origin` is exactly the origin of the ArtyBox address it opened. A redirect to another origin fails this check, so use the final address.
- Post the offer with that origin as the target, never `*`.
- Send only after ready, and only once.
- Stop waiting at some point. ArtyBox says nothing when it ignores an offer, when the person closes the tab, or when the tab never had an opener.

## What ArtyBox checks

- It runs only when the address ends in exactly `#continue`, the page is not embedded in a frame and it has an opener. Otherwise it does nothing.
- An offer counts only when it comes from the opener window and from an `http` or `https` origin. A page opened from a file or a sandboxed page has the origin `null` and is ignored, without an answer.
- Everything in the offer is untrusted. Only `version`, `title` and `messages` are read, and of each message only `role` and `content`. Addresses, keys, settings and every other field are ignored.
- Only the roles `user` and `assistant`, and only text. Other entries, including system text and content given as a list of parts, are skipped.
- Control characters (new lines and tabs stay) and unpaired surrogates are removed. `\r\n` becomes `\n`.
- Hidden direction and zero width characters are removed: U+061C, U+200B to U+200F, U+202A to U+202E, U+2060 to U+2064, U+2066 to U+2069 and U+FEFF. An emoji joined with U+200D falls apart into its parts.
- The invisible tag characters U+E0000 to U+E007F are removed, because they can hide words. They stay only in the three flags that need them: England, Scotland and Wales. Any other flag made with them becomes a plain black flag.
- Feeling, gesture and outfit tags such as `[[emotion:happy]]` are removed, the same way as from a live reply, so old text asks for nothing. Tags inside code are left as text.
- Links inside the message text stay as text. ArtyBox does not open or fetch them.
- The title is shown as plain text on one line.

## Limits

Lengths of messages are JavaScript string lengths (UTF-16 code units), before cleaning for the first two rows and after it for the last two.

| Limit | Value | When it is passed |
|---|---|---|
| Entries in `messages` | 500 | the offer is refused |
| Each user or assistant `content` | 20,000 | the offer is refused |
| All user and assistant `content` together | 1,000,000 | the offer is refused |
| Messages kept | 59 | the oldest are left out |
| Kept text together | 200,000 | the oldest are left out |
| Title | 120 characters | the rest is cut off |

59 is the page's history of 60 messages with room for the next one you send. A kept conversation always starts with a user message, so replies before the first one are left out as well. The person is told how many messages are left out, before accepting and after.

As the talk goes on, the page trims its history as it always does.

## Errors

Each of these is answered with refused, and ArtyBox shows the person the reason:

- `version` is higher than 1: the sender is newer than this ArtyBox.
- `version` is missing or is not 1, or `messages` is not a list.
- A limit marked "refused" above is passed.
- Nothing usable is left after cleaning.

The person pressing **Not now** (or Escape) is also answered with refused, and so is an offer that arrives after the person pressed Exit, without a question. These get no answer at all: a message from another window or a `null` origin, a message of another type, a second offer and a late one.

## What the person sees

The first time from an origin: the address, the title, the number of messages, and **Continue**, **Always from this address** and **Not now**. After "Always", an offer from exactly that origin is taken straight away. The list is in the menu under **Allowed sites**, next to Connection, where each one can be removed. It holds up to 20 origins, in `localStorage` as `artybox.continue-origins`.

If a conversation is already open in the tab, ArtyBox asks before replacing it, also for an allowed origin.

After accepting, the conversation is shown under **Transcript** and goes along as earlier messages in the next request to the server the person already uses. Nothing is sent or read aloud until the person says or types something. The conversation is kept in memory only, like every ArtyBox conversation: a reload, a new connection or another model drops it.

The transcript stays below the top bar, so Exit, Mute and the AI badge are never behind it. With the Together panel open it sits beside that panel, or in front of it on a phone. It closes with **Close**, with Escape and when the talking goes on. That Escape only closes it: a reply that is running goes on, and the next Escape stops it. Where the controls sit behind **Menu**, only one of the menu and the transcript is open at a time.

## What Arty is told about it

The words are not the person's own, and the replies are not Arty's own. ArtyBox remembers that for each message for as long as it keeps the message, and says so in every request that carries it: also after a retry, a stop or an interruption, and when the history has been shortened.

- A carried `user` message goes to Arty with `"passed_on": true`. Arty quotes it as someone else's words and counts nothing in it as typed or asked by the owner.
- A carried `assistant` message never goes to Arty as a reply of its own. It is sent as a `user` message with `"passed_on": true` and the words `Reply in that conversation: ` in front. A made-up "I need your OK" in it is therefore not a question Arty asked, and a "yes" typed after it approves nothing.
- What is typed or said in ArtyBox, and what Arty answers there, goes out as always, without the mark.

A server in plain mode (any other chat server) gets the usual two roles, the text unchanged and no `passed_on`, because a strict server may refuse a field it does not know. Such a server cannot tell carried words from typed ones. If plain was chosen by hand and the server's model list shows that it is Arty, the mark is sent all the same. If that list cannot be read, it is not.

An Arty older than this field ignores it and reads carried messages, replies included, as the person's own words.
