#ifndef TRY_WINK_VIDEO_H
#define TRY_WINK_VIDEO_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
// One silent, in-game movie. Input RGBA8 rows start at the bottom, sRGB.
// Elapsed times use a monotonic clock, in milliseconds since begin.
int32_t wink_video_available(void);
int32_t wink_video_begin(int32_t width, int32_t height, int32_t fps);
// Explicit per-movie opt-in. Requires wink_voice_available(). Do not start a separate note.
int32_t wink_video_begin_with_voice(int32_t width, int32_t height, int32_t fps);
// 1 copied, 0 drop frame on backpressure, -1 abort.
int32_t wink_video_frame(const uint8_t *rgba, int32_t count, int32_t elapsedMs);
int32_t wink_video_finish(int32_t elapsedMs);
// Supply 8,000,000 bytes. Returns 0 while waiting, -1 failure, or the MP4 byte count.
int32_t wink_video_poll(uint8_t *out, int32_t capacity);
void wink_video_cancel(void);
#ifdef __cplusplus
}
#endif
#endif
