#pragma once

#include <algorithm>
#include <optional>

namespace WinkPlacement
{
    struct Insets { double Left, Top, Right, Bottom; };
    struct Point { double X, Y; };

    inline Insets InboxInsets(Insets Safe)
    {
        return {std::max(16., Safe.Left), Safe.Top + 8, std::max(16., Safe.Right), Safe.Bottom + 12};
    }

    inline double InboxWidth(double Width, Insets Safe)
    {
        const auto Edge = InboxInsets(Safe);
        return std::clamp(Width - Edge.Left - Edge.Right, 280., 440.);
    }

    struct TabWidths { float All, Send, Progress; bool Fits; };

    // Share space equally until a longer label needs its minimum width.
    inline TabWidths InboxTabs(float Available, float All, float Send, float Progress)
    {
        float Widths[] = {All, Send, Progress};
        std::sort(Widths, Widths + 3);
        if (All + Send + Progress > Available) return {0, 0, 0, false};
        const float Largest = std::max(Widths[2], Available / 3);
        const float Middle = std::max(Widths[1], (Available - Largest) / 2);
        const float Share = Available - Largest - Middle;
        return {std::max(All, Share), std::max(Send, Share), std::max(Progress, Share), true};
    }

    struct Position
    {
        bool Left = false;
        // A temporary clamp, including one for the open bar, must never replace a drag.
        std::optional<double> ChosenY;

        void Drag(double X, double Y, double Width)
        {
            Left = X < Width * 0.5;
            ChosenY = Y;
        }

        Point Center(double Width, double Height, Insets Safe) const
        {
            constexpr double Edge = 16.0 + 64.0 / 2.0;
            const double First = Safe.Left + Edge;
            const double Last = std::max(First, Width - Safe.Right - Edge);
            const double Top = Safe.Top + Edge;
            const double Bottom = std::max(Top, Height - Safe.Bottom - Edge);
            return {Left ? First : Last, std::clamp(ChosenY.value_or(Height * 0.8), Top, Bottom)};
        }

        struct Layout
        {
            bool Flat, Compact, Reverse;
            double ButtonWidth, Width, Height;
        };

        struct DrawingBar
        {
            static constexpr double Gap = 4;
            static constexpr double Margin = 8;
            static constexpr double Mark = 56;
            static constexpr double CompactFace = 44;
            static constexpr double Face = 48;
            static constexpr double CompactPad = 6;
            static constexpr double Pad = 4;
            static constexpr double Fixed = 3 * Margin + Mark + 2 * Gap;
            static constexpr double CompactLength = Fixed + 2 * CompactPad + 3 * CompactFace;
            static constexpr double Length = Fixed + 2 * Pad + 3 * Face;

            static double Circle(const Layout& Form)
            {
                return std::min(Form.ButtonWidth, Form.Compact && !Form.Flat ? CompactFace : Face);
            }
        };

        Layout Shape(double Width, double Height, Insets Safe, bool Drawing = false) const
        {
            const double Room = Height - Safe.Top - Safe.Bottom - 16;
            if (Drawing)
            {
                using D = DrawingBar;
                const bool Flat = Room < D::CompactLength;
                const bool Compact = Room < 420;
                const double Available = Width - Safe.Left - Safe.Right - 32;
                const double Button = Flat ? std::clamp((Available - D::Fixed - 2 * D::Pad) / 3, 24., D::Face) : D::Face;
                return {Flat, Compact, Flat ? Left : Center(Width, Height, Safe).Y <= Height / 2,
                        Button, Flat ? D::Fixed + 2 * D::Pad + 3 * Button : 72.,
                        Flat ? 72. : Compact ? D::CompactLength : D::Length};
            }
            const bool Flat = Room < 352;
            const double Button = Flat ? std::clamp((Width - Safe.Left - Safe.Right - 132) / 6, 24., 48.) : 48;
            return {Flat, Room < 420, Flat ? Left : Center(Width, Height, Safe).Y <= Height / 2,
                    Button, Flat ? 112 + Button * 6 : 72, Flat ? 72. : Room < 420 ? 352. : 420.};
        }

        Insets Bar(double Width, double Height, Insets Safe, bool Drawing = false) const
        {
            const auto Form = Shape(Width, Height, Safe, Drawing);
            const Point Mark = Center(Width, Height, Safe);
            const double X = Mark.X - (Left ? 36 : Form.Width - 36);
            const double Y = Mark.Y - (Form.Reverse ? 36 : Form.Height - 36);
            const double Top = Safe.Top + 8;
            const double Bottom = Safe.Bottom + 8;
            return {std::clamp(X, Safe.Left + 8, std::max(Safe.Left + 8, Width - Safe.Right - 8 - Form.Width)),
                    std::clamp(Y, Top, std::max(Top, Height - Bottom - Form.Height)),
                    Safe.Right + 8, Bottom};
        }
    };
}
