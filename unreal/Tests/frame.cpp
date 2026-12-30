// Feed the real C++ frame writer to the real browser adapter, without needing an engine installation.
#include "WinkFrame.h"
#include <cassert>
#include <cstdio>
#include <vector>

#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

int main()
{
#if defined(_WIN32)
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    constexpr int Width = 960;
    constexpr int Height = 600;
    constexpr char Labels[] = R"({"project":"/local/Project A","scene":"Forest","screen":"Pause","version":"5.5","platform":"Mac"})";
    std::vector<std::uint8_t> Viewport(Width * Height * 4);
    for (int Row = 0; Row < Height; Row++)
    {
        for (int Col = 0; Col < Width; Col++)
        {
            const auto Offset = (Row * Width + Col) * 4;
            Viewport[Offset + (Col < 80 ? 0 : 1)] = 255;
        }
    }

    const auto Broken = [](const std::uint8_t*, int) { return 0; };
    const auto Impossible = [](const std::uint8_t*, int Size) { return Size + 1; };
    const auto Never = [](const std::uint8_t*, int) { assert(false); return -1; };
    const int Size = sizeof(Labels) - 1;
    const auto Pixels = Viewport.data();
    assert(!WinkFrame::Write(Broken, Labels, Size, Width, Height, Pixels, Width * Height));
    assert(!WinkFrame::Write(Impossible, Labels, Size, Width, Height, Pixels, Width * Height));
    assert(!WinkFrame::Write(Never, Labels, Size, Width, Height, Pixels, Width * Height - 1));
    assert(!WinkFrame::Write(Never, Labels, 16385, Width, Height, Pixels, Width * Height));
    assert(!WinkFrame::Write(Never, Labels, Size, 0, Height, Pixels, 0));
    assert(!WinkFrame::Fits(8193, 5) && !WinkFrame::Fits(5, 8193) && !WinkFrame::Fits(4097, 4096));
    assert(WinkFrame::Fits(4096, 4096) && WinkFrame::Fits(7680, 2160));
    const auto ShortWrite = [](const std::uint8_t* Data, int Length)
    {
        assert(Length <= 65536);
        return static_cast<int>(std::fwrite(Data, 1, Length > 3071 ? 3071 : Length, stdout));
    };
    return WinkFrame::Write(ShortWrite, Labels, Size, Width, Height, Pixels, Width * Height) ? 0 : 1;
}
