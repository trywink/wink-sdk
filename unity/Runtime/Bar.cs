#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;

namespace TryWink
{
    // Logical pixels in the safe area. Keep the two pairs together even in a short player window.
    internal readonly struct Bar
    {
        internal enum Tool { Capture, Record, Draw, Erase, Chat, Inbox, Close }
        internal const float Mark = 64, Margin = 16, Center = Margin + Mark / 2;
        // Use the rendered viewport, never the desktop resolution. A high-DPI
        // display can have a small Game View beside the inspector.
        internal static float Density(float width, float height, float dpi, int canvasScale = 0)
        {
            float shortSide = Math.Min(width, height);
            // A dense phone can fit a full 320 x 480 logical viewport before
            // the shorter edge alone reaches the desktop threshold.
            bool triple = canvasScale == 0 ? dpi >= 400 : canvasScale == 3;
            if (shortSide >= 960 && Math.Max(width, height) >= 1440 && triple) return 3;
            bool fitsPhone = shortSide >= 640 && Math.Max(width, height) >= 960;
            return shortSide >= 1440 || (fitsPhone && dpi >= 180) ? 2 : 1;
        }

        private const float DrawingGap = 4, DrawingInset = 6, DrawingButton = 44;
        private const float DrawingEnds = 8 + 8 + 56 + 8; // Edges, gap and mark slot.
        private const float CompactDrawing = DrawingEnds + 2 * DrawingInset + 3 * DrawingButton + 2 * DrawingGap;
        internal readonly bool Flat, Compact;
        internal readonly float X, Y, Width, Height;
        private readonly bool reverse, mini;
        private readonly float button, gap, pad;

        internal readonly struct Bounds
        {
            internal readonly float X, Y, Width, Height;
            internal Bounds(float x, float y, float width, float height)
            { X = x; Y = y; Width = width; Height = height; }
        }

        // Reserve the measured minimum for long labels and share the rest equally.
        internal static (float All, float Send, float Working)? InboxTabs(float available, float all, float send, float working)
        {
            if (all + send + working > available) return null;
            float widest = Math.Max(all, Math.Max(send, working));
            float middle = all + send + working - widest - Math.Min(all, Math.Min(send, working));
            float rest = available - Math.Max(widest, available / 3);
            float share = rest - Math.Max(middle, rest / 2);
            return (Math.Max(all, share), Math.Max(send, share), Math.Max(working, share));
        }

        // Coordinates are already relative to the safe area, in logical units.
        internal static (float X, float Width) InboxFrame(float safeWidth, float leftInset, float rightInset)
        {
            float left = Math.Max(0, Margin - leftInset);
            float available = safeWidth - left - Math.Max(0, Margin - rightInset);
            float width = Math.Min(440, available);
            return (left + (available - width) / 2, width);
        }

        internal static Bounds RecordingPill(float center, float y, bool left)
        {
            const float gap = 12, width = 62;
            return new Bounds(left ? center + Mark / 2 + gap : center - Mark / 2 - gap - width,
                y - 15, width, 30);
        }

        internal const float WaveBar = 4;
        internal static int WaveSlots(float width) => Math.Max(6, (int)((width + WaveBar) / (2 * WaveBar)));
        internal static float WaveHeight(float level, float height) =>
            2 * WaveBar + (height - 2 * WaveBar) * Math.Max(0, Math.Min(1, level));

        // The default follows the full game viewport. Only a drag chooses a
        // fraction of the available safe travel, retained across resizes.
        internal readonly struct Placement
        {
            internal readonly bool Left;
            private readonly float? fraction;

            internal Placement(float x, float y, float width, float height)
            {
                Left = x < width / 2;
                fraction = Math.Max(0, Math.Min(1, (y - Center) / (height - 2 * Center)));
            }

            internal float X(float width) => Left ? Center : width - Center;

            internal float Y(float gameHeight, float safeTop, float scale, float height)
            {
                if (fraction.HasValue) return Center + fraction.Value * (height - 2 * Center);
                float desired = (gameHeight * .8f - safeTop) / scale;
                return Math.Max(Center, Math.Min(height - Center, desired));
            }
        }

        internal Bar(float width, float height, bool left, float markY, bool mini = false)
        {
            this.mini = mini;
            Flat = height < (mini ? CompactDrawing : 352) + 16;
            Compact = !Flat && height < 420 + 16;
            reverse = Flat ? left : markY <= height / 2;
            gap = Flat ? 6 : Compact ? 2 : 8;
            pad = Compact ? 2 : 4;
            float fixedSpace = 16 + 4 * pad + 4 * gap + 56;
            button = Flat ? Math.Min(48, (width - 20 - fixedSpace) / 6) : Compact ? 44 : 48;
            Width = Flat ? fixedSpace + 6 * button : 72;
            Height = Flat ? 72 : Compact ? 352 : 420;
            if (mini)
            {
                Width = Flat ? Math.Min(240, width - 32) : 72;
                Height = Flat ? 72 : Compact ? CompactDrawing : 240;
                pad = Compact ? DrawingInset : 4;
                button = Flat ? (Width - DrawingEnds - 2 * pad - 2 * DrawingGap) / 3 : Compact ? DrawingButton : 48;
            }
            X = left ? Center - 36 : width - Width - (Center - 36);
            Y = Math.Max(8, Math.Min(height - Height - 8, markY - (reverse ? 36 : Height - 36)));
        }

        private Bounds At(float offset, float length, float breadth) => Flat
            ? new Bounds(X + offset, Y + (Height - breadth) / 2, length, breadth)
            : new Bounds(X + (Width - breadth) / 2, Y + offset, breadth, length);

        private float Pair => 2 * (button + pad) + (Compact || Flat ? 0 : 4);
        private float Offset(float start, float length) => reverse ? (Flat ? Width : Height) - start - length : start;
        private float Tools => 3 * button + 2 * pad + 2 * DrawingGap;
        private float DrawingStart => Offset(Compact || Flat ? 8 : 4, Tools);
        internal Bounds Group(bool second) => mini ? At(DrawingStart, Tools, 56) :
            At(Offset(8 + (second ? Pair + gap : 0), Pair), Pair, 56);

        internal Bounds Button(Tool tool)
        {
            int index = (int)tool;
            if (mini)
            {
                if (tool == Tool.Close) return At(reverse ? 4 : (Flat ? Width : Height) - 68, 64, 64);
                return At(DrawingStart + pad + (index - (int)Tool.Draw) * (button + DrawingGap), button, 48);
            }
            if (tool == Tool.Close) return At(reverse ? 8 : (Flat ? Width : Height) - 64, 56, 56);
            float start = index < 4
                ? Offset(8 + (index / 2) * (Pair + gap), Pair) + pad + (index % 2) * (button + (Flat || Compact ? 0 : 4))
                : Offset(8 + 2 * (Pair + gap) + (index - 4) * (button + gap), button);
            return At(start, button, 48);
        }
    }
}
#endif
