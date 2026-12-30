#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;
using System.Collections.Generic;
using System.Globalization;

namespace TryWink
{
    // Geometry from ui/icons.json. Rasterize only when creating the overlay. No scene assets or Resources.
    internal sealed class Art
    {
        internal const uint Ink = 0x16161DFF, Paper = 0xFFF6EFFF, Pink = 0xFF3D8BFF;
        internal readonly int Size;
        internal readonly byte[] Pixels;
        private readonly double scale;
        private readonly struct Point
        {
            internal readonly double X, Y;
            internal Point(double x, double y) { X = x; Y = y; }
        }

        private Art(int size, double box)
        {
            Size = size;
            Pixels = new byte[size * size * 4];
            scale = size / box;
        }

        internal static Art Mark(bool left, bool close, int density = 2)
        {
            var art = new Art(64 * density, 100);
            art.Path(Square, close ? Pink : Ink, 0, left);
            art.Path(close ? Cross : Glyph, close ? Ink : Paper, close ? 8 : 7.26);
            if (!close) art.Line(new Point(68.82, 39.12), new Point(68.82, 39.12), 5.94, Pink);
            return art;
        }

        internal static Art Icon(string path, uint tint = Ink, double stroke = 2, int size = 48)
        {
            var art = new Art(size, 24);
            art.Path(path, tint, stroke);
            if (path == Record) art.Line(new Point(12, 12), new Point(12, 12), 4, tint == Ink ? Pink : tint);
            return art;
        }

        internal static Art Chevron(string path, uint tint, int density = 2) => Resolve(Icon(path, tint, 2.4, 80 * density), 4, tint);

        internal static Art Dismiss(int density = 2) =>
            Resolve(Icon("M 7 7 L 17 17 M 17 7 L 7 17", Ink, 2.5, 80 * density), 4, Ink);

        internal static Art DisplayMask(bool desktop, int density = 2, int points = 20)
        {
            // The screen and frame share the live connection tint at different opacities.
            const string tablet = "M 6 2 L 18 2 C 19 2 19 3 19 4 L 19 20 C 19 21 19 22 18 22 L 6 22 " +
                "C 5 22 5 21 5 20 L 5 4 C 5 3 5 2 6 2 Z";
            const string monitor = "M 3 3 L 21 3 C 22 3 22.5 3.5 22.5 4.5 L 22.5 16 C 22.5 17 22 17.5 21 17.5 " +
                "L 3 17.5 C 2 17.5 1.5 17 1.5 16 L 1.5 4.5 C 1.5 3.5 2 3 3 3 Z";
            var art = new Art(points * 4 * density, 24);
            string outline = desktop ? monitor : tablet;
            art.Path(outline, 0xFFFFFF66, 0);
            art.Path(outline, 0xFFFFFFFF, 1.7);
            if (desktop)
            {
                art.Path("M 2 14 L 22 14 L 22 17 L 2 17 Z", 0xFFFFFFFF, 0);
                art.Path("M 9 17 L 15 17 L 15 21 L 9 21 Z", 0xFFFFFFFF, 0);
                art.Path("M 8.5 21 L 15.5 21", 0xFFFFFFFF, 1.6);
            }
            else art.Path("M 9.5 19.8 L 14.5 19.8", 0xFFFFFFFF, 1.2);
            return Resolve(art, 4, 0xFFFFFFFF);
        }

        internal static Art Sparkles(int density = 2, int points = 20)
        {
            // Fill each star separately so the gaps between them stay transparent.
            var art = new Art(points * 4 * density, 24);
            art.Path("M 14 7 C 15 13 16 14 22 15 C 16 16 15 17 14 23 C 13 17 12 16 6 15 C 12 14 13 13 14 7 Z", 0xFFFFFFFF, 0);
            art.Path("M 7 4 C 8 7 8 7 11 8 C 8 9 8 9 7 12 C 6 9 6 9 3 8 C 6 7 6 7 7 4 Z", 0xFFFFFFFF, 0);
            art.Path("M 12 1 L 12.6 2.4 L 14 3 L 12.6 3.6 L 12 5 L 11.4 3.6 L 10 3 L 11.4 2.4 Z", 0xFFFFFFFF, 0);
            return Resolve(art, 4, 0xFFFFFFFF);
        }

        internal static Art Mask(string path, double stroke, int points, int density = 2) =>
            Resolve(Icon(path, 0xFFFFFFFF, stroke, points * 2 * density), 2, 0xFFFFFFFF);

