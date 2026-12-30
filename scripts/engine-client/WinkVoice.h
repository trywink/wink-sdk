#ifndef TRY_WINK_VOICE_H
#define TRY_WINK_VOICE_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
// macOS 26+. No permission requests. The host must provide NSMicrophoneUsageDescription
// and have previously obtained authorization. The lab variant cannot use the microphone.
int32_t wink_voice_available(void);
int32_t wink_voice_begin(void);
// Level in thousandths (0...1000), -1 on failure, -2 when the source has stopped.
int32_t wink_voice_level(void);
// Drain once per render tick until zero (no new level). The latest 64 samples are retained.
// Positive values are thousandths, -1 is failure and -2 is end after all samples are drained.
int32_t wink_voice_next_level(void);
int32_t wink_voice_finish(void);
// 0 while saving, -1 on failure, positive M4A byte count on success, max 1000000.
int32_t wink_voice_poll(uint8_t *bytes, int32_t capacity);
void wink_voice_cancel(void);
#ifdef WINK_ENGINE_LAB
// Injection of a synthetic M4A fixture only. No path, no permission, no playback.
int32_t wink_voice_lab_source(const uint8_t *bytes, int32_t count);
#endif
#ifdef __cplusplus
}
#endif
#endif
