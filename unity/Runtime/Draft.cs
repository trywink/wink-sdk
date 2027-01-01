#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System.Collections.Generic;

namespace TryWink
{
    // One session-local draft. Keep ink in normalized frame coordinates across resizes.
    internal sealed class Draft
    {
        internal enum View { Folded, Actions, Capturing, Preview, Drawing, Writing }
        internal View Mode { get; private set; }
        internal bool HasFrame { get; private set; }
        internal string Text = "";
        internal string DrawingPath;
        internal bool HasContent => HasFrame || Media != null || Text.Length != 0;
        internal byte[] Media { get; private set; }
        internal byte[] Narration { get; private set; }
        internal int MediaKind { get; private set; }

#if UNITY_WEBGL && !UNITY_EDITOR
        private static uint Read32(byte[] data, int at) =>
            ((uint)data[at] << 24) | ((uint)data[at + 1] << 16) | ((uint)data[at + 2] << 8) | data[at + 3];

        private static bool IsMP4(byte[] data)
        {
            // Match the WebGL transport's box limit and padding rules.
            const uint ftyp = 0x66747970, free = 0x66726565, skip = 0x736b6970;
            int at = 0;
            for (int i = 0; i < 200000 && data.Length - at >= 8; i++)
            {
                uint type = Read32(data, at + 4);
                if (type == ftyp) return true;
                if (type != free && type != skip) return false;
                uint size = Read32(data, at);
                if (size == 1)
                {
                    if (data.Length - at < 16 || Read32(data, at + 8) != 0) return false;
                    size = Read32(data, at + 12);
                    if (size < 16) return false;
                }
                if (size < 8 || size > data.Length - at) return false;
                at += (int)size;
            }
            return false;
        }
#endif

        // Accept a completed recording in memory. Encoding, duration and final
        // sealed-size checks belong to the transport.
        internal bool Attach(byte[] data, int kind)
        {
            int limit = kind == 1 ? 1000000 : kind == 2 ? 8000000 : 0;
            bool narrating = kind == 1 && (HasFrame || MediaKind == 2);
            if (data == null || data.Length < 12 || data.Length > limit || Mode == View.Capturing ||
                Narration != null || (!narrating && (Media != null || HasFrame))) return false;
#if UNITY_WEBGL && !UNITY_EDITOR
            // Match the browser bridge when MediaRecorder falls back to WebM.
            bool webm = data[0] == 0x1a && data[1] == 0x45 && data[2] == 0xdf && data[3] == 0xa3;
            if (!IsMP4(data) && !webm) return false;
#else
            bool mp4 = data[4] == 'f' && data[5] == 't' && data[6] == 'y' && data[7] == 'p';
            if (!mp4) return false;
#endif
            if (narrating) Narration = (byte[])data.Clone();
            else
            {
                Media = (byte[])data.Clone();
                MediaKind = kind;
            }
            Write();
            return true;
        }

        internal void RemoveMedia()
        {
            if (Narration != null) System.Array.Clear(Narration, 0, Narration.Length);
            Narration = null;
            if (Media != null) System.Array.Clear(Media, 0, Media.Length);
            Media = null;
            MediaKind = 0;
        }
        internal readonly List<List<Sample>> Lines = new List<List<Sample>>();
        internal const int Limit = 8192;
        private int samples;
        private List<Sample> stroke;

        internal readonly struct Sample
        {
            internal readonly float X, Y;
            internal Sample(float x, float y) { X = x; Y = y; }
        }

        internal void Toggle()
        {
            if (Mode == View.Capturing) return;
            End();
            Mode = Mode == View.Folded ? View.Actions : View.Folded;
        }

        internal bool BeginCapture()
        {
            if (Mode == View.Capturing || Media != null) return false;
            End();
            if (HasFrame) { Mode = View.Preview; return false; }
            Mode = View.Capturing;
            return true;
        }

        internal void FinishCapture(bool success, bool draw)
        {
            if (Mode != View.Capturing) return;
            HasFrame = success;
            Mode = !success ? View.Actions : draw ? View.Drawing : View.Preview;
        }

        internal void Write() { End(); Mode = View.Writing; }
        internal void Back() { End(); Mode = HasFrame ? View.Preview : View.Actions; }
        internal void Draw() { End(); Mode = View.Drawing; }
        internal bool NeedsPicture => !HasFrame && Lines.Count > 0;
        internal bool Annotated { get; private set; }

        internal void Review()
        {
            Annotated = HasFrame && Lines.Count > 0;
            Write();
        }

        internal void ReturnToInk()
        {
            Text = "";
            RemoveMedia();
            HasFrame = Annotated = false;
            Draw();
        }

        internal bool Add(float x, float y, bool start)
        {
            if (Mode != View.Drawing || samples >= Limit || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return false;
            if (start) { stroke = new List<Sample>(); Lines.Add(stroke); }
            if (stroke == null) return false;
            stroke.Add(new Sample(x, y));
            samples++;
            return true;
        }

        internal void End() => stroke = null;

        private bool? portrait;

        internal void ObserveOrientation(bool? current)
        {
            if (!current.HasValue) return;
            if (portrait.HasValue && portrait != current && !Annotated && Lines.Count > 0) Erase();
            portrait = current;
        }

        internal void Erase()
        {
            End();
            Lines.Clear();
            samples = 0;
        }

        internal void Clear()
        {
            Erase();
            RemoveMedia();
            HasFrame = Annotated = false;
            Text = "";
            DrawingPath = null;
            Mode = View.Folded;
        }
    }
}
#endif
