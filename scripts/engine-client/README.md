# In-process game client for macOS

This experimental client builds the same native transport, sealed documents and local queue as the iOS SDK. The engine owns its native UI. There is no browser, helper daemon or JavaScript runtime in the game. The game client needs macOS 26 or newer. The existing app package retains its own deployment targets.

From the SDK root, stage a separate build in a new directory.

```sh
scripts/engine-client/build.sh client /path/to/new/build
```

This produces a dynamic library and the C interfaces in [WinkClient.h](WinkClient.h), [WinkVideo.h](WinkVideo.h) and [WinkVoice.h](WinkVoice.h). Link it only into the development application. Exclude the library, plug-in, credentials and all Wink resources from distribution. The client build accepts canonical HTTPS origins. The separate `loopback-test` build accepts only an explicit IPv4 loopback port and synthetic data. Never ship this fixture.

## Lifecycle

- Open one client with its own private, stable directory for this project and origin. Keep the library loaded until process exit. Do not unload while callbacks or AVFoundation work can run.
- Poll the local event queue from one consumer. A negative count is the required buffer size including the terminator. Keep the event and retry with that size. The queue applies backpressure while replaying history.
- A successful command return acknowledges scheduling only. Preserve drafts until the matching queued event. Track task receipts independently of conversation entries. Key entries by their own identifier and group messages by thread. A response alone does not complete the task.
- On a project reset, discard all view state, media previews, aliases, comparison numbers and drafts from the old project before drawing the new one. Do not infer consent to delete or transfer an unsent instruction.
- Display the local timestamp and activity. An idle client reads the cache. Refresh explicitly when requested by the person. A disconnected or suspended account is not a new account.
- Only a person comparing both numbers can approve a normal pairing. Decline when leaving the confirmation UI. Do not persist the digits, invitations or raw event payloads in logs.
- Video encoding takes only frames handed over by the development game. The default path is silent. Only an explicit per-movie opt-in starts the authorized microphone. No device camera is used. Cancel when abandoning the recording or losing focus.

## Validation scope

A loopback pass is not approval for distribution. Check the actual signed app with its entitlement set, keychain, library loading and shutdown behavior. Verify shipping exclusion in a separate build containing the development integration. Exercise every device and flow in the SDK parity matrix before claiming parity.

Voice notes use [WinkVoice.h](WinkVoice.h). The host must already have microphone permission and a usage description. The client never requests permission by itself. Only the test build includes the in-memory fixture API and it cannot record the microphone. The movie API records only frames supplied by the game. Exclude all Wink controls before handing off a frame.

A pending pairing has its own recovery journal. A plain cold start reads the last known state locally. A pairing interrupted while changing the project can finish after a restart. Missing ownership information on a nonempty queue prevents opening the profile.

## Local playback

After an explicit click, use `wink_client_preview` with a retained task ID or with draft M4A or MP4 bytes. AVKit reads local byte ranges from memory. It does not need a playback file or a web view. Opening a panel and starting playback produce separate events. The regular client requires an active application and dismisses playback on deactivation. Loopback playback starts muted for unattended checks. Use only synthetic media in that build.

For a retained screenshot, wait for the matching image event and consume it immediately with `wink_client_image`. A negative return value gives the required capacity. A successful read consumes the image. Call `wink_client_preview_close` on dismissal or navigation, including during loading. Discard local textures and pending UI state on project replacement. Never replay a previous project's pending attachments after replacing it.

A task may carry a zero-based `selected` index when the protocol records a single explicit option. Otherwise it is empty. The `matched` field contains comma-separated indices inferred from the answer text using the same display convention as iOS, including during local replay. These hints can be ambiguous. They are for display only and never establish intent or authorize an action.

A task can carry a delivery notice without changing state. Replace all four
string fields on every update. `notice` is empty, `waiting`, `expired`,
`retrying` or `limit`. A limit includes the transport's `cap` name and a
UTC `retryAt`. Only show the plan link when `offersUpgrade` is `true`.
Use the signed timestamp in `signal/signed` (id field) for the age of the
last computer signal. An empty id clears the row. Compute age locally.

