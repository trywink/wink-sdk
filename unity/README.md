# Wink for Unity · Development preview

Open Wink in Play Mode or a development player, capture a frame, draw on it and write a note. The overlay runs
inside Unity. It keeps the capture and note in memory. To connect, open the macOS or WebGL client from the game.
The overlay does not save unfinished drafts to disk. Closing the game or reloading scripts loses the drafts.

## Import

Use Unity 2022.3 or later. Download [`wink-unity-vX.Y.Z.tgz`](https://github.com/trywink/wink-sdk/releases/latest) or [`wink-unity-webgl-vX.Y.Z.tgz`](https://github.com/trywink/wink-sdk/releases/latest).
In **Window → Package Manager → + → Add package from tarball**, select the downloaded `.tgz`.
For a source checkout, use **Add package from disk** with [package.json](package.json) instead. Enter Play Mode. There is no
scene setup, generation step or companion installation. The package uses Unity's built-in IMGUI, Screen Capture, Image Conversion and JSON
Serialize modules. Review the [license](LICENSE.md) before use.

For a connected build, follow the WebGL or macOS setup below. In both cases, guard calls to Wink with
`#if UNITY_EDITOR || DEVELOPMENT_BUILD` so the same scene compiles for release. If your script uses an
assembly definition, add a reference to `TryWink.Unity`.

## Use the overlay

- Click the Wink mark to open the actions. Drag it to either edge to move it. The red **!** opens Connections from the note when sending is unavailable.
  When folded, Wink only takes a primary pointer press inside the mark and the rest of that gesture. It does
  not change input maps, cursor state or time scale. If the game locks the cursor, open its pause menu first.
- The bar contains Capture, Record, Draw, Erase, Chat, Inbox and Close. Close stays at the mark. The groups reverse when the bar opens down or to the right. Inbox opens Connections when unpaired. Record requires an open client with a compatible video encoder and an empty attachment slot. The 72 × 420 bar uses two 56 × 108 groups. Short windows use the 352-point
  compact layout or a horizontal bar. Tooltips explain unavailable actions when using a pointer.
- Choose Record, then drag a rectangle or tap to record the whole Game View for up to 45 seconds.
  To include microphone audio in the video, turn it on before selecting the area. This requires an
  available microphone and existing host permission. Each take starts with the switch off. Each side must span at least 24 points and 32 pixels. Stop using
  the timer or the mark. Escape or loss of focus cancels the recording. A size change ends the clip.
  The encoder targets 12 frames per second. Reading pixels can slow the game. Review the draft before sending.
- Choose Capture and drag an area at least 24 points on each side, or tap for the whole Game View.
  Cancel or press Escape to return to the toolbar or the conversation with your text intact.
  Draw starts directly on a still. Wink hides itself for a full render before requesting the frame.
  Preview reopens the existing frame until you discard it.
- Drag on the image to draw. Toggle Draw to stop. Erase is enabled only with ink and clears all strokes,
  preserving the note and frame. Ink follows the image across window resizes. Rotating the display
  between portrait and landscape erases editable strokes and keeps saved drawings. Erase to free
  space after 8,192 samples.
- Choose Chat to write a local draft. Use the card close button or the attached thumbnail to return to
  the preview or actions. Close the bar with its pink cross, or press Escape, to keep the draft and fold
  Wink. Choose Discard and confirm to clear it. With an open macOS client and no attachment, the
  microphone is available only if the host already has recording permission and a nonempty
  `NSMicrophoneUsageDescription`. Wink does not ask for permission. Choose the microphone to start,
  Stop to attach the voice note without sending, or Send to finish and submit it. While recording, choose the card's X
  to stop and review the note. Once it is saved, choose X again to return to the toolbar. Open Chat
  to resume the instruction with the same note. Escape or loss of focus during recording cancels
  the take. The 60-second limit stops without sending.
  On macOS, voice notes use mono AAC in M4A. The lab variant accepts only a synthetic test file.

## WebGL development player

The WebGL download is ready to import. To build it from source, create a package in a new directory from the SDK root. Use Node.js 24.7 or later.

```sh
npm ci --prefix web
node scripts/engine-client/webgl/package.mjs ../wink-unity-webgl
```

In Package Manager, select the generated `package.json` instead of the source package. Make a
**Development Build** for WebGL and call `TryWink.Wink.Open()` on the main thread after the scene loads.
Serve the whole build over HTTPS or localhost. Open Connections in the game and enter the code from your Mac.
Keep the same site, company and product names to resume a session. The client needs IndexedDB and Web Locks.
Clearing site data removes local messages and the pairing.

For sharp text on a 3× phone, let Unity render the canvas at its display resolution. For example,
a 320 × 568 CSS viewport needs a 960 × 1704 drawing buffer at 3×. Wink checks the actual canvas
size and leaves the game's resolution unchanged.

Keep `StreamingAssets/Wink/` beside the build. Serve `.mjs` as JavaScript and `.wasm` as
`application/wasm` so the compression worker can load. The game supplies its own frames.
Voice notes and narrated video require browser microphone permission. Depending on the browser,
recordings use MP4 or WebM. To distribute the game, turn off **Development Build** and use a
clean output folder. Check that the generated player excludes the Wink plug-ins and worker files.

## Optional macOS client

The desktop release includes `libWinkClient.dylib` for Apple silicon running macOS 26 or later.
If installing from source, build the matching library and import it as a native plugin with its exact filename.
The package excludes `libWinkClient.dylib` from
non-development builds using Unity's plugin importer and checks the build report. Verify the final
bundle separately if the host also copies files or modifies the build after Unity finishes.
Call `TryWink.Wink.Open()` on the main thread after scene load in a development session to use
`https://cloud.trywink.dev`. For an isolated lab build, pass the explicit loopback origin to `Open(origin)`.
A true result means startup was requested. Check Connections for the state. The client stores its data
under Application Support/TryWink/Unity, separately for each project path and origin.

On a paired connection the account section shows the first eight characters of the project ID and the device ID.
Use the copy button beside either identifier to copy its complete value. A temporary block prevents pairing.
Use Check Wink Cloud to refresh the connection. When Echo is available, Test round trip sends a control message
to the computer without a screenshot or files. It does not submit the draft or create an Inbox task.

Enter the six-digit code from the computer. Compare the eight digits on both devices before confirming.
A note, a PNG with strokes, a voice note or a recorded MP4 can be submitted only while paired. The original draft remains until the
client reports it was queued. A queued task still awaits delivery. Inbox keeps up to 100 local events in memory.
Select a task to read its conversation, reply or choose an answer. For multiple choices, select
the options and press Send. Use the circle on a finished follow-up to mark it resolved on this
device. New messages bring it back, even if they arrive out of order. The toolbar below the reply
field offers Capture, Record, Draw and Voice when available. Choose Chat after taking a still or
drawing to review the reply. A media reply has a separate draft from the new instruction. Closing the
reply editor keeps its text and any standalone voice note in that conversation. Switch threads and
return to find it under the play icon. Choose the icon to review or discard the note. Send includes it
with the reply. The draft stays local until the reply is queued. Discarding, unlinking or changing
projects clears the saved note. Close a capture or movie reply to keep only its text.
Use Play on a voice or video draft to open the local macOS player. In a conversation, select the
attachment icon to view a retained image or play a recording. Close the preview to return to the
draft or conversation. A missing attachment or incompatible player leaves the draft unchanged.
Actions depend on the state reported by the native client. Check the task before retrying an uncertain send.

Connections shows the last check and both weekly balances when supplied. A cached check has neutral
indicators. Refresh requests a new check. When a device revision is available, the pencil opens the
device alias editor. Save an empty name to remove the alias. If a newer revision conflicts, close the
editor and refresh before trying again. The overlay reads local events between checks.

If a connection is revoked, choosing Pair shows a warning before code entry. Cancelling leaves the
existing drafts in place. Replacing the project removes the previous tasks, unsent drafts and attachments
from this client. The client may also require explicit confirmation for pending deliveries.

## Pointer ownership

The bar and the draft panel consume unhandled IMGUI pointer events inside their bounds, including muted
buttons and spacing. The preview covers the full safe area, including its letterbox. Drawing and enabled
controls get first use of their events. A press on an inert surface keeps its drag and release even outside
that surface. A gesture already held by another IMGUI control stays with that control. Outside the open
panels, or after folding, the game keeps its own gestures.

A call to `Wink.Capture()` while Wink holds a mark, ink or inactive-surface gesture is ignored. Call again
after release. No deferred capture is queued. Losing application focus, pausing, disabling the component
or losing the drawable area cancels Wink's pointer ownership without clearing another control's capture.

This applies to IMGUI events delivered to Wink before other handlers. Consuming an event cannot undo input
already handled by the game. It does not suppress polling in `Update`, `Input.GetMouseButton`, the Input
System or independent UI raycasters. Games using those paths must handle input routing in their own code.

## Text limits

The startup policy allows 280 graphemes and 5,000 UTF-8 bytes. New messages and replies use the current
project’s limits as soon as the client reports them. The ring shows the tighter remaining budget,
with a number for the last 20 units and a B suffix when bytes are limiting. A negative balance leaves the
whole note editable. There is no truncation on paste. The 10,000-byte sealed-message limit cannot be evaluated
without sealing. The native client handles sealing when enabled.

The counter uses the runtime's Unicode text elements. On older profiles it joins common split emoji sequences,
including skin tones, regional flag pairs and family sequences. Unicode tables can vary by Unity runtime.
The Editor and development player use the same Inter and Space Grotesk subsets as the iOS SDK.
On macOS the native bridge can draw missing emoji in the space reserved by Unity.
The overlay caches up to 128 glyphs in memory and clears them on project reset or disable.
A build step includes font references in development scenes. Both SIL Open Font License files are in Fonts/. Test glyph coverage,
input methods and editing on the intended device.

The card starts with five lines when there is room. For longer notes, it uses the available height and
then widens before the text scrolls. A thin indicator sits at the outer edge, beyond the fixed counter.
The counter, title and actions stay in place while the text scrolls. The compact layout uses fewer lines
when there is less than 340 points of height.

The optional **Game View** sample exposes a pause-menu button handler. To open a capture yourself on the main
thread, reference `TryWink.Unity` if you use an assembly definition and guard the call in the same way.

```csharp
#if UNITY_EDITOR || DEVELOPMENT_BUILD
TryWink.Wink.Capture();
#endif
```

The optional screen label remains accepted for source compatibility. It is not stored. The runtime assembly
is constrained to the editor and development builds. Each source file and the sample have the same guard.

## Verify

For the optional framework-independent tests, run the following in this package directory with .NET 8.

```sh
dotnet run --project 'Tests~/Local.csproj'
```

These tests render the mark and action pixels in memory, check 252 safe-area layouts, and exercise the draft
state transitions. They cover combining accents, emoji, flags, the 280-character threshold and an exact
5,000-byte draft with combining marks. They also verify that crossing either limit retains the editable note.
The local suite also checks pairing input, the quota reset boundary,
conversation ordering, answer replay, draft isolation and project changes. The pointer checks run the actual fallback handler against a small IMGUI event double. They cannot verify
Unity dispatch order, keyboard focus or raw input. They do not launch Unity.

To test the voice card in Game View, a macOS development player or a WebGL development player, copy
`Tests~/CardClose.cs` into a disposable test project. Supply synthetic audio, open an empty instruction
and run the `CardClose.Run` coroutine with the active Wink component and the fixture's control and Escape
dispatchers. Wait for recording to begin after Start and for the save to finish after Close. Check that
the client submitted nothing. The coroutine checks text-only close, cancellation and both presses of X.
For conversation isolation, copy `Tests~/TalkVoice.cs` too. Open Inbox with synthetic tasks `01` and `02`
and no questions. Run `TalkVoice.Run` with the same control dispatcher to check switching, review and discard.

For a real underlay check, copy `Tests~/Underlay.cs` into a disposable project's Assets and attach it to an
empty object. Click the game away from the folded mark and verify one increment. Record, Inbox, disabled
Erase, padding and the preview must leave the count unchanged. Drag from an inactive control into the game,
release and check again. Close the preview to read the count. Verify a new outside click increments it once.
While holding Record, call `Wink.Capture()` from game code. Release outside, check that no frame appeared,
then request one again. Repeat after Escape, focus loss, a pause, component disable and a scene change.
Check that a new game click works after each cancellation. Remove the probe before checking a release.

In a clean project, verify that the game receives clicks outside the folded mark,
that capture excludes Wink, and that annotations survive a resize. Exercise both dock edges, a paused game,
a scene change and a script reload. Inspect a clean non-development build for absence of the overlay and
its assembly. Test each destination in its own player before claiming platform support.

### Optional context and accessibility

In a development build, call `Wink.ConfigureMetadata(defaults)` and `Wink.Screen(metadata)` on the main thread.
Each accepts a read-only dictionary of strings. A call replaces its previous dictionary and snapshots the
values. Screen keys override app defaults. Pass an empty dictionary to clear that layer. Both return false
for invalid input or more than 65,536 bytes of UTF-8 JSON, leaving the previous layer intact.
A newly accepted `Wink.Capture("Inventory")` sets the screen layer to a single `screen` key.
Only include information appropriate to send to the linked computer. An older client without metadata
support cannot submit a task with nonempty metadata.

With Unity 6 and the optional Accessibility module, Inbox exposes the connection path, available balances,
task rows and navigation to Unity's active accessibility hierarchy. Wink does not enable a system reader.
Check actual reader support on each target platform. Without the module, the overlay still works normally.

An outdated client shows Update needed and retains the pairing and queue. Check again after updating.
The Upgrade action, when offered, opens https://trywink.dev/ only on a user click.

A voice note can accompany a still or game recording on an instruction or reply. Add the still or video
first, then use the microphone in the composer. The original and the narration have separate preview
controls. Recording requires an available encoder and existing microphone authorization.
