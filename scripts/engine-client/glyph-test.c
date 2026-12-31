// Exercise the actual Swift export, including UTF-8 boundaries and buffer ownership.
#include "WinkClient.h"
#include <assert.h>
#include <string.h>

static void check(const char *text, int side, int expect_color) {
    uint8_t bytes[4 + 256 * 256 * 4 + 4];
    int length = side * side * 4;
    memset(bytes, 0x5a, sizeof bytes);
    uint8_t *image = bytes + 4;
    assert(!wink_client_glyph(text, side, image, length - 1));
    for (int i = 0; i < length + 8; ++i) assert(bytes[i] == 0x5a);
    assert(wink_client_glyph(text, side, image, length));
    for (int i = 0; i < 4; ++i) {
        assert(bytes[i] == 0x5a);
        assert(image[length + i] == 0x5a);
    }
    int visible = 0, color = 0;
    for (int i = 0; i < length; i += 4) {
        if (!image[i + 3]) continue;
        visible++;
        if (image[i] > image[i + 2] + 20) color++;
    }
    assert(visible && (!expect_color || color));
}

int main(void) {
    // An unopened client cannot see or overwrite a previous channel's local drafts.
    uint8_t sentinel = 0x7f;
    assert(wink_client_drafts_read(NULL, 0) == -1);
    assert(wink_client_drafts_read(&sentinel, 1) == -1 && sentinel == 0x7f);
    assert(wink_client_drafts_write(&sentinel, 1) == 0);
    assert(wink_client_drafts_write(NULL, 0) == 0);
    const char *samples[] = {"👋", "👋🏽", "🇪🇸", "🧑🏽‍💻", "👨‍👩‍👧‍👦", "中", "á", "a\xcc\x81"};
    int sizes[] = {8, 16, 24, 32, 64, 96, 128, 256};
    for (size_t n = 0; n < sizeof sizes / sizeof *sizes; ++n)
        for (size_t i = 0; i < sizeof samples / sizeof *samples; ++i)
            check(samples[i], sizes[n], i < 4 && sizes[n] >= 16);
    uint8_t buffer[256 * 256 * 4];
    const char *invalid[] = {NULL, "", "ab", "\xff", "\n", " "};
    for (size_t i = 0; i < sizeof invalid / sizeof *invalid; ++i)
        assert(!wink_client_glyph(invalid[i], 32, buffer, sizeof buffer));
    assert(!wink_client_glyph("A", 32, NULL, sizeof buffer));
    assert(!wink_client_glyph("A", 7, buffer, sizeof buffer));
    assert(!wink_client_glyph("A", 257, buffer, sizeof buffer));
    assert(!wink_client_glyph("A", INT32_MAX, buffer, sizeof buffer));
    return 0;
}
