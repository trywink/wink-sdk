#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;
using System.Globalization;
using System.Text;

namespace TryWink
{
    internal readonly struct TextPolicy
    {
        internal readonly int Characters, Bytes;
        private TextPolicy(int characters, int bytes) { Characters = characters; Bytes = bytes; }
        internal static bool TryParse(string value, out TextPolicy policy)
        {
            policy = default;
            string[] limits = value?.Split('/');
            if (limits == null || limits.Length != 2 ||
                !int.TryParse(limits[0], NumberStyles.None, CultureInfo.InvariantCulture, out int chars) ||
                !int.TryParse(limits[1], NumberStyles.None, CultureInfo.InvariantCulture, out int bytes) ||
                chars <= 0 || bytes <= 0) return false;
            policy = new TextPolicy(chars, bytes);
            return true;
        }
    }

    // Use bootstrap limits until the current channel supplies its policy. The draft stays editable even when it would be too large to submit.
    internal readonly struct TextBalance
    {
        internal const int Characters = 280, Bytes = 5000;
        internal readonly int CharactersLeft, BytesLeft;
        internal bool ShowBytes => CharactersLeft >= 0 && BytesLeft < CharactersLeft;
        internal int Left => ShowBytes ? BytesLeft : CharactersLeft;
        internal int Limit { get; }
        internal int Diameter => Left <= 0 ? 34 : Left <= 20 ? 28 : 22;
        internal string Number => Left <= 20 ? Left.ToString(CultureInfo.InvariantCulture) + (ShowBytes ? " B" : "") : "";
        internal bool Over => BytesLeft < 0 || CharactersLeft < 0;

        internal TextBalance(string text, TextPolicy policy = default)
        {
            int chars = policy.Characters > 0 ? policy.Characters : Characters;
            int bytes = policy.Bytes > 0 ? policy.Bytes : Bytes;
            BytesLeft = bytes - Encoding.UTF8.GetByteCount(text);
            CharactersLeft = chars - Count(text);
            Limit = CharactersLeft >= 0 && BytesLeft < CharactersLeft ? bytes : chars;
        }

        // Older Unity profiles split emoji sequences that newer StringInfo implementations keep together.
        // Merge only boundaries still present on the current runtime.
        private static readonly bool Extended = StringInfo.ParseCombiningCharacters("👩🏿‍💻🇪🇸").Length == 2;

        private static int Count(string text)
        {
            int[] starts = StringInfo.ParseCombiningCharacters(text);
            return Extended ? starts.Length : CountLegacy(text, starts);
        }

        internal static int[] Boundaries(string text)
        {
            int[] starts = StringInfo.ParseCombiningCharacters(text);
            if (Extended) return starts;
            int n = CountLegacy(text, starts, starts);
            if (n != starts.Length) Array.Resize(ref starts, n);
            return starts;
        }

        internal static int CountLegacy(string text, int[] starts, int[] merged = null)
        {
            int count = 0, regional = 0;
            Hangul previous = Hangul.Other;
            bool pictograph = false, join = false;
            for (int i = 0; i < starts.Length; i++)
            {
                int at = starts[i], end = i + 1 == starts.Length ? text.Length : starts[i + 1];
                int first = Scalar(text, at);
                bool flag = IsRegional(first);
                bool extend = IsExtension(first);
                bool merge = at > 0 && (Joins(previous, Classify(first)) || extend || first == 0x200D || (join && IsPicture(first)) ||
                    (flag && regional % 2 != 0) || (first == 10 && text[at - 1] == 13));
                if (!merge)
                {
                    if (merged != null) merged[count] = at;
                    count++;
                }
                for (int j = at; j < end;)
                {
                    int c = Scalar(text, j);
                    previous = Classify(c);
                    regional = IsRegional(c) ? regional + 1 : 0;
                    join = c == 0x200D && pictograph;
                    if (!IsExtension(c)) pictograph = IsPicture(c);
                    j += c > 0xffff ? 2 : 1;
                }
            }
            return count;
        }

        // Hangul syllable boundaries (UAX #29 GB6–GB8). Only merge adjacent scalars.
        private enum Hangul { Other, L, V, T, LV, LVT }

        private static Hangul Classify(int c)
        {
            if ((c >= 0x1100 && c <= 0x115F) || (c >= 0xA960 && c <= 0xA97C)) return Hangul.L;
            if ((c >= 0x1160 && c <= 0x11A7) || (c >= 0xD7B0 && c <= 0xD7C6)) return Hangul.V;
            if ((c >= 0x11A8 && c <= 0x11FF) || (c >= 0xD7CB && c <= 0xD7FB)) return Hangul.T;
            if (c >= 0xAC00 && c <= 0xD7A3) return (c - 0xAC00) % 28 == 0 ? Hangul.LV : Hangul.LVT;
            return Hangul.Other;
        }

        private static bool Joins(Hangul left, Hangul right)
        {
            if (left == Hangul.L)
                return right == Hangul.L || right == Hangul.V || right == Hangul.LV || right == Hangul.LVT;
            if (left == Hangul.LV || left == Hangul.V) return right == Hangul.V || right == Hangul.T;
            return (left == Hangul.LVT || left == Hangul.T) && right == Hangul.T;
        }

        private static int Scalar(string s, int i) => char.IsSurrogatePair(s, i) ? char.ConvertToUtf32(s, i) : s[i];
        private static bool IsRegional(int c) => c >= 0x1F1E6 && c <= 0x1F1FF;
        private static bool IsPicture(int c) => (c >= 0x1F000 && c <= 0x1FAFF) || (c >= 0x2600 && c <= 0x27BF);
        private static bool IsExtension(int c) => (c >= 0x1F3FB && c <= 0x1F3FF) || (c >= 0xFE00 && c <= 0xFE0F) ||
            (c >= 0xE0020 && c <= 0xE007F);
    }
}
#endif
