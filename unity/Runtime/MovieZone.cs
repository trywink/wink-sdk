#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;

namespace TryWink
{
    // GUI points start at the top. ReadPixels expects physical pixels from the bottom.
    internal readonly struct MovieZone
    {
        internal readonly int X, Y, Width, Height;
        internal MovieZone(int x, int y, int width, int height)
        { X = x; Y = y; Width = width; Height = height; }

        // A release can mean the whole view (true, null), a crop (true, area), or neither.
        internal struct Trace
        {
            private bool active, dragged;
            internal float StartX { get; private set; }
            internal float StartY { get; private set; }
            internal float X { get; private set; }
            internal float Y { get; private set; }

            internal void Begin(float x, float y)
            {
                StartX = X = x;
                StartY = Y = y;
                active = true;
                dragged = false;
            }

            internal void Move(float x, float y)
            {
                if (!active) return;
                X = x;
                Y = y;
                // Returning to the starting point must never select the whole game.
                dragged |= Dragged(x - StartX, y - StartY);
            }

            internal void Cancel() => this = default;

            internal bool Finish(float x, float y, int left, int bottom, int width, int height,
                float scale, bool capture, out MovieZone? selected)
            {
                selected = null;
                if (!active) return false;
                Move(x, y);
                active = false;
                if (!(scale > 0) || width <= 0 || height <= 0) return false;
                if (!dragged) return true;
                selected = Crop(StartX, StartY, x, y, left, bottom, width, height, scale, capture);
                return selected.HasValue;
            }
        }

        internal static bool Dragged(float dx, float dy) => dx * dx + dy * dy >= 100;

        internal static MovieZone? Crop(float ax, float ay, float bx, float by, int left, int bottom,
            int width, int height, float scale, bool capture = false)
        {
            float x0 = Math.Max(0, Math.Min(ax, bx)), y0 = Math.Max(0, Math.Min(ay, by));
            float x1 = Math.Min(width / scale, Math.Max(ax, bx)), y1 = Math.Min(height / scale, Math.Max(ay, by));
            if (!(x1 - x0 >= 24 && y1 - y0 >= 24)) return null;
            int x = (int)Math.Floor(x0 * scale), y = (int)Math.Floor(y0 * scale);
            int w = Math.Min(width, (int)Math.Ceiling(x1 * scale)) - x;
            int h = Math.Min(height, (int)Math.Ceiling(y1 * scale)) - y;
            // Do not widen a narrow selection to satisfy the native encoder.
            if (w < 1 || h < 1 || (!capture && (w < 32 || h < 32))) return null;
            return new MovieZone(left + x, bottom + height - y - h, w, h);
        }

        // GetPixels32 and SetPixels32 both use bottom-first rows.
        internal T[] Extract<T>(T[] pixels, int width, int height)
        {
            if (X < 0 || Y < 0 || Width <= 0 || Height <= 0 || X > width - Width || Y > height - Height ||
                pixels.LongLength != (long)width * height) throw new ArgumentOutOfRangeException();
            var crop = new T[Width * Height];
            for (int y = 0; y < Height; y++)
                Array.Copy(pixels, (Y + y) * width + X, crop, y * Width, Width);
            return crop;
        }
    }
}
#endif