The connection check refreshes the panel on demand. The separate Echo
test is available only in response to `echo/available`. On an explicit
gesture, call `wink_client_echo()` once. The bridge rechecks the signed
presence and sends a text-only control message, excluded from the history
and waiting count. Confirmation requires the exact reply for this test.
Use the confirmed event's id as a localizable UTC time. Keep the last
confirmation when availability returns and discard it on project change.

Only a paired session exposes the iOS diagnostic IDs through `identifier`
events, state `channel` or `device`, in the text field. Keep them in memory
for the account rows only. Never log the payload, persist a UI copy or send
it to analytics. Only copy on an explicit gesture. Clear both when unlinked.

When a status changes to `blocked`, its text is the UTC expiry in ISO 8601
or empty for an indefinite block. Show the expiry in local time. Preserve
drafts and the link, disable pairing and sending, and allow explicit refresh.
After access is restored, replay unchanged rows by ID without duplicating them.

Each panel opening sends a `policy` event with state `text`. Its text contains
two positive decimal integers separated by a slash, e.g. `280/5000`. Use the
negotiated character and UTF-8 byte budgets in both composers. Reset them on
disconnect. Display remaining characters unless the byte limit is closer.
An ordinary follow-up in the same thread supersedes an earlier question even
when it has no explicit answer reference. Do not offer the stale choices.

The folded mark uses `badge` events. The state is `asking` or `count`. The text is
the decimal number of waiting threads, including pending replies to completed tasks.
Count each thread once regardless of the number of loaded rows. A missing link
takes precedence over asking, which takes precedence over the count.

For every accepted preview request, increment a session-local counter starting
at one. A rejected call returning zero does not reserve a number. The client
echoes the number as decimal text on preview and error/preview events, including
the terminal event of a previously dismissed player. Ignore stale notifications
even for two drafts with empty IDs. Reset the counter only on a new client open.

### Host lifecycle and scene context

Call `wink_client_active(0)` when the game leaves the foreground and
`wink_client_active(1)` when it returns. Retry an unaccepted transition.
The client closes its socket in the background. Coming back with no work
keeps it idle. A pending delivery resumes using its original identity.

Before submitting a task, pass the host defaults and the current screen to
`wink_client_screen` as two UTF-8 JSON objects of string values, up to 65536
bytes each. Each call replaces both maps. Screen values win on duplicate
keys. Send an empty object to clear a map. If rejected, correct the input or
retry before submission to avoid sending stale context. The accepted fields
travel in the sealed instruction. Avoid including secrets or personal data.

### Narrated captures and thumbnails

Use `wink_client_capture_voice` for one PNG or MP4 followed by one M4A in
the same task. The conversation equivalent is `wink_client_reply_capture_voice`.
Validate the caller's target and question before submission. A task with
`voice=true` and media set to image or video has two tracks in the viewer.
Select by kind and wait for playback to close before switching.

Use `wink_client_thumbnail` only for visible PNG rows. Request 56 logical
points at the screen scale, from 56 to 224 physical pixels. Read each
thumbnail event once with `wink_client_thumbnail_read`. Use the separate
thumbnail serial starting at 1 on each open, discarding stale pixels.
Keep the cache in memory and clear it on loss of focus, project reset and
close. Video and voice rows use icons. Opening full-size previews still
requires a user gesture.

Use `wink_video_begin` for silent movies. Offer `wink_video_begin_with_voice` only after a fresh opt-in for this movie and a successful `wink_voice_available` check. Both use the same frame, finish, poll and cancel calls. The latter adds a microphone track to the MP4. A failed recording or mux fails the movie. Discard it and allow an explicit retry. No system or game audio is captured by the adapter.

For a live waveform, drain `wink_voice_next_level()` once per render tick until zero, an error, the end of the source or 64 samples. Each positive value is one 80 ms level in thousandths. Clear the display when the take ends or is cancelled. Use `wink_voice_level()` only for a snapshot of the latest level.