        // Resolve coverage once at the target pixel density.
        private static Art Resolve(Art samples, int factor, uint tint)
        {
            int size = samples.Size / factor, count = factor * factor;
            var mask = new Art(size, 24);
            for (int y = 0; y < size; ++y)
            for (int x = 0; x < size; ++x)
            {
                int sum = 0;
                for (int j = 0; j < factor; ++j)
                for (int i = 0; i < factor; ++i)
                    sum += samples.Pixels[((y * factor + j) * samples.Size + x * factor + i) * 4 + 3];
                mask.Paint(x, size - 1 - y, (tint & 0xFFFFFF00) | (uint)((sum + count / 2) / count));
            }
            return mask;
        }

        internal static Art Ring(TextBalance balance, int density = 2)
        {
            int size = balance.Diameter;
            var art = new Art(size * density, size);
            double radius = size / 2d - 1;
            double turn = Math.PI * 2;
            double used = 1 - Math.Max(0, balance.Left) / (double)balance.Limit;
            double endX = radius * Math.Sin(used * turn), endY = -radius * Math.Cos(used * turn);
            uint tint = balance.Left <= 0 ? 0xDC2626FF : balance.Left <= 20 ? 0xD97706FF : Pink;
            const uint track = 0xE6E0D7FF;
            for (int y = 0; y < art.Size; y++)
            for (int x = 0; x < art.Size; x++)
            {
                double dx = (x + .5) / density - size / 2d, dy = (y + .5) / density - size / 2d;
                double edge = Math.Abs(Math.Sqrt(dx * dx + dy * dy) - radius);
                double alpha = Math.Min(1, .5 + density * (1 - edge));
                if (alpha <= 0) continue;
                double angle = Math.Atan2(dx, -dy);
                if (angle < 0) angle += turn;
                uint color = track;
                if (used > 0)
                {
                    // The two round stroke caps extend past the trim angles.
                    double a = dx * dx + (dy + radius) * (dy + radius);
                    double b = (dx - endX) * (dx - endX) + (dy - endY) * (dy - endY);
                    double cap = Math.Sqrt(Math.Min(a, b));
                    double mix = angle < used * turn ? 1 : Math.Max(0, Math.Min(1, .5 + density * (1 - cap)));
                    uint Blend(int shift) => (uint)Math.Round(((tint >> shift) & 255) * mix + ((track >> shift) & 255) * (1 - mix));
                    color = (Blend(24) << 24) | (Blend(16) << 16) | (Blend(8) << 8);
                }
                art.Paint(x, y, (color & 0xFFFFFF00) | (uint)Math.Round(alpha * 255));
            }
            return art;
        }

        // Unity textures start at the bottom left. All design coordinates start at the top left.
        private void Paint(int x, int y, uint color)
        {
            int i = ((Size - 1 - y) * Size + x) * 4;
            Pixels[i] = (byte)(color >> 24);
            Pixels[i + 1] = (byte)(color >> 16);
            Pixels[i + 2] = (byte)(color >> 8);
            Pixels[i + 3] = (byte)color;
        }

        private void Line(Point a, Point b, double radius, uint color)
        {
            double dx = b.X - a.X, dy = b.Y - a.Y, length = dx * dx + dy * dy;
            int x0 = Math.Max(0, (int)((Math.Min(a.X, b.X) - radius) * scale));
            int y0 = Math.Max(0, (int)((Math.Min(a.Y, b.Y) - radius) * scale));
            int x1 = Math.Min(Size, (int)Math.Ceiling((Math.Max(a.X, b.X) + radius) * scale));
            int y1 = Math.Min(Size, (int)Math.Ceiling((Math.Max(a.Y, b.Y) + radius) * scale));
            for (int y = y0; y < y1; y++)
            for (int x = x0; x < x1; x++)
            {
                double u = (x + .5) / scale - a.X, v = (y + .5) / scale - a.Y;
                double t = length == 0 ? 0 : Math.Max(0, Math.Min(1, (u * dx + v * dy) / length));
                u -= t * dx;
                v -= t * dy;
                if (u * u + v * v <= radius * radius) Paint(x, y, color);
            }
        }

        // The mark is convex. Fill each scanline between its left and right intersections.
        private void Fill(List<Point> edges, uint color)
        {
            for (int y = 0; y < Size; y++)
            {
                double row = (y + .5) / scale, min = Size, max = 0;
                for (int i = 1; i < edges.Count; i++)
                {
                    Point a = edges[i - 1], b = edges[i];
                    if ((a.Y > row) == (b.Y > row)) continue;
                    double x = (a.X + (row - a.Y) * (b.X - a.X) / (b.Y - a.Y)) * scale;
                    min = Math.Min(x, min);
                    max = Math.Max(x, max);
                }
                for (int x = (int)Math.Ceiling(min - .5); x + .5 < max; x++) Paint(x, y, color);
            }
        }

