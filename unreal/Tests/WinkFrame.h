#pragma once

#include <cstddef>
#include <cstdint>

// The child gets only explicitly requested frames. The native bridge never saves a screenshot.
namespace WinkFrame
{
    inline bool Fits(int Width, int Height)
    {
        return Width > 0 && Width <= 8192 && Height > 0 && Height <= 8192 && Width * Height <= 4096 * 4096;
    }

    template <class Sink>
    bool WriteAll(Sink& Output, const std::uint8_t* Data, std::size_t Length)
    {
        while (Length > 0)
        {
            const int Requested = Length > 65536 ? 65536 : static_cast<int>(Length);
            const int Written = Output(Data, Requested);
            if (Written <= 0 || Written > Requested) return false;
            Data += Written;
            Length -= Written;
        }
        return true;
    }

    template <class Sink>
    bool Write(Sink&& Output, const char* Info, int Size, int Width, int Height, const std::uint8_t* BGRA, std::size_t PixelCount)
    {
        if (!Info || !BGRA || Size <= 0 || Size > 16384 || !Fits(Width, Height)) return false;
        if (PixelCount != static_cast<std::size_t>(Width * Height)) return false;

        std::uint8_t Header[12];
        const int Fields[] = { Size, Width, Height };
        for (int Field = 0; Field < 3; Field++)
        {
            for (int Byte = 0; Byte < 4; Byte++)
            {
                Header[Field * 4 + Byte] = static_cast<std::uint8_t>(Fields[Field] >> (Byte * 8));
            }
        }
        return WriteAll(Output, Header, sizeof(Header))
            && WriteAll(Output, reinterpret_cast<const std::uint8_t*>(Info), Size)
            && WriteAll(Output, BGRA, PixelCount * 4);
    }
}
