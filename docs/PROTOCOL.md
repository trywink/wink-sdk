# Wink protocol

When you send a task, the SDK encrypts it and Wink Cloud delivers it to your computer.
This guide follows the task from your app or web page to your agent and back.

To add Wink to a project, start with the [installation guide](INSTALLATION.md).
For the exact bytes that the SDK signs and encrypts, see the [sealed format](SEALED-FORMAT.md).

- Follow a task from [your device to your agent](#who-takes-part) and see [what Wink Cloud can read](#what-wink-cloud-can-see).
- Look up [messages](#the-messages), [attachments](#attachments) and [receipts](#receipt).
- Check [pairing](#pairing), [the status light](#the-light) or [how to change or stop a task](#changing-or-stopping-a-task).
- Check [limits](#limits) and [how long things wait](#how-long-things-wait).
- Look up [errors](#errors), [requests](#requests) and [compatibility rules](#compatibility).

## Who takes part

```
 Wink in your app  ◀── HTTPS / WSS ──▶  Wink Cloud  ◀── HTTPS / WSS ──▶  Wink on your computer  ◀──▶  your agent
```

| Who | What it does | What it keeps |
|---|---|---|
| **Wink SDK** in your app or page | Captures, encrypts and sends tasks. Shows the replies | Its own keys and the conversations on this device |
| **Wink Cloud** | Delivers messages in both directions | Encrypted messages until delivery |
| **Wink on your computer** | Opens tasks, starts your agent and sends back its replies. Decides which devices can join the project | The project's keys |

The device and computer both connect out over HTTPS and secure WebSockets (WSS).
You don't need to open an inbound port. The code calls Wink Cloud the *relay* and the computer the *host*.

A **project** connects a folder on your computer to its paired devices. The protocol calls this connection a `channel`.
A **device** is one installation of an app or one web project in a browser.
Each device has its own keys and sees only its own conversations.

### What happens when you send a task

1. The SDK writes the task as a small JSON document, encrypts the document and its files, and sends them.
2. Wink Cloud checks the sender, size and quota. It delivers the task immediately or when the computer connects.
3. The computer opens the task and sends a [receipt](#receipt) marked `received`. When an agent starts, it sends `working`.
4. You see the agent's steps, notes and questions as they arrive. You can reply, correct the task or cancel it on the same screen.
5. The final receipt shows `done` with the agent's reply or `failed` with the reason.

## What Wink Cloud can see

Only your device and computer have the keys to open a message. Wink Cloud can read the details it needs to deliver it.

| About | Visible to Wink Cloud |
|---|---|
| Messages | Sender, recipient, time, kind and size |
| Tasks | Which task a message follows and whether a task was received or has finished |
| Files | Size, type (image, video or audio) and duration |
| Accounts | GitHub user, plan, usage, computers, projects and devices, including their names |
| Connections | IP address, connection time and SDK version. On the web, the browser and the site's origin, such as `https://staging.example.com` |

A new project takes its name from its folder. Wink Cloud can read that name.

**Wink Cloud cannot see** the text of tasks and replies, screenshots, recordings, voice notes or file names.
It cannot see the page title, path or query, the app details, or the agent's name, steps or questions.

### If Wink Cloud fails or someone gains access to it

Wink Cloud could delay, lose, withhold or reorder messages. It could also deliver a withdrawn task,
unpair a device or report that an offline computer is connected.

It cannot read, change or invent a message or present an old one as new.
Only your computer can approve a device for a project. To impersonate either side during
[pairing](#pairing), Wink Cloud would have to guess the number on both screens. The odds are one in a hundred million.

The keys stay the same for the life of a pairing. Anyone who obtains a device's or computer's keys
and has saved earlier encrypted messages sent to it could also read those messages.

## The messages

The SDK and computer exchange four kinds of JSON document. All four use ISO 8601 times in UTC.

| Document | Sender | Purpose |
|---|---|---|
| [Instruction](#instruction) | Device | Send a task or follow up on one |
| [Receipt](#receipt) | Computer | Report progress or the outcome |
| [Conversation entry](#conversation) | Computer | Show a step, note, question or activity outside the app |
| [Presence](#presence) | Computer | Say whether an agent can start and what the computer can handle |

### Instruction

An instruction can start a task, reply in a conversation, correct a task or cancel it.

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

Every instruction includes `protocol`, `id`, `createdAt` and `text`.
The ID combines the UTC time and four hexadecimal digits (`YYYYMMDDTHHMMSSZ-xxxx`), so IDs sort by time.
The `text` field can be empty when an attachment contains the whole request.

| Field | Meaning |
|---|---|
| `kind` | `instruction` by default, `message` for a reply in a conversation, `correction` or `cancellation` |
| `refersTo` | The task to correct or cancel |
| `thread` | The task that started the conversation a message belongs to |
| `answers` | The question the message answers |
| `option` | The index of the selected option, starting at 0. In this case `text` holds the option's label |
| `retryOf` | The failed task this instruction repeats |
| `inReplyTo` | The task whose reply this instruction answers |
| `attachments` | The [files](#attachments) sent with the instruction |
| `app`, `device` | Where the instruction came from. On the web, `bundleId` is `web:<host>`. Both the app's `version` and the device's `model` are `web` |
| `view` | The screen or viewport size in points (`width`, `height`) and `scale`. A web page also includes `scrollX`, `scrollY`, `colorScheme` and `url` |
| `recording` | The `kind` (`screen` or `page`), `duration` in seconds and `zone` |
| `metadata` | The strings the [app](SwiftUI.md#share-screen-context) or [page](WEB.md#what-is-on-screen) passes to `Wink.screen`. Wink sends them unchanged |

In `view`, the `zone` field describes the area you marked as `{x, y, width, height}`, measured from the top left.
If you leave it out, the area covers the whole screen or viewport.

### Attachments

Wink sends only the files it captures.

| Capture | Files sent |
|---|---|
| App screenshot | `capture.png` with your strokes, already cropped to the marked area |
| Web page | `page.html` as the page appeared and `strokes.svg` with your strokes. The computer renders the image |
| Screen recording | `video.mp4` or `video.webm` with your strokes. The computer crops it if `recording` includes a `zone` |
| Page recording on a phone | `timeline.json` and a copy of the page at each change, starting with `frame-0001.html`. The computer creates the video |
| Voice note or audio from a page recording | `voice.m4a`, `voice.webm` or `voice.ogg` in its original format |

The page copy excludes scripts, comments, passwords and hidden values.
Wink embeds local styles, images and fonts when they fit. It leaves links to public resources
so the computer can fetch them when it renders the page.

Each file has its own encryption key. The key travels inside the message in the attachment's
[`file` object](SEALED-FORMAT.md#attachments).

### Receipt

The computer sends a receipt to report the state of a task or message.

```json
{ "id": "20261204T115839Z-3f2a", "state": "done", "at": "2026-12-04T12:03:10Z", "by": "My agent",
  "reply": "Totals added under each column." }
```

| `state` | Meaning | Additional fields |
|---|---|---|
| `received` | The task or message reached the computer | |
| `working` | An agent has started | `step` if the agent describes what it's doing |
| `done` | The agent finished | `reply` for the answer and `title` for a short task name. Both are optional |
| `failed` | The agent couldn't complete the work | `reason` and optionally `code` and `detail` |

Each state implies the earlier states. A late `received` cannot move a task back from `working`.
Both `done` and `failed` are final. If both arrive, the last one wins.
Text can be up to 16,384 bytes. A title fits on one line and can be up to 64 characters.

#### Why a task failed

Wink uses `code` to explain a failure in your language. If the code is missing or unknown,
Wink shows the English `reason` from the computer. For errors from Wink Cloud, see [Errors](#errors).

| `code` | What happened |
|---|---|
| `text_too_long`, `attachment_too_large`, `recording_too_long` | The text, file size or recording duration exceeds a plan limit |
| `attachment_invalid`, `attachment_unreadable` | An attachment differs from its description or couldn't be opened |
| `conversation_unknown` | The original conversation is gone or belongs to another device |
| `host_outdated` | Wink on the computer is older than the app |
| `task_damaged`, `task_unreadable` | The task arrived damaged or couldn't be read |
| `cancelled` | You cancelled the task. If the computer kept the work, `detail` names the branch |
| `agent_stopped`, `host_stopped` | The agent stopped before finishing or someone stopped Wink on the computer. `detail` contains the agent's log |
| `agent_interrupted` | Wink restarted on the computer while the agent was working |

### Conversation

The computer sends entries as the agent works. Here the agent asks a question with two possible answers.

```json
{ "id": "20261206T193512Z-a1b2", "thread": "20261206T193320Z-9443", "at": "2026-12-06T19:35:12Z", "by": "My agent",
  "kind": "question", "text": "When should it open?", "options": ["Only the first time", "Always"] }
```

Wink displays the conversation in time order. The `thread` field identifies the task that started it.
For a message sent from the app, the answer arrives in a [receipt](#receipt).

| `kind` | What you see |
|---|---|
| `step` | What the agent is doing. This counts as `working` for the task or message in `about` |
| `note` | An update from the agent |
| `question` | A question the agent is waiting for you to answer |
| `task`, `message` | Something sent outside the app, for example from a terminal. `by` identifies the sender, `about` gives the ID and `attachments` lists file names. The files stay on the computer |
| `reply`, `reason` | Success or failure of a message sent outside the app. `about` gives its ID |

**Answering a question.** A question can have a `header` of up to 12 characters and up to 8 labels in `options`.
With `multiple` you can choose several labels. Wink sends them in one message, separated by commas.
You can always type your own answer. A question closes when you answer it or write anything else in that conversation.

**Formatting.** Agent entries and the `note`, `reason` and `step` fields of a receipt support Markdown.
You can use bold, italics, strikethrough, code, headings, lists, quotes, tables and HTTP or HTTPS links.
Wink displays HTML as text and images as links. All SDKs follow [`ui/markdown.json`](../ui/markdown.json).

### Presence

Presence tells the device whether an agent can take a task.
The computer sends it when it connects, when availability changes and on request when a device returns.
It stays valid while the computer remains connected, for up to 24 hours after delivery.

```json
{ "at": "2026-12-16T10:15:30Z", "agent": "My agent", "attended": false, "reason": "The agent is busy.",
  "handles": { "captures": true, "recordings": true, "voice": true } }
```

- `attended` says whether an agent can start now. If it can't, `reason` explains why.
- `handles` lists the kinds of input the computer accepts. Only the microphone waits for this information.
  You can always draw, capture the screen and make recordings.

## The light

You can write and send a task whatever colour the light shows. The colour tells you where the task may have to wait.

| Colour | Meaning |
|---|---|
| Red | The device couldn't reach Wink Cloud |
| Orange | The device reached Wink Cloud, but the computer is offline |
| Yellow | The computer is connected. No agent is available or the computer hasn't reported availability yet |
| Green | An agent can take a task |

If the device can't send a task, it keeps it locally. If the computer can't take it yet, Wink Cloud holds it.

With no tasks pending, a paired device opens the Inbox and Connections from local storage.
It shows the time of the last check and keeps the indicators dim. A new task, a pending delivery
or a [manual check](SEALED-FORMAT.md#checking-a-quiet-device) can contact Wink Cloud. The SDK sends no pings.

## Pairing

1. On your computer, get a six-digit code. It works for one device and lasts three minutes.
2. Enter the code in your app or web page.
3. Compare the eight-digit numbers on both screens. **Cancel if they differ.** If they match, confirm on both screens.
4. The computer sends an encrypted invitation and approves the device.

The six digits locate the computer. Comparing the eight digits verifies that nobody has come between the two devices.
Once paired, the device accepts messages only from that computer. Its keys stay on the device.
On the web, a different address, port or browser profile counts as a separate device.

See [pairing in the sealed format](SEALED-FORMAT.md#pairing) for each request and response.

## Changing or stopping a task

**Before delivery**, Wink can replace or withdraw a task waiting in Wink Cloud.
Withdrawing it removes the task and its follow-up messages before they reach the computer.

**After delivery**, Wink sends a `correction` or `cancellation` linked to the task.
Cancelling stops the agent immediately. The task ends as `failed` with code `cancelled`,
and the cancellation itself ends as `done`. Write in the conversation again to resume the task.

**If the connection drops**, Wink resends the same encrypted bytes until Wink Cloud replies.
The computer ignores duplicates, so the task runs only once.
If Wink can't determine whether a task arrived, it tells you and stops automatic retries.
See [how retries work](SEALED-FORMAT.md#after-an-answer-that-never-came).

## Limits

Wink Cloud sets the limits for each plan. They can change without an SDK update.
Wink shows the current limits.

### What a message may measure

Each session includes the current size and duration limits in `policy`.

| Field | What it limits |
|---|---|
| `textCharacters`, `textBytes` | Text length in user-perceived characters and UTF-8 bytes |
| `textWireBytes` | Size of an encrypted message without files |
| `video`, `audio`, `screenshot` | Combined size in bytes of all encrypted files of that type in a message, plus the message itself |
| `videoSeconds`, `audioSeconds` | Duration of a recording or voice note |

Wink stops a recording at its limit and checks the other limits before sending.
Until the first session, the SDK uses its built-in limits.

Each message can carry up to 32 files. Each device can have up to 20 tasks open at once.
The plan determines how many devices can join a project.

### How many messages

The free plan has a weekly quota shared by the whole account. `GET /usage` returns the current balance.
On a plan without a weekly quota it returns `404 unknown`.

```json
{ "media": 12, "mediaLimit": 100, "messages": 40, "limit": 200, "resetAt": 1798021500000 }
```

- A message with attachments counts once toward `media`, regardless of the number or type of files.
- A text-only message counts toward `messages`. The first ten text-only follow-ups to an open task are free.
- Withdrawing a task doesn't restore quota.

When you reach a limit, Wink Cloud returns `429 over_cap`. The `cap` field identifies the limit.
When there's a `retryAt` time, Wink keeps the message and sends it then.

| `cap` | What happens |
|---|---|
| `weekly_media`, `weekly_text` | You've used the weekly quota for messages with attachments or text alone. The other quota is independent |
| `day`, `month`, `recordings` | The plan limits daily messages, monthly messages or recordings. After the account reaches its daily request limit, all requests return `day` |
| `service_media`, `service_tasks` | Wink Cloud has paused new attachments or new tasks for everyone. Open tasks continue |
| `space` | Files waiting for the computer have filled the account's storage. There's no `retryAt`. Space opens when the computer collects a file |

For any other `cap`, Wink retries at `retryAt`.
See [tasks and follow-ups](SEALED-FORMAT.md#tasks-and-follow-ups) for the exact counting rules.

## How long things wait

Wink Cloud removes each message on delivery and each file once the computer downloads it.
If a task expires before delivery, Wink shows it as expired.

| Item | How long it stays |
|---|---|
| Undelivered messages and files | 24 hours on the free plan, 7 days on a paid plan or during the beta |
| Delivered task ID and hash | Until the same expiry time, to recognise duplicates. Wink Cloud keeps none of the task content |
| Pairing awaiting the computer's approval | 24 hours |
| Session | One day. Wink signs in again when it needs another session |

## Errors

Use `error` in code. The optional `message` field is for people.
A refusal may also include `cap`, `retryAt`, `now`, `max` or `oldest`.
Times here are in milliseconds since 1970.

```json
{ "error": "over_cap", "message": "…", "cap": "weekly_media", "retryAt": 1798021500000 }
```

A `5xx` response or no response leaves the outcome unknown.
Wink repeats the same request and waits longer after each attempt.

### Message errors

| `error` | Status | What happened | What Wink does |
|---|---|---|---|
| `too_large` | 413 | The message is too long | Shows the error |
| `file_too_large`, `media_too_long` | 413 | An attachment exceeds the limit in `max` | Shows the error |
| `invalid_media`, `bad_file` | 400 | An attachment differs from its description or its upload is gone | Uploads it again once or shows the error |
| `too_many_open` | 429 | The device has 20 tasks open | Waits for one to finish |
| `over_cap` | 429 | The account or service reached a [limit](#how-many-messages) | Waits until `retryAt` when given |
| `file_budget` | 429 | The account transferred too much in one day | Waits until `retryAt` or tries later |
| `not_waiting` | 409 | The computer already has the task | Sends a correction or cancellation |
| `withdrawn` | 410 | The original task was withdrawn | Skips the follow-up. Nothing counts toward the quota |
| `bad_time` | 400 | The device's clock is wrong. `now` gives the correct time | Resends with a corrected ID |
| `id_too_old` | 422 | The task was created too long ago | Resends with a new ID only if the first attempt definitely didn't arrive |
| `id_taken` | 409 | Another message has that ID | Resends with a new ID |

### Connection errors

| `error` | Status | What happened | What Wink does |
|---|---|---|---|
| `unauthorized`, `bad_challenge` | 401 | The session ended | Opens another session |
| `not_enrolled` | 403 | The computer hasn't approved the device yet | Waits |
| `unknown_key` | 403 | Pairing never finished | Asks you to pair again |
| `revoked` | 403 | The device was unpaired or the project was removed | Asks you to pair again |
| `inactive` | 403 | The account is inactive | Keeps pending work. A manual refresh checks whether access has returned |
| `suspended` | 429 | The account is temporarily blocked | Shows the deadline and pauses automatic attempts until then. A manual refresh can check for earlier access |
| `outdated` | 400 | The SDK is too old. `oldest` is the first supported version | Keeps unsent work and asks you to update |
| `rate_limited`, `too_many_connections` | 429 | Too many attempts or simultaneous connections | Tries later |
| `wrong_origin` | 401 | The device's address doesn't match the server's public address | Cannot connect |
| `https_only` | 403 | The request used plain HTTP | Wink uses HTTPS, so this doesn't occur |

### Pairing errors

| `error` | Status | What happened |
|---|---|---|
| `expired`, `used`, `cancelled` | 410 | The code or invitation is no longer valid. Get a new one on the computer |
| `claimed` | 409 | Another device entered that code first |
| `other_address` | 409 | The device and computer use different addresses for Wink Cloud |
| `link_conflict` | 409 | This installation is paired with another computer or project. Unpair it there first |
| `link_required` | 403 | The computer hasn't approved this device |
| `device_exists` | 409 | The device is still paired |
| `too_many_devices` | 429 | The project has reached its device limit |

### Other request errors

These errors indicate a problem with the request. People using Wink shouldn't see them.

| Status | Error codes |
|---|---|
| 400 | `malformed` (426 when a WebSocket was expected), `unsupported_format`, `unsupported_suite`, `wrong_channel`, `wrong_id`, `bad_recipient`, `bad_signature` (401 in a session), `bad_key`, `wrong_keys`, `bad_expiry` |
| 403 | `wrong_sender`, `kind_not_allowed`, `bad_tag`, `denied`, `not_host`, `not_device`, `not_owner`, `unauthorized` (expired upload URL) |
| 404 | `unknown`, `unknown_channel` |
| 409 | `not_pending`, `alias_changed` |
| 429 | `too_many_channels` |

## Requests

The base URL for channel requests is `https://cloud.trywink.dev/v2/channels/<channel>`.
**Treat saved network logs, including HAR files, like passwords.** They contain a live token.

### With a session

| Request | Purpose |
|---|---|
| `GET /socket` | Exchange messages over a [WebSocket](SEALED-FORMAT.md#the-socket) |
| `POST /envelopes`, `GET /envelopes`, `POST /acks` | [Send](SEALED-FORMAT.md#sending), collect and acknowledge messages [over HTTP](SEALED-FORMAT.md#without-a-socket) |
| `PUT /envelopes/<id>`, `DELETE /envelopes/<id>` | Replace or withdraw a task awaiting delivery |
| `POST /files`, `GET /files/<id>/upload`, `POST /files/<id>/complete` | [Upload an attachment](SEALED-FORMAT.md#files). Use `PUT` to send file data to the URLs the first two requests return |
| `GET /usage` | Check the remaining quota |
| `GET /aliases`, `POST /aliases` | Read or set the names of the account and this device, up to 48 characters each |

### Without a session

| Request | Purpose |
|---|---|
| `GET /session`, `POST /session` | [Open a session](SEALED-FORMAT.md#sessions). The device signs a challenge and gets a token |
| `GET /invitations/<id>`, `POST /devices`, `POST https://cloud.trywink.dev/v2/link/…` | [Pair a device](SEALED-FORMAT.md#pairing) |
| `GET https://cloud.trywink.dev/` | Test the connection. Expect a `404` response |

## Compatibility

- Ignore unknown fields, entry kinds and codes.
- Add new fields alongside existing ones. Existing fields keep their names, types and meanings.
  This lets the device, Wink Cloud and the computer update independently and keep working together.
- The [sealed format and its test vectors](SEALED-FORMAT.md#test-vectors) are frozen.
  Any change to the encryption format requires a new version alongside the old one.