        private void Path(string path, uint color, double stroke, bool mirror = false)
        {
            string[] tokens = path.Split(' ');
            int index = 0;
            double Number() => double.Parse(tokens[index++], CultureInfo.InvariantCulture);
            Point Next() => new Point(mirror ? 100 - Number() : Number(), Number());
            var edges = new List<Point>();
            Point current = default, first = default;
            void To(Point p)
            {
                if (stroke > 0) Line(current, p, stroke / 2, color);
                else edges.Add(p);
                current = p;
            }
            while (index < tokens.Length)
            {
                switch (tokens[index++])
                {
                    case "M": first = current = Next(); edges.Add(first); break;
                    case "L": To(Next()); break;
                    case "Z": To(first); break;
                    case "C":
                        Point a = current, b = Next(), c = Next(), d = Next();
                        for (int i = 1; i <= 12; i++)
                        {
                            double t = i / 12d, u = 1 - t;
                            double Curve(double p, double q, double r, double s) =>
                                u * u * u * p + 3 * t * u * u * q + 3 * t * t * u * r + t * t * t * s;
                            To(new Point(Curve(a.X, b.X, c.X, d.X), Curve(a.Y, b.Y, c.Y, d.Y)));
                        }
                        break;
                    default: throw new InvalidOperationException("Unsupported Wink path.");
                }
            }
            if (stroke == 0) Fill(edges, color);
        }

        internal const string Record = "M 4 12 C 4 7.582 7.582 4 12 4 C 16.418 4 20 7.582 20 12 C 20 16.418 16.418 20 12 20 C 7.582 20 4 16.418 4 12 Z";
        internal const string Inbox = "M 4 13 L 6.5 6 L 17.5 6 L 20 13 L 20 18 C 20 18.552 19.552 19 19 19 L 5 19 C 4.448 19 4 18.552 4 18 Z M 4 13 L 8.5 13 L 9.5 15 L 14.5 15 L 15.5 13 L 20 13";
        internal const uint Muted = 0x77736EFF;
        private const string Square = "M 11 8 L 70 8 C 82 8 92 18 92 30 L 92 70 C 92 82 82 92 70 92 L 30 92 C 18 92 8 82 8 70 L 8 11 C 8 9 9 8 11 8 Z";
        private const string Cross = "M 38 38 L 64 64 M 64 38 L 38 64";
        private const string Glyph = "M 31.2 39.78 C 32.96 49.9 35.82 57.38 39.78 62.22 C 42.42 54.74 45.72 48.8 49.68 44.4 C 52.32 51.44 55.62 57.38 59.58 62.22 C 61.34 57.82 62.88 53.86 64.2 50.34";
        internal const string Capture = "M 4 8.5 C 4 7.672 4.672 7 5.5 7 L 7.5 7 L 9 5 L 15 5 L 16.5 7 L 18.5 7 C 19.328 7 20 7.672 20 8.5 L 20 17.5 C 20 18.328 19.328 19 18.5 19 L 5.5 19 C 4.672 19 4 18.328 4 17.5 Z M 8.5 13 C 8.5 11.067 10.067 9.5 12 9.5 C 13.933 9.5 15.5 11.067 15.5 13 C 15.5 14.933 13.933 16.5 12 16.5 C 10.067 16.5 8.5 14.933 8.5 13 Z";
        internal const string Draw = "M 15.5 4.5 L 19.5 8.5 L 9 19 L 5 19 L 5 15 Z M 13.5 6.5 L 17.5 10.5";
        internal const string Erase = "M 4.6 14.6 L 13.8 5.4 C 14.578 4.638 15.822 4.638 16.6 5.4 L 19.5 8.3 C 20.262 9.078 20.262 10.322 19.5 11.1 L 12 19 L 8.5 19 L 4.6 15.1 C 4.385 14.91 4.261 14.637 4.261 14.35 C 4.261 14.063 4.385 13.79 4.6 13.6 Z M 9.5 9.5 L 15 15 M 12 19 L 20 19";
        internal const string Chat = "M 4 4 L 14.5 4 C 17.538 4 20 6.462 20 9.5 L 20 14.5 C 20 17.538 17.538 20 14.5 20 L 9.5 20 C 6.462 20 4 17.538 4 14.5 Z";
        internal const string Check = "M 5 12.5 L 9.5 17 L 19 7.5";
    }
}
#endif
