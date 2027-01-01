# Wink for Unreal Engine · native preview

This experimental plugin adds a Slate overlay to one desktop game viewport. The open card and live strokes
belong to that viewport. Losing the viewport or unloading the plugin drops them. With a compatible paired
client, saved capture drafts survive a restart and stay private to the project. The exclamation mark indicates that the
client is not paired. The optional macOS client can encode movies of the game viewport. Sound is off by default for each recording. Wink does not
request microphone, webcam or desktop permissions. Only use the lab library with a synthetic
voice source for the isolated tests below.

The local editor needs no browser, helper process, external SDK directory or credentials.
It skips commandlets, dedicated servers and ambiguous sessions with multiple game viewports in one process.
Read the [SDK license](../LICENSE.md) before adding Wink to a company project.

## Add the plugin to a development project

1. Close the editor. Extract [`wink-unreal-vX.Y.Z.zip`](https://github.com/trywink/wink-sdk/releases/latest) into the C++ project’s Plugins directory. From source, copy [Wink](Wink) instead. The descriptor belongs at
   `Plugins/Wink/Wink.uplugin`.
2. Add this entry to the existing Plugins array in the game's .uproject file. Create the array if absent.
   Leave the game's module dependencies alone.

```json
{
  "Name": "Wink",
  "Enabled": true,
  "PlatformAllowList": ["Win64", "Mac", "Linux"],
  "TargetAllowList": ["Editor", "Game", "Client"],
  "TargetConfigurationAllowList": ["Debug", "DebugGame", "Development"]
}
```

3. Regenerate project files and build the Development Editor target with the project's Unreal toolchain.
   Use the same target filters in the project and plugin. The module rules reject Test and Shipping even if
   the project accidentally declares a dependency on Wink.

## Check Retina rendering in a Mac game

If a packaged game looks softer than Play In Editor on the same display, check the host game's
window settings. Unreal Engine 5.9 reads these at startup, before Wink opens. High DPI can increase
GPU work. Epic recommends enabling it when players can adjust the 3D resolution scale.

1. In **Project Settings → Engine → User Interface → DPI Scaling**, enable **Allow High DPI in Game Mode**.
   This sets `bAllowHighDPIInGameMode=True` under `[/Script/Engine.UserInterfaceSettings]` in
   `Config/DefaultEngine.ini`.
2. Check the Mac game's source plist separately. Set `NSHighResolutionCapable` to Boolean `true`
   in the project's `Build/Mac/Resources/Info.Template.plist` or the custom plist used by the game target.
   The editor checkbox leaves the template unchanged.
3. Repackage the game and run it without `-nohighdpi`. Verify that the command below prints `true`.
   On a Retina display, check the game's `LogMac: Screen:` line for the display scale.

```sh
plutil -extract NSHighResolutionCapable raw -o - "YourGame.app/Contents/Info.plist"
```

## Use the local draft

In a viewport with pointer input available, drag the mark to either side. The folded mark leaves the rest
of the viewport available to the game. The plugin does not change the game's input mode or mouse cursor policy.
Click the mark to open the bar. Draw accepts pointer strokes. Click Draw again to leave them visible without
intercepting game input. Erase removes all live strokes. The pink close button folds the bar.

Choose Capture and drag an area, or tap for the entire viewport. Press Escape to cancel. The console command `Wink.Capture` captures the entire viewport immediately. The overlay hides before Slate reads the viewport.
The plugin applies the live strokes to the captured pixels and opens a local preview. It accepts dimensions up
to 8192 per side and a total of 16,777,216 pixels. Ink is bounded to 256 strokes, 8192 points and 32 viewport
lengths of normalized travel. A failed capture leaves the strokes intact.

With ink on the canvas, choose Write a message on the drawing bar or Chat on the full bar. Review the
annotated viewport, add text or a voice note, then choose Send. The X discards that card and returns to
the pencil with the strokes intact. Without ink, Chat opens the composer directly.

When paired, click outside a capture card or press Escape to save it under **Inbox → All → Drafts**.
Each saved card keeps its own picture, words, voice note and reply destination. The next drawing starts
a separate message. Opening a saved card keeps its last saved version on disk. Click outside to update it.
The X and Discard remove a reopened card, as does a successful queue confirmation. Older clients without draft storage keep saved cards in memory.

The counter uses the SDK's initial limits of 280 character
boundaries and 5000 UTF-8 bytes until the session reports its own limits. The draft and reply counters
update when the limits change. Going over either limit leaves the text intact. Slate uses the engine's character
break iterator and the bundled Inter and Space Grotesk fonts. Press Escape to return to the game without
discarding the draft. The bar switches to compact spacing below 436 points of safe height and to a horizontal
layout below 368 points. On very small viewports Slate scales it down further.

## Optional development client on macOS 26 or newer

The [`wink-unreal-vX.Y.Z.zip`](https://github.com/trywink/wink-sdk/releases/latest) includes the development library for Apple silicon. The overlay stays local without it.
Only when working from source, build the
[macOS client](../scripts/engine-client/README.md) with the `client` option and copy `libWinkClient.dylib`
to `Plugins/Wink/Binaries/Mac` before building. Leave `LoopbackPort` unset. The default origin is
`https://cloud.trywink.dev`. A sandboxed game needs its own permission for outbound connections.
The plugin does not change entitlements. Exclude Wink and its library from distribution.

### Optional screen context

A C++ game that supplies screen context can add Wink as a private dependency **only** for the desktop
development targets above. Guard its include and calls with the same target conditions so Test and Shipping
have no dependency on Wink. Include `IWinkModule.h` and `Modules/ModuleManager.h`. Call on the game thread
after the single viewport and client are ready, and again whenever the screen changes.

```cpp
auto* Module = FModuleManager::GetModulePtr<IWinkModule>(TEXT("Wink"));
const TMap<FString,FString> Defaults{{TEXT("scene"), TEXT("base")}};
const TMap<FString,FString> Screen{{TEXT("scene"), TEXT("Lobby")}};
const bool Applied = Module && Module->SetContext(Defaults, Screen);
```

Each call replaces both maps. Screen fields override matching defaults for future instructions. Use an empty
screen map to return to defaults, or two empty maps to clear all fields. Each encoded JSON map may contain
up to 65536 UTF-8 bytes. If the call returns false, retry before sending. Previously accepted context may
still apply. Use only fields that the paired computer should receive.

### Isolated test

Only in a disposable development project, place the matching lab build of libWinkClient.dylib in
`Plugins/Wink/Binaries/Mac`. In Config/DefaultGame.ini set the Wink section's LoopbackPort to the isolated relay's port, for example

```ini
[Wink]
LoopbackPort=19033
```

Build.cs stages the optional library as a loose file in eligible Mac builds, alongside the packaged fonts.
Build the app after placing the library. Keep the module and its resources out of Test and Shipping archives.

The separate `loopback-test` library accepts only the configured loopback origin. The normal client
rejects loopback. A malformed port disables the client. Never distribute a test library or its configuration.
Use Inbox to enter the six digits from the test computer. Confirm only when the comparison numbers match.
After revocation, the panel warns that changing projects will lose drafts and unsent work. Back leaves the
local draft intact. Selecting Continue reveals the code field. The client can require separate approval
to replace a pending queue and a separate number check. A project reset clears drafts and attachments.
Sending saves text and an optional PNG up to 5 MB to the client queue. The internal media fixture may instead
supply one encoded M4A or MP4, subject to client validation. A local queue acknowledgement clears
the composer. It does not confirm delivery. Inbox shows up to 20 recent tasks with their latest replies. Filter by delivery status, open a row to read
the conversation or select the connection indicator to inspect activity and usage and refresh manually.
If the test computer publishes device names, edit the name in the connection panel. A conflicting change
requires reviewing the current name before saving again. The account name is read-only.

With the video API available, click Record game on a paired device with an empty attachment slot and no ink.
Drag an area of at least 24 points and 32 pixels per side, or select Whole screen for the game viewport.
If the client supports narration and the host already has microphone access, Mic off lets you opt into narration
for this movie. Stop returns to the composer with an MP4. Cancel drops the clip. A resize aborts recording. The encoder
accepts up to 45 seconds and 8 MB, at a requested 10 frames per second. Capturing frames synchronously
can affect game performance. There is no automatic send.

With the optional action API available, a conversation supports follow-ups, single-choice answers
and multiple selections. For a multiple-choice prompt, toggle options and confirm to send the selection
in the order displayed. The previous and next buttons move between conversations. Left and Right do
the same in an empty follow-up field. Use the copy button beside a response to copy its text.
On a settled follow-up, select the circle to mark it resolved. In a conversation this opens the next
follow-up or returns to the queue. Ticks stay local to this game and project. New messages reopen the task.
An editable pending task has a separate save control. Command+Enter or Control+Enter sends a valid draft.
Open a pending task and confirm Cancel to request cancellation. A previously delivered instruction may
have already run. Retry is explicit and creates a new task if the client approves. Acknowledgement
of a cancellation request does not guarantee that the computer stopped the work.

A compatible client exposes game capture, video, drawing and voice tools in the conversation.
With a compatible bridge you can add a voice note after a PNG capture or a silent MP4, in a new
instruction or a reply. The capture and note travel in a single task. To play the note, select its microphone
button. Previewing a recording does not send the draft. The client follows the application's foreground state.
A voice note requires an available source. Only synthetic M4A input has been tested. Stop, review the
attachment, then choose Send. Finish any separate draft before attaching a file to a reply.
Select a capture thumbnail to enlarge it. Close it with Escape or a click to return to the text field.
With a compatible client, the play button opens a local recording in a native player. A sent message
can also show a button to open its retained attachment. Files are loaded only on request.
A single choice sends its displayed text and original zero-based index. An unanswered question also accepts text.
The client separates its state by project and origin. The debug loopback client's test keys are memory-only,
so a new process needs fresh lab state. Do not use personal data or production credentials.

## Verify the native preview

From the repository root, with C++17 and .NET 8 available, run

```sh
c++ -std=c++17 -Wall -Wextra -Werror -pedantic unreal/Tests/native.cpp -o /tmp/wink-native-test
/tmp/wink-native-test
dotnet run --project unreal/Tests/Rules.csproj
```

The native tests cover capture state, drawing limits, normalized strokes, pixel bounds and message limits. The
rules fixture compares the descriptor with the real module rules. Building the plugin alone does not establish
visual or interaction parity. Before distribution, verify hit testing, focus restoration, capture exclusion,
resizing, DPI, map changes and clean Test and Shipping archives on each supported desktop platform.

[Design/icons.py](Design/icons.py) regenerates the embedded brushes from [ui/icons.json](../ui/icons.json)
using the Python standard library. Only maintainers changing the artwork need to run it. The historical web
adapter tools and frame tests remain separate reference fixtures. The native module does not load them.
