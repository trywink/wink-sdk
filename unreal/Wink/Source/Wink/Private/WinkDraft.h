#pragma once

#include <algorithm>
#include <cmath>
#include <vector>

// The same normalized points drive Slate's live ink and the local snapshot.
namespace WinkDraft
{
    // Bound a hitch to one display history. Empty is not a silent sample.
    template<class Next, class Append>
    int DrainLevels(Next Read, Append Sample)
    {
        for (int I=0; I<64; ++I)
        {
            const int Level = Read();
            if (Level <= 0) return Level;
            Sample(Level);
        }
        return 0;
    }

    // Slate stores the source length of a shaped glyph in one byte. Keep at most 240 units of
    // an oversized grapheme visible, leaving room below that limit. Zero-width spaces preserve
    // all subsequent source offsets without splitting a surrogate pair or ending on a joiner.
    template<class Unit>
    void BoundCluster(Unit* Display, int First, int End)
    {
        if (End - First <= 255) return;
        int Cut = First + 240;
        if (Display[Cut - 1] >= 0xD800 && Display[Cut - 1] <= 0xDBFF) --Cut;
        while (Cut > First && Display[Cut - 1] == 0x200D) --Cut;
        std::fill(Display + Cut, Display + End, static_cast<Unit>(0x200B));
    }

    struct Balance
    {
        int Left = 280;
        bool Bytes = false;
        int Limit = 280;
    };

    inline Balance Remaining(int Characters, int Utf8Bytes, int CharacterLimit = 280, int ByteLimit = 5000)
    {
        const int Letters = CharacterLimit - Characters;
        const int Bytes = ByteLimit - Utf8Bytes;
        return Letters >= 0 && Bytes < Letters ? Balance{Bytes, true, ByteLimit} : Balance{Letters, false, CharacterLimit};
    }

    enum class Mode { Folded, Bar, Drawing, Choosing, Capturing, Writing };
    struct Point { float X, Y; };
    using Stroke = std::vector<Point>;

    struct Zone
    {
        float Left = 0, Top = 0, Right = 0, Bottom = 0, Width = 0, Height = 0;
        bool Dragged = false;

        bool Mark(float X, float Y, float EndX, float EndY, float W, float H)
        {
            Dragged |= std::hypot(EndX-X,EndY-Y) >= 10;
            Width = W;
            Height = H;
            Left = std::clamp(std::min(X,EndX),0.f,W);
            Right = std::clamp(std::max(X,EndX),0.f,W);
            Top = std::clamp(std::min(Y,EndY),0.f,H);
            Bottom = std::clamp(std::max(Y,EndY),0.f,H);
            return !Dragged || (Right-Left >= 24 && Bottom-Top >= 24);
        }

        // A failed crop must never fall back to the full viewport.
        struct Rect { int X, Y, W, H; };
        Rect Pixels(int W, int H, bool Video) const
        {
            if (!Dragged) return {0,0,W,H};
            if (Width <= 0 || Height <= 0 || Right-Left < 24 || Bottom-Top < 24) return {};
            const int X = int(std::floor(Left*W/Width)), Y = int(std::floor(Top*H/Height));
            int DX = std::min(W,int(std::ceil(Right*W/Width)))-X;
            int DY = std::min(H,int(std::ceil(Bottom*H/Height)))-Y;
            if (Video && (DX < 32 || DY < 32)) return {};
            if (Video) DX -= DX%2;
            if (DY%2) DY += (!Video && Y+DY<H) ? 1 : -1;
            return {X,Y,DX,DY};
        }
    };

    struct State
    {
        Zone Area;
        Mode Current = Mode::Folded;
        std::vector<Stroke> Strokes;
        int Points = 0;
        // Bound raster work even if successive input events alternate across the whole viewport.
        float Travel = 0.f;
        bool HasPicture = false;
        bool AcceptingStroke = false;

        bool CanDraw() const { return !HasPicture && (Current == Mode::Bar || Current == Mode::Drawing); }
        bool CanBeginStroke() const { return CanDraw() && Current == Mode::Drawing && Points < 8192 && Strokes.size() < 256; }

        bool CanCapture() const { return Current != Mode::Choosing && Current != Mode::Capturing && Current != Mode::Writing && !HasPicture; }
        bool RequestCapture()
        {
            if (!CanCapture()) return false;
            Current = Mode::Capturing;
            return true;
        }

        void Captured(bool Valid)
        {
            if (Current != Mode::Capturing) return;
            HasPicture = Valid;
            Current = Valid ? Mode::Writing : Mode::Bar;
            if (Valid) Erase();
        }

        void Erase() { Strokes.clear(); Points = 0; Travel = 0.f; AcceptingStroke = false; }

        void Add(float X, float Y, bool Begin)
        {
            if (Begin) AcceptingStroke = false;
            if (Current != Mode::Drawing || HasPicture || Points >= 8192 || !std::isfinite(X) || !std::isfinite(Y)) return;
            if (Begin)
            {
                if (!CanBeginStroke()) return;
                Strokes.emplace_back();
                AcceptingStroke = true;
            }
            else if (!AcceptingStroke || Strokes.empty()) return;
            const Point Next{std::clamp(X, 0.f, 1.f), std::clamp(Y, 0.f, 1.f)};
            if (!Begin)
            {
                const Point Last = Strokes.back().back();
                const float Step = std::max(std::abs(Next.X - Last.X), std::abs(Next.Y - Last.Y));
                // Press and release at the same position is a dot, never a zero-length line batch.
                if (Step == 0.f || Travel + Step > 32.f) return;
                Travel += Step;
            }
            Strokes.back().push_back(Next);
            ++Points;
        }
    };

    inline bool Fits(int Width, int Height)
    {
        return Width > 0 && Height > 0 && Width <= 8192 && Height <= 8192 && Width * Height <= 4096 * 4096;
    }

    template<class Pixel>
    void Paint(const State& Draft, int Width, int Height, float Scale, Pixel Set)
    {
        if (!Fits(Width, Height) || !std::isfinite(Scale)) return;
        const float Radius = std::clamp(1.5f * Scale, 1.f, 8.f);
        for (const auto& Line : Draft.Strokes)
        {
            if (Line.empty()) continue;
            Point A = Line.front();
            for (Point B : Line)
            {
                const float DX = (B.X - A.X) * Width, DY = (B.Y - A.Y) * Height;
                const int Steps = 1 + static_cast<int>(std::max(std::abs(DX), std::abs(DY)));
                for (int I = 0; I <= Steps; ++I)
                {
                    const float X = A.X * Width + DX * I / Steps, Y = A.Y * Height + DY * I / Steps;
                    for (int V = std::max(0, static_cast<int>(Y - Radius)); V < Height && V <= Y + Radius; ++V)
                    {
                        for (int U = std::max(0, static_cast<int>(X - Radius)); U < Width && U <= X + Radius; ++U)
                        {
                            const float P = U + 0.5f - X, Q = V + 0.5f - Y;
                            if (P * P + Q * Q <= Radius * Radius) Set(V * Width + U);
                        }
                    }
                }
                A = B;
            }
        }
    }
}
