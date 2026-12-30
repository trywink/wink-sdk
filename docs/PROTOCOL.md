# Wink protocol

What your app or page, Wink Cloud and your computer say to each other: what travels, what Wink Cloud can see, and which states, limits and errors there are.

To add Wink to a project you need none of this: follow the [installation guide](INSTALLATION.md). The exact bytes of the encryption, for whoever changes the SDK's code, are in the [sealed format](SEALED-FORMAT.md).

[Who takes part](#who-takes-part) · [What Wink Cloud can see](#what-wink-cloud-can-see) · [The messages](#the-messages) · [The light](#the-light) · [Pairing](#pairing) · [Changing or stopping a task](#changing-or-stopping-a-task) · [Limits](#limits) · [How long things wait](#how-long-things-wait) · [Errors](#errors) · [Requests](#requests) · [Compatibility](#compatibility)

## Who takes part

```
 Wink in your app  ◀── HTTPS / WSS ──▶  Wink Cloud  ◀── HTTPS / WSS ──▶  Wink on your computer  ◀──▶  your agent
```

| | What it does | What it keeps |
|---|---|---|
| **Wink**, the SDK | Captures, encrypts and sends each task, and shows what comes back | Its own keys, and the conversations of that device |
| **Wink Cloud** | Carries the messages from one side to the other | Encrypted messages, until they are delivered |
| **Wink on your computer** | Opens each task, starts your agent and sends back what it says | The keys of the channel. It decides which devices belong to it |

Both sides connect out, so nobody opens a port. The code calls Wink Cloud the *relay* and the computer the *host*.

A **channel** joins a project on the computer with the devices paired with it. A **device** is one installation of an app, or one web project in a browser. Each has its own keys and sees only its own conversations.

The life of a task:

1. Wink writes it as a small JSON document, encrypts it with its files and sends it.
2. Wink Cloud checks who sends it, its size and the quota, and hands it to the computer, at once or when it connects.
3. The computer opens it and answers `received`, and `working` when an agent takes it.
4. The agent's steps, notes and questions arrive as it says them. The person can reply, correct or cancel from the same screen.
5. It ends `done`, with the agent's reply, or `failed`, with the reason.

## What Wink Cloud can see

Only the device and the computer have the keys. Wink Cloud handles closed envelopes.

| It can see | It can never see |
|---|---|
| Who sends each message, to whom, when, of which kind and how big | The text of a task or of a reply |
| Which task a message follows, and whether a task was received or has finished | Screenshots, recordings and voice notes |
| Of each file, its size, whether it is an image, a video or audio, and how long it lasts | File names, the page's title, path and query, and the details of the app |
| Of the account, the GitHub user, the plan, what it has used, and its computers, channels and devices with the names given to them | The agent's name, its steps and its questions |
| Of each connection, its IP address, when it opens, the version of the SDK and, on the web, the browser and the site's origin, such as `https://staging.example.com` | |

If it failed, or if somebody broke into it, Wink Cloud could delay, lose or withhold messages, hand them over in another order, hand over a task that had been withdrawn, unpair a device, or say that the computer is connected when it is not. It cannot read a message, change it, make one up or pass off an old one as new. Nor can it add a device to a channel, because only the computer signs devices in. To stand between the two while they pair, it would have to guess the number that both screens show: one chance in a hundred million.

A channel starts with the name of its project's folder, and Wink Cloud can read it. Keys do not change while a pairing lasts: whoever got the keys of the computer or of a device could also read what was sent to it before, if they had kept the encrypted messages.

## The messages

There are four documents. Wink sends instructions, and the computer sends receipts, conversation entries and its presence. All are JSON, with times in ISO 8601 and UTC.

### Instruction

A task, or something that follows one.

```json
{
  "protocol": "wink/1",
  "id": "20261204T115839Z-3f2a",
  "createdAt": "2026-12-04T11:58:39Z",
  "text": "The badge is cut at the top. Give it a little more room.",
  "attachments": [{ "name": "capture.png", "contentType": "image/png", "size": 482113 }],
  "app": { "bundleId": "com.example.app", "name": "Example", "version": "1.0", "build": "42" },
  "device": { "model": "iPhone18,1", "system": "iOS 27.1", "locale": "es_ES" },
  "view": { "width": 402, "height": 874, "scale": 3 },
  "metadata": { "screen": "Checkout" }
}
```

| Field | |
|---|---|
| `protocol`, `id`, `createdAt`, `text` | Always there. The id is `YYYYMMDDTHHMMSSZ-xxxx`, the time in UTC and four hexadecimal digits, so ids sort by time. `text` may be empty when an attachment says it all |
| `kind` | `instruction`, the default, `message` (a reply in a conversation), `correction` or `cancellation` |
| `refersTo` | The task that a correction or a cancellation is about |
| `thread`, `answers`, `option` | On a message: the task that started the conversation, the question it answers, and which of its options was tapped, from 0. `text` is then that option's label |
| `attachments` | The [files](#attachments) that come with it |
| `app`, `device` | Where it comes from. On the web, `bundleId` is `web:<host>`, and the app's `version` and the device's `model` are `web` |
| `view` | The screen or the viewport, in points: `width`, `height` and `scale`, and on the web also `scrollX`, `scrollY`, `colorScheme` and `url`. `zone` is the area the person marked, `{x, y, width, height}` from the top left. Without it, it is all of it |
| `recording` | `kind` (`screen` or `page`), `duration` in seconds, and its `zone` |
| `metadata` | What the [app](SwiftUI.md#share-screen-context) or the [page](WEB.md#what-is-on-screen) passes to `Wink.screen`, as strings. Wink carries it untouched |
| `retryOf`, `inReplyTo` | The failed task that this one repeats, or the one whose reply it answers |

### Attachments

Only what Wink captures travels, nothing else.

| What | Files |
|---|---|
| A capture in an app | `capture.png`, with the strokes on it, already cut to the area |
| A capture of a page | `page.html`, a copy of the page as it was, and `strokes.svg`, the strokes over it. The computer makes the picture |
| A recording of the screen | `video.mp4` or `video.webm`, with the strokes on it. If `recording` has a `zone`, the computer cuts it |
| A recording of a page, on phones | `timeline.json`, and the page at each change: `frame-0001.html` and so on. The computer makes the video |
| A voice note, or the voice of a page recording | `voice.m4a`, `voice.webm` or `voice.ogg`, as it was recorded |

The copy of a page has no scripts, comments, passwords or hidden values. Styles, images and fonts of a local address go inside it while they fit. Public ones stay as links, which the computer asks for when it draws the page.

Each file is encrypted with a key of its own, which travels inside the message, in the attachment's [`file`](SEALED-FORMAT.md#attachments).

### Receipt

How a task or a message is going.

```json
{ "id": "20261204T115839Z-3f2a", "state": "done", "at": "2026-12-04T12:03:10Z", "by": "My agent",
  "reply": "Totals added under each column." }
```

| `state` | Means | Comes with |
|---|---|---|
| `received` | It is on the computer | |
| `working` | An agent is on it | `step`, if it says what it is doing |
| `done` | The agent has finished | `reply`, its answer, and `title`, a short name for the task. Both are optional |
| `failed` | It could not be done | `reason`, and perhaps `code` and `detail` |

Each state includes the ones before it, and a task never goes back: a late `received` changes nothing after `working`. `done` and `failed` are the end, and the last of them to arrive counts. A text measures at most 16,384 bytes, and a title 64 characters on one line.

When it is the computer that says no, `code` lets Wink say it in the person's language. Without a code, or with one it does not know, Wink shows `reason`, which the computer writes in English.

| `code` | What happened |
|---|---|
| `text_too_long`, `attachment_too_large`, `recording_too_long` | It is over a limit of the plan |
| `attachment_invalid`, `attachment_unreadable` | An attachment is not what it says, or could not be opened |
| `conversation_unknown` | What it follows is gone, or belongs to another device |
| `host_outdated` | Wink on the computer is older than the app |
| `task_damaged`, `task_unreadable` | The task arrived broken, or could not be read |
| `cancelled` | The person cancelled it. `detail` is the branch with its work, when it is kept |
| `agent_stopped`, `host_stopped` | The agent ended without finishing, or Wink was stopped on the computer. `detail` is the agent's log |
| `agent_interrupted` | Wink restarted on the computer while the agent worked |

### Conversation

What the agent says before the end, one entry at a time.

```json
{ "id": "20261206T193512Z-a1b2", "thread": "20261206T193320Z-9443", "at": "2026-12-06T19:35:12Z", "by": "My agent",
  "kind": "question", "text": "When should it open?", "options": ["Only the first time", "Always"] }
```

`thread` is the task that started the conversation.

| `kind` | |
|---|---|
| `step` | What it is doing now. It counts as `working` for the task or the message in `about` |
| `note` | Something it tells the person |
| `question` | It waits for an answer. `options` has up to 8 labels to tap. With `multiple` the person can choose several, which come back in one message, joined by commas. `header` is a tag of up to 12 characters. The person can always write instead |
| `task`, `message` | What the person sent from outside the app, for example from a terminal. `by` says who, `about` has its id, and `attachments` the names of its files, which stay on the computer |
| `reply`, `reason` | How a message sent from outside the app ended, done or failed. `about` has its id |

What the agent says can have Markdown, here and in the `note`, the `reason` and the `step` of a receipt: bold, italic, struck, code, titles, lists, quotes, tables and links of http and https. HTML is shown as text, and a picture as a link. `ui/markdown.json` has how every SDK reads it.

A question stays open until a message answers it, or until the person writes anything else in that conversation. The answer to what the app sent is not an entry: it comes in the receipt. A conversation is drawn in order of time.

### Presence

Whether somebody is there to take a task. The computer sends it when it changes, each time that it connects, and on demand when a device returns. It counts while the computer stays connected, for 24 hours at most from when it arrives.

```json
{ "at": "2026-12-16T10:15:30Z", "agent": "My agent", "attended": false, "reason": "The agent is busy.",
  "handles": { "captures": true, "recordings": true, "voice": true } }
```

`attended` says whether an agent can start now, and `reason` why not. `handles` says what the computer can take. Only the microphone waits for it: drawing, captures and recordings are always there.

## The light

With no task pending, a paired device opens the Inbox and Connections from local storage.
It shows the time of the last check and keeps the indicators dim. A new task, a pending delivery
or a manual check can reach Wink Cloud. The SDK sends no pings.

| Colour | Means |
|---|---|
| Red | Wink could not reach Wink Cloud |
| Orange | It does, but the computer is not connected |
| Yellow | The computer is connected, but no agent can take a task, or it has not said so yet |
| Green | An agent can take a task |

You can write and send under any colour. What cannot leave the device waits there, and what the computer cannot take yet waits in Wink Cloud.

## Pairing

1. The computer shows six digits, good for three minutes and for one device.
2. The person enters them in the app or the page.
3. Both screens show the same number of eight digits. The person compares them and confirms on both.
4. The computer hands over its invitation, encrypted, and signs the device in.

The six digits only find the computer. The number proves that nobody stands between the two: if it is different, cancel. From then on the device accepts messages from that computer alone. Its keys never leave it, so another address, port or browser profile is another device.

Each step is in the [sealed format](SEALED-FORMAT.md#pairing).

## Changing or stopping a task

While a task waits in Wink Cloud, Wink can replace it or withdraw it. A withdrawn task never reaches the computer, and the messages that followed it go with it.

Once the computer has it, Wink sends a `correction` or a `cancellation` that follows it. A cancellation stops the agent at once: the task ends `failed` with the code `cancelled`, and the cancellation itself ends `done`. Writing in the conversation afterwards takes the task up again.

After a cut, Wink sends the same encrypted bytes again until Wink Cloud answers, and the computer drops what it already has. So a task is never done twice. When Wink cannot know whether one arrived, it says so and does not send it again by itself.

## Limits

Only Wink Cloud sets them. They depend on the account's plan and can change without a new version of the SDK, so Wink always shows the ones in force.

### What a message may measure

Each session brings them in `policy`:

| Field | Limits |
|---|---|
| `textCharacters`, `textBytes` | The text, in characters as a person counts them and in bytes of UTF-8 |
| `textWireBytes` | A message without files, once encrypted |
| `video`, `audio`, `screenshot` | All the files of that type in a message, once encrypted, plus the message itself, in bytes |
| `videoSeconds`, `audioSeconds` | How long a recording or a voice note lasts |

Wink stops a recording at its limit and checks the rest before it sends. Until its first session it uses the numbers it was built with.

A message carries at most 32 files, a device has at most 20 tasks open at once, and the plan says how many devices a channel takes.

### How many messages

The free plan has a weekly quota for the whole account. `GET /usage` says what is left, or `404 unknown` on a plan without one:

```json
{ "media": 12, "mediaLimit": 100, "messages": 40, "limit": 200, "resetAt": 1798021500000 }
```

A message with attachments counts once in `media`, whatever it carries, and one of text alone in `messages`. The first ten messages of text alone that follow an open task are free. Withdrawing a task gives nothing back.

When something runs out, Wink Cloud answers `429 over_cap`, with `cap` and the time when it opens again, `retryAt`. Wink keeps the message and sends it then.

| `cap` | What ran out |
|---|---|
| `weekly_media`, `weekly_text` | The week's messages, with attachments or of text alone. One does not stop the other |
| `day`, `month`, `recordings` | The messages of the day or the month, or the recordings, on a plan that counts them so. `day` is also the answer to everything once an account has asked for all it may in a day |
| `service_media`, `service_tasks` | Wink Cloud has paused new attachments, or new tasks, for everybody. Open tasks go on |
| `space` | The files that wait for the computer fill the account's room. It has no `retryAt`: it opens when the computer takes one |

Wink treats any other `cap` the same way: it opens at `retryAt`.

## How long things wait

- **A message** leaves Wink Cloud as soon as it is delivered, and its files as soon as the computer has downloaded them. If nobody collects them, they go after 24 hours on the free plan, and after 7 days on the paid one and during the beta. Wink shows the task as expired.
- **The id of a delivered task**, with a hash and nothing of its content, stays until that same time, to recognise a repeat.
- **A pairing** that the computer does not finish lapses after 24 hours.
- **A session** lasts a day, and Wink signs in again when it needs another.

## Errors

A refusal always has this form. Programs read `error`. `message` is for people and may be missing. Some also bring `cap`, `retryAt`, `now`, `max` or `oldest`, with times in milliseconds since 1970.

```json
{ "error": "over_cap", "message": "…", "cap": "weekly_media", "retryAt": 1798021500000 }
```

A `5xx`, or no answer at all, decides nothing: Wink sends the same again, waiting longer each time.

**About a message**

| `error` | Status | What happened | What Wink does |
|---|---|---|---|
| `too_large` | 413 | The message is too long | Says so |
| `file_too_large`, `media_too_long` | 413 | An attachment is over the limit in `max` | Says so |
| `invalid_media`, `bad_file` | 400 | An attachment is not what was declared, or its upload is gone | Uploads it again once, or says so |
| `too_many_open` | 429 | The device has 20 tasks open | Waits for one to end |
| `over_cap` | 429 | Something [ran out](#how-many-messages) | Waits until `retryAt` |
| `file_budget` | 429 | The account has transferred too much in one day | Waits until `retryAt`, or tries later |
| `not_waiting` | 409 | The computer already has the task | Sends a correction or a cancellation |
| `withdrawn` | 410 | The task it follows was withdrawn | Does not send it, and nothing is counted |
| `bad_time` | 400 | The device's clock is wrong. `now` is the right time | Sends it again under a corrected id |
| `id_too_old` | 422 | The task was written too long ago | Sends it under a new id, if the first surely did not arrive |
| `id_taken` | 409 | Another message has that id | Sends it under a new one |

**About the connection**

| `error` | Status | What happened | What Wink does |
|---|---|---|---|
| `unauthorized`, `bad_challenge` | 401 | The session ended | Opens another |
| `not_enrolled` | 403 | The computer has not signed the device in yet | Waits |
| `unknown_key` | 403 | The pairing was never finished | Asks to pair again |
| `revoked` | 403 | The device was unpaired, or the channel was removed | Asks to pair again |
| `inactive` | 403 | The account is not active | Keeps pending work and checks for restored access on an explicit refresh |
| `suspended` | 429 | The account is temporarily blocked | Shows the deadline and stops automatic attempts until then. An explicit refresh can check for earlier readmission |
| `outdated` | 400 | This version of the SDK is too old. `oldest` is the first that works | Keeps what is unsent and asks to update |
| `rate_limited`, `too_many_connections` | 429 | Too many attempts, or too many connections at once | Tries later |
| `wrong_origin` | 401 | The address the device was given is not the server's public one | Cannot connect |
| `https_only` | 403 | The request came over plain HTTP | Never happens: it uses HTTPS |

**About pairing**

| `error` | Status | What happened |
|---|---|---|
| `expired`, `used`, `cancelled` | 410 | The code or the invitation is no longer good. Ask the computer for another |
| `claimed` | 409 | Another device entered that code first |
| `other_address` | 409 | The device and the computer reach Wink Cloud by different addresses |
| `link_conflict` | 409 | This installation is paired with another computer or channel. Unpair it there first |
| `link_required` | 403 | The computer has not approved this device |
| `device_exists` | 409 | It was paired already, and still is |
| `too_many_devices` | 429 | The channel has all the devices it can take |

**The rest** mean that a request was wrong, and nobody who uses Wink should meet them:

- 400: `malformed` (426 when a WebSocket was expected), `unsupported_format`, `unsupported_suite`, `wrong_channel`, `wrong_id`, `bad_recipient`, `bad_signature` (401 in a session), `bad_key`, `wrong_keys`, `bad_expiry`
- 403: `wrong_sender`, `kind_not_allowed`, `bad_tag`, `denied`, `not_host`, `not_device`, `not_owner`, `unauthorized` (an upload address that lapsed)
- 404: `unknown`, `unknown_channel`
- 409: `not_pending`, `alias_changed`
- 429: `too_many_channels`

## Requests

What you see in a network log. The base is `https://cloud.trywink.dev/v2/channels/<channel>`, and all but the last three rows need a session.

| Request | For |
|---|---|
| `GET /socket` | All the messages, both ways, while Wink is connected |
| `POST /envelopes` · `GET /envelopes` · `POST /acks` | The same without a socket: send, collect and acknowledge |
| `PUT /envelopes/<id>` · `DELETE /envelopes/<id>` | Replace or withdraw a task that still waits |
| `POST /files` · `GET /files/<id>/upload` · `POST /files/<id>/complete` | Upload an attachment. The file itself goes with `PUT` to the addresses that the first two give |
| `GET /usage` | What is left of the quota |
| `GET /aliases` · `POST /aliases` | The names given to the account and to this device, of up to 48 characters |
| `GET /session` · `POST /session` | Open a session: the device signs a challenge and gets a token |
| `GET /invitations/<id>` · `POST /devices` · `POST https://cloud.trywink.dev/v2/link/…` | Pair |
| `GET https://cloud.trywink.dev/` | Test the connection. The right answer is a `404` |

A saved network log, such as a HAR file, holds a live token. Treat it as a password.

What each one carries is in the sealed format: [files](SEALED-FORMAT.md#files), [pairing](SEALED-FORMAT.md#pairing), [sessions](SEALED-FORMAT.md#sessions), [the socket](SEALED-FORMAT.md#the-socket) and [sending](SEALED-FORMAT.md#sending).

## Compatibility

- **What is unknown is ignored**: a field, a kind of entry or a code.
- **Fields are added, never replaced.** One that exists keeps its name, its type and its meaning, and what is new comes beside it. So a paired device goes on working when Wink Cloud or the computer is updated, and the other way round.
- **The encryption does not change in place.** Its format is [frozen with its test vectors](SEALED-FORMAT.md#test-vectors), and a change to it is a new version beside the old one.
