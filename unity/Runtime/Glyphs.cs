#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System.Collections.Generic;
using UnityEngine;

namespace TryWink
{
    public sealed partial class Wink
    {
        private const int GlyphPixels = 48;
        private readonly Dictionary<string, Texture2D> glyphs = new Dictionary<string, Texture2D>();

        private void ClearGlyphs()
        {
            foreach (var image in glyphs.Values) if (image) Destroy(image);
            glyphs.Clear();
        }

        private Texture2D Glyph(string cluster)
        {
            if (glyphs.TryGetValue(cluster, out var image)) return image;
            if (glyphs.Count >= 128) return null;
            byte[] data = new byte[GlyphPixels * GlyphPixels * 4];
            if (NativeClient.Glyph(cluster, GlyphPixels, data))
            {
                image = new Texture2D(GlyphPixels, GlyphPixels, TextureFormat.RGBA32, false)
                {
                    wrapMode = TextureWrapMode.Clamp,
                    filterMode = FilterMode.Bilinear
                };
                image.LoadRawTextureData(data);
                image.Apply(false, true);
            }
            glyphs[cluster] = image;
            return image;
        }

        // Only ask for emoji, not ordinary unsupported scripts. The native
        // colour renderer is not a text shaping engine for complete sentences.
        private static bool Candidate(char c) => (c >= 0xD83C && c <= 0xD83E) ||
            (c >= 0x2300 && c <= 0x27BF) || c == 0xFE0F;

        // Preserve the actual UTF-16 edit buffer, selection, caret and IME. Only
        // replace missing glyphs visually in the space allocated by IMGUI.
        private void DrawGlyphs(Rect area, string value, GUIStyle style, Color background)
        {
            if (Event.current.type != EventType.Repaint || string.IsNullOrEmpty(value) || !style.font) return;
            int i = 0;
            while (i < value.Length && !Candidate(value[i])) i++;
            if (i == value.Length) return;
            var bounds = TextBalance.Boundaries(value);
            var content = new GUIContent(value);
            // Unity 6 TextCore indexes cursor positions by scalar, while
            // StringInfo returns UTF-16 offsets into the original string.
            int cursor = 0;
            for (int j = 0; j < bounds.Length; ++j)
            {
                int start = bounds[j], end = j + 1 == bounds.Length ? value.Length : bounds[j + 1];
                int from = cursor;
                for (int k = start; k < end; k++) if (!char.IsLowSurrogate(value[k])) cursor++;
                if (end <= i || end - start > 64 || (!Candidate(value[start]) && value[end - 1] != 0xfe0f)) continue;
                if (end == start + 1 && style.font.HasCharacter(value[start])) continue;
                var first = style.GetCursorPixelPosition(area, content, from);
                var last = style.GetCursorPixelPosition(area, content, cursor);
                if (first.y != last.y || last.x <= first.x || first.x < area.x - 1 || last.x > area.xMax + 1) continue;
                var image = Glyph(value.Substring(start, end - start));
                if (!image) continue;
                // Inter reserves only 0.6 em for the missing-glyph box. Allow
                // the colour glyph to use adjacent whitespace but never cross
                // a neighbouring letter or the editor's insertion point.
                float left = first.x, right = last.x;
                bool adjacent = (start > 0 && char.IsLowSurrogate(value[start - 1])) ||
                    (end < value.Length && char.IsHighSurrogate(value[end]));
                if (!adjacent)
                {
                    if (start > 0 && value[start - 1] == ' ') left -= 2;
                    if (end < value.Length && value[end] == ' ') right += 2;
                    if (end == value.Length || value[end] == '\n')
                    {
                        string focus = GUI.GetNameOfFocusedControl() ?? "";
                        bool editing = (style == field || style == replyStyle) && GUIUtility.keyboardControl != 0 &&
                            (focus == "TryWink.Note" || focus.StartsWith("TryWink.FollowUp.", System.StringComparison.Ordinal));
                        if (!editing) right += Mathf.Min(6, Mathf.Max(0, area.xMax - right + 4));
                    }
                }
                float size = Mathf.Min(style.lineHeight, right - left + 2);
                Box(new Rect(first.x, first.y, last.x - first.x, style.lineHeight), background, 0);
                float x = Mathf.Clamp((first.x + last.x - size) / 2, left - 1, right + 1 - size);
                Picture(new Rect(Mathf.Round(x),
                    Mathf.Round(first.y + (style.lineHeight - size) / 2), size, size), image);
            }
        }
    }
}
#endif
