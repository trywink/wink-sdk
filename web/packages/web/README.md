# @trywink/web

Install with `npm install -D @trywink/web@latest`. For a script tag, download `wink-script-vX.Y.Z.zip` from the [latest release](https://github.com/trywink/wink-sdk/releases/latest).

The browser runtime handles capture, delivery and replies through Wink Cloud. To add it to a site, follow the [installation guide](https://github.com/trywink/wink-sdk/blob/main/docs/INSTALLATION.md#web).

Wink is free for people without employees and for nonprofit organizations. A company may try it for 15 days and then needs a commercial license: write to [hola@trywink.dev](mailto:hola@trywink.dev). The [license](https://github.com/trywink/wink-sdk/blob/main/LICENSE.md) has the exact terms.

## Paired devices

Pairing pins the computer's keys. A new origin, including a new port, has a different identity. So does each channel
at one origin, and `project` in `Wink.start()` says which channel the page uses. The Vite and Next.js adapters set it.
The browser keeps
a non-extractable Ed25519 key and encrypts the other seeds under a non-extractable AES key. Same-origin scripts can
still use the keys and read the overlay's captures and saved conversations. Treat a HAR or NetLog as a password.
It can include a live Wink Cloud token.

Attachments are compressed only when the computer has said, in a signed announcement of the last minute, that it can
open them: `winkTransfer: 1` for PNG and M4A, and `winkTransferRaw: 1` too for page captures and recorded pages.
A worker compresses them in memory and leaves no files in the site's storage. If it is not available, or compression
saves no space, Wink sends the original attachment.

Wink saves tasks in the browser before sending them to Wink Cloud. The pairing and what waits to go are in
`localStorage` and in IndexedDB, so an app that clears `localStorage` loses neither. Clearing the site's data, closing a private window, or Safari clearing a site that has not been used for days loses both:
link the browser again with a new code, and unlink the old device on the computer. The outbox resumes pending uploads and retries after a reload. A `wink-clock` window event reports stale and future deliveries with the sender,
id and difference in milliseconds. No message content goes into this event.

## Recording an area

The area is marked once, before the browser asks what to share. Chrome cuts this same tab itself. Safari and Firefox share
a window or a screen, and so can Chrome: there a few black and white squares, drawn at random for each recording, show over
the area and turn round once, and Wink looks for them in the picture to know where the area is. They are not in the movie.
When it cannot be told for certain (another window was chosen, the page does not fit in what is shared, or something covers
the area), Wink asks for it again on a still of what is shared.

## Recording everything

What the browser shares serves the next recordings too, once this page has been seen in it. In Chrome, this tab is known
without anything on the page. For a window, the same squares show once in the middle of the page: the first time, and again
if the window moved or changed size, or the page was hidden, since its tab may be in another window by then.

If the page is not seen in what was just chosen, that is another window. It is recorded all the same, shared no longer
when the recording ends, and the browser asks again the next time. Firefox does not say whether it shares a window or a
screen. What may be the whole screen, because this window fills it or another screen is smaller, goes the same way.

If the page is no longer seen in what was shared before, the browser asks again at once. Safari lets a page ask only right
after a tap, and looking takes longer: there Wink says that the recording could not start, and the next tap asks.

## When a recording stops

A recording of everything, or of an area that Chrome cuts, goes on until it is stopped, its time runs out or the browser
stops sharing. An area of a window or a screen also stops, keeping what there is, if its tab is hidden or what is shared
changes size. With the area marked once, it also stops if the page changes size or zoom, two fingers included, or if its
window moves while a screen is shared. Firefox does not say whether it shares a window or a screen, so there moving the
window always stops it. An area marked again on the still is a place on what is shared, not on the page, so neither of
those stops it. A phone's browser records the page, and the computer cuts it.

## Recording and upload limits

Only Wink Cloud sets the limits. Each session brings the ones in force for the channel, as `policy`, and the browser uses
those for the text counter, the recording timer and the checks before an upload. See [what a message may measure](https://github.com/trywink/wink-sdk/blob/main/docs/PROTOCOL.md#what-a-message-may-measure) for every field. Until a browser has had its first session, it uses the values of `bootstrap` in `transport/limits.mjs`.

Instruction text has a limit in grapheme clusters and another in UTF-8 bytes. Both apply to edits too.

Screen and page recordings stop at the limit for video, with or without a microphone. Voice notes stop at the limit for
audio. There, the recording stays in the composer for review. Send or discard it there. A recording made
from a conversation stays in that conversation, on its original channel. WebM and MP4 may need up to the last
150 ms to finish encoding. The overlay displays “Saving recording…” as the microphone and screen are released.
If the browser suspends the timer past the limit, Wink reports the failure and leaves out the overlong recording.

| Attachment             | Maximum duration | Maximum bytes per type per send |
| ---------------------- | ---------------- | ------------------------------- |
| Video or recorded page | `videoSeconds`   | `video`                         |
| Voice or other audio   | `audioSeconds`   | `audio`                         |
| Screenshot             | —                | `screenshot`                    |

Generic documents are rejected. These limits apply to the upload after optional compression. Each type shares a single allowance across the entire send or edit. It includes all encrypted files of that type
(16 bytes per MiB chunk for authentication) and the full encrypted envelope once. The browser measures the envelope using equal-length file references
before the first upload and checks the actual sealed bytes again before submitting the instruction. Page captures count as screenshots and page recordings as video.
A separate voice file counts toward audio.

The browser checks the full set before requesting an upload. Each new grant declares the ciphertext size, media
type and video flag. Audio and video also declare the measured duration in milliseconds. Page capture and recording
members carry `grouped: true`. The browser must be able to read a media file's duration before it can send it.
Screen recording and page capture run in the browser. Voice recording requires microphone access and a computer that accepts voice notes.

A definitive media refusal in the queue shows the reason and offers a discard action. A reply
can be discarded independently. Discarding a rejected task with unsent replies lists every affected item
before removal. An uncertain delivery stays in the queue for reconciliation with the host.

Use Wink only on trusted development pages: see [which pages to pair](https://github.com/trywink/wink-sdk/blob/main/docs/INSTALLATION.md#which-pages-to-pair). Anyone who opens the page can see the overlay.

## SDK tests

The code is in `src/`. `npm run build` makes `wink.js`, the file that a page loads, out of it.

Run `npm test` from `web/` to check the transport and browser overlay. To run only the overlay checks, use `node test/run.mjs` in this package. The runner needs Chrome or Chromium and exits with status 2 if neither is available. The overlay checks share work between two Chrome instances with separate profiles. Use `WINK_WEB_WORKERS=1 node test/run.mjs` to run sequentially, or `node test/run.mjs letters.js` to run a single page. See the [sealed message tests](sealed/README.md#tests) for cross-browser checks.

Run `swift test` at the repository root to check `src/` against the iOS SDK: its texts are those of `ios/Sources/Wink/Localizable.xcstrings`, and `scripts/icons.py` generates its icons from `ui/icons.json`.

See the [third-party notices](THIRD-PARTY-NOTICES.md).
