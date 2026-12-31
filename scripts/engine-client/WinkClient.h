#ifndef TRY_WINK_CLIENT_H
#define TRY_WINK_CLIENT_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
// macOS 26+ dynamic library libWinkClient.dylib. UTF-8. One client per process.
// Copies arguments before returning. 1 = accepted for processing, 0 = refused.
// Synchronous fallback for one UTF-8 grapheme (<=256 bytes), size 8..256 pixels.
// Returns 1 for a visible square in straight RGBA8 sRGB, bottom row first. Capacity in bytes.
// Ignore output on failure. No open client required.
int32_t wink_client_glyph(const char *text, int32_t size, uint8_t *rgba, int32_t capacity);
// Initialize once, with a persistent absolute directory private to the game/project.
// Use an HTTPS origin or the explicit local test relay http://127.0.0.1:PORT.
int32_t wink_client_open(const char *directory, const char *origin);
int32_t wink_client_pair(const char *reference, const char *device_name);
// Pair with six digits. Wait for type=confirm id=attempt text=comparison digits,
// then call confirm with that id and 1 for explicit approval or 0 to deny.
// Debug loopback tests may supply an invitation directly. Never infer approval.
int32_t wink_client_confirm(const char *attempt, int32_t approved);
int32_t wink_client_refresh(void);
// For a visible capture only. One request at a time, 56...224 physical pixels.
// thumbnail/image or error/thumbnail, id=task, text=independent request serial, size=pixels.
// Read straight-alpha RGBA8 sRGB bottom-up once. Discard caches on blur, reset or close.
int32_t wink_client_thumbnail(const char *id, int32_t size);
int32_t wink_client_thumbnail_read(uint8_t *buffer, int32_t capacity);
// Queue foreground (1) or background (0) on host lifecycle transitions.
int32_t wink_client_active(int32_t active);
// One PNG (kind=0) or MP4 (kind=2) and one M4A in a single task.
// Task field voice="true" indicates an M4A. Preview by task ID and kind.
int32_t wink_client_capture_voice(const char *text, const uint8_t *capture, int32_t count,
    int32_t kind, const uint8_t *audio, int32_t audioCount);
int32_t wink_client_reply_capture_voice(const char *target, const char *text, const char *question,
    const uint8_t *capture, int32_t count, int32_t kind, const uint8_t *audio, int32_t audioCount);
// Queue two UTF-8 string-to-string JSON maps (at most 65536 bytes each).
// Screen overrides defaults. Use {} to clear. On rejection retry before sending.
// Only future instructions carry the merged fields inside their sealed body.
int32_t wink_client_screen(const char *defaults_json, const char *screen_json);
// status/blocked: text is an ISO 8601 UTC expiry, empty if indefinite.
// identifier/channel and identifier/device: text is the diagnostic ID, id is empty.
// Keep in memory for the paired account view. Never log these values.
// Explicit gesture only, after echo/available. Never attaches files.
// echo states: unavailable, available, checking, queued, received, confirmed
// (id is confirmation time in ISO 8601 UTC), failed or timeout.
int32_t wink_client_echo(void);
// type=alias state=account|device, id=decimal revision, text=alias (empty if cleared).
// Only device is editable. Quote the revision shown when editing started.
// type=action state=alias or type=error state=aliasConflict|busy|alias.
int32_t wink_client_alias(const char *name, int64_t revision);
// For text pass NULL,0. Optional PNG bytes, up to 5 MB. No file paths.
int32_t wink_client_send(const char *text, const uint8_t *png, int32_t count);
// One encoded attachment. kind=1 M4A, kind=2 MP4. Same queued/error flow as send.
// No microphone or capture access. The caller supplies already encoded bytes.
int32_t wink_client_media(const char *text, const uint8_t *bytes, int32_t count, int32_t kind);
// Conversation attachment. kind=0 PNG, 1 M4A, 2 MP4. Pass "" when not answering a question.
// A replace event must show its loss warning and be explicitly answered with
// wink_client_confirm using the supplied attempt ID. Dismissal means rejection.
int32_t wink_client_reply_media(const char *target, const char *text, const char *question,
                                const uint8_t *bytes, int32_t count, int32_t kind);
// Preview only after a user gesture. kind=0 retained PNG, 1 M4A, 2 MP4. Supply either a task ID with
// NULL,0 or an empty string with draft bytes. Events: preview image or opened/playing/closed or error preview.
int32_t wink_client_preview(const char *task, const uint8_t *bytes, int32_t count, int32_t kind);
int32_t wink_client_preview_close(void);
// For a retained PNG use kind=0 with a task ID. On preview/image consume once.
// Returns zero if absent, negative required size if too small, otherwise the byte count.
int32_t wink_client_image(uint8_t *bytes, int32_t capacity);
// Actions on the task currently shown. UTF-8. Pass empty strings for unused fields.
// reply: target=root task, text=body, question=optional question ID, option=-1
// or a zero-based choice. rewrite: target=editable item, text=new body.
// A received task gets a separate correction with refersTo=target.
// The action event acknowledges the target ID in both cases.
// retry/cancel: target=item ID. Do not retry an uncertain submission automatically.
// Actions emit queued for a new ID, action for rewrite/cancel, or error.
// task events also carry thread, kind, answers, refersTo. "removed" clears a row.
// entry events carry id=entry ID, state=kind, text=body, thread, about, header,
// multiple ("true"/"false"), optionCount, option0 through option7 as applicable.
// Keep distinct entries by ID. reply is the compatibility summary only.
int32_t wink_client_action(const char *action, const char *target,
                           const char *text, const char *question, int32_t option);
// Local FIFO only. No network. One consumer. Returns UTF-8 byte count including NUL,
// zero if empty, negative required capacity if insufficient (event retained).
// Each item is a flat JSON object, keys type,id,text,state. All are strings.
// type=status state=unpaired|pairing|paired|revoked|blocked|unavailable
// type=queued id=local task identifier. Never assume remote receipt.
// type=task id=task identifier text=original text state=pending|received|done|failed|cancelled
// cancelled means a failed receipt with the exact code "cancelled". Resume with reply, never retry.
// A pending task is in progress when deliveryActivity is sending or awaitingHost.
// An empty or missing deliveryActivity means no active delivery.
// type=reply id=task identifier text=answer state=done|progress
// type=error state=open|pair|send|refresh|busy|invalid|unavailable
// type=activity state=resting|live|checking. Cached light remains visible when resting.
// type=light state=red|orange|yellow|echo|waitingForStatus|green|checking id=ISO8601 last check or empty, text=agent
// type=usage state=messages|media id=ISO8601 reset, text=used/limit. unknown clears both.
// type=refreshed state=pairing status after manual sync. type=reset state=channel clears history.
int32_t wink_client_poll(char *buffer, int32_t capacity);
// One private local draft archive per paired client. Never submitted by the transport.
// Read(NULL, 0) queries the byte count (0 empty). Read the complete archive before writing.
// Read returns -1 on failure. Write returns 1 on success. Write(NULL, 0) deletes it.
// Limit 64 MiB. Read again after a channel reset. Do not store external paths.
int32_t wink_client_drafts_read(uint8_t *buffer, int32_t capacity);
int32_t wink_client_drafts_write(const uint8_t *bytes, int32_t count);
void wink_client_close(void);
#ifdef __cplusplus
}
#endif
#endif
