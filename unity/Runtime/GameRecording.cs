#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;
using System.Runtime.InteropServices;
using UnityEngine;

namespace TryWink
{
    internal static class VideoEncoder
    {
#if UNITY_EDITOR_OSX || ((UNITY_STANDALONE_OSX || UNITY_WEBGL) && !UNITY_EDITOR)
#if UNITY_WEBGL && !UNITY_EDITOR
        private const string Library = "__Internal";
#else
        private const string Library = "WinkClient";
#endif
        [DllImport(Library)] private static extern int wink_video_available();
        [DllImport(Library)] private static extern int wink_video_begin(int width, int height, int fps);
        [DllImport(Library)] private static extern int wink_video_begin_with_voice(int width, int height, int fps);
        [DllImport(Library)] private static extern int wink_video_frame(byte[] rgba, int count, int elapsed);
        [DllImport(Library)] private static extern int wink_video_finish(int elapsed);
        [DllImport(Library)] private static extern int wink_video_poll([Out] byte[] bytes, int capacity);
        [DllImport(Library)] private static extern void wink_video_cancel();
        internal static bool Available()
        {
            try { return wink_video_available() == 1; }
            catch (Exception) { return false; }
        }
        internal static bool Begin(int width, int height, int fps, bool voice) => voice
            ? VoiceEncoder.Available() && wink_video_begin_with_voice(width, height, fps) == 1
            : wink_video_begin(width, height, fps) == 1;
        internal static int Frame(byte[] rgba, int elapsed) => wink_video_frame(rgba, rgba.Length, elapsed);
        internal static bool Finish(int elapsed) => wink_video_finish(elapsed) == 1;
        internal static int Poll(byte[] bytes) => wink_video_poll(bytes, bytes.Length);
        internal static void Cancel() => wink_video_cancel();
#else
        internal static bool Available() => false;
        internal static bool Begin(int width, int height, int fps, bool voice) => false;
        internal static int Frame(byte[] rgba, int elapsed) => -1;
        internal static bool Finish(int elapsed) => false;
        internal static int Poll(byte[] bytes) => -1;
        internal static void Cancel() { }
#endif
    }

    public sealed partial class Wink
    {
        private enum MoviePhase { Idle, Picking, Recording, Saving, Failed, PickingStill }
        private MoviePhase movie;
        private bool movieVoice;
        private bool? canRecord;
        private Texture2D pixels;
        private byte[] rgba, encoded;
        private double began, saving;
        private int lastFrame;
        private const int FrameRate = 12, MaxTime = 45000;
        private int Elapsed => Math.Min(MaxTime, (int)((Time.realtimeSinceStartupAsDouble - began) * 1000));

        private Rect movieViewport;
        private int gameWidth, gameHeight;
        private MovieZone? selection;
        private MovieZone.Trace zoneTrace;
        private bool tooSmall;
        private bool PickingZone => movie == MoviePhase.Picking || movie == MoviePhase.PickingStill;
        private GUIStyle clockStyle;

        private bool ViewChanged => gameWidth != UnityEngine.Screen.width || gameHeight != UnityEngine.Screen.height ||
            movieViewport != UnityEngine.Screen.safeArea;

        private void PickZone(bool capture)
        {
            if (movie != MoviePhase.Idle && movie != MoviePhase.Failed) return;
            movieVoice = false;
            gameWidth = UnityEngine.Screen.width;
            gameHeight = UnityEngine.Screen.height;
            movieViewport = UnityEngine.Screen.safeArea;
            selection = null;
            zoneTrace.Cancel();
            tooSmall = false;
            movie = capture ? MoviePhase.PickingStill : MoviePhase.Picking;
        }

        private void MovieGesture(Event e, Rect area, int id, float scale)
        {
            if (e.type == EventType.MouseDown && e.button == 0 && GUIUtility.hotControl == 0 && area.Contains(e.mousePosition))
            {
                zoneTrace.Begin(e.mousePosition.x, e.mousePosition.y);
                owned = GUIUtility.hotControl = id;
                tooSmall = false;
                e.Use();
                return;
            }
            if (owned != id || GUIUtility.hotControl != id ||
                (e.type != EventType.MouseDrag && !(e.type == EventType.MouseUp && e.button == 0))) return;
            if (e.type == EventType.MouseDrag) zoneTrace.Move(e.mousePosition.x, e.mousePosition.y);
            else
            {
                tooSmall = !zoneTrace.Finish(e.mousePosition.x, e.mousePosition.y, (int)movieViewport.x,
                    (int)movieViewport.y, (int)movieViewport.width, (int)movieViewport.height, scale,
                    movie == MoviePhase.PickingStill, out var zone);
                Release();
                if (!tooSmall) CommitZone(zone);
            }
            e.Use();
        }

        private void CommitZone(MovieZone? zone)
        {
            if (!PickingZone) return;
            if (inactive || suspended || !Application.isFocused || ViewChanged) { DismissMovie(); return; }
            if (movie == MoviePhase.PickingStill)
            {
                movie = MoviePhase.Idle;
                if (draft.BeginCapture()) StartCoroutine(TakeFrame(false, true, zone));
                else if (InReply) EndReply(true, true);
                return;
            }
            selection = zone;
            BeginMovie();
        }

        private void ZonePanel(Rect area, int shieldId)
        {
            Box(area, new Color(0, 0, 0, .35f));
            var hint = new Rect(area.center.x - 132, 12, 264, 32);
            Box(hint, Ink, 16);
            CardLabel(hint, tooSmall ? "Select a larger area" : "Drag an area or tap for everything", tooltip);
            float width = Mathf.Min(370, area.width - 24);
            var card = new Rect(area.center.x - width / 2, area.yMax - 84, width, 72);
            Panel(card, 22);
            var cancel = new Rect(card.x + 16, card.y + 18, 36, 36);
            var whole = new Rect(card.xMax - 154, card.y + 14, 138, 44);
            var phase = movie;
            void Whole()
            {
                if (movie != phase) return;
                CancelPointer();
                CommitZone(null);
            }
            Accessible("cancelZone", cancel, phase == MoviePhase.PickingStill ? "Cancel capture" : "Cancel recording",
                () => { if (movie == phase) DismissMovie(); });
            Accessible("wholeGame", whole, "Whole game view", Whole);
            if (phase == MoviePhase.Picking)
            {
                var sound = new Rect(cancel.xMax + 6, whole.y, whole.x - cancel.xMax - 12, 44);
                bool available = VoiceAvailable();
                void ToggleVoice()
                {
                    if (movie == MoviePhase.Picking && (movieVoice || VoiceAvailable())) movieVoice = !movieVoice;
                }
                bool enabled = available || movieVoice;
                Accessible(enabled ? "movieVoice" : "movieVoiceOff", sound, movieVoice ? "Microphone on" : available ? "Microphone off" : "Microphone unavailable",
                    enabled ? (Action)ToggleVoice : null);
                Box(sound, movieVoice ? Pink : Surface, 22);
                Picture(new Rect(sound.center.x - 10, sound.y + 4, 20, 20), enabled ? activeMic : mic);
                CardLabel(new Rect(sound.x, sound.y + 23, sound.width, 18), movieVoice ? "On" : "Off", label);
                if (enabled && GUI.Button(sound, GUIContent.none, GUIStyle.none)) { ToggleVoice(); return; }
            }
            if (Round(cancel, dismiss)) { DismissMovie(); return; }
            if (SheetButton(whole, "Whole game view")) { Whole(); return; }
            int id = GUIUtility.GetControlID(FocusType.Passive);
            var e = Event.current;
            if (e.type != EventType.MouseDown || !card.Contains(e.mousePosition))
                MovieGesture(e, area, id, GUI.matrix.m00);
            if (owned == id && e.type == EventType.Repaint)
            {
                var zone = Rect.MinMaxRect(Mathf.Max(0, Mathf.Min(zoneTrace.StartX, zoneTrace.X)), Mathf.Max(0, Mathf.Min(zoneTrace.StartY, zoneTrace.Y)),
                    Mathf.Min(area.width, Mathf.Max(zoneTrace.StartX, zoneTrace.X)), Mathf.Min(area.height, Mathf.Max(zoneTrace.StartY, zoneTrace.Y)));
                Box(zone, new Color(1, 1, 1, .08f));
                for (float x = zone.x; x < zone.xMax; x += 12)
                {
                    float length = Mathf.Min(7, zone.xMax - x);
                    Box(new Rect(x, zone.y, length, 2), Pink);
                    Box(new Rect(x, zone.yMax - 2, length, 2), Pink);
                }
                for (float y = zone.y; y < zone.yMax; y += 12)
                {
                    float length = Mathf.Min(7, zone.yMax - y);
                    Box(new Rect(zone.x, y, 2, length), Pink);
                    Box(new Rect(zone.xMax - 2, y, 2, length), Pink);
                }
            }
            shield.Cover(e, shieldId, area);
        }

        private void BeginMovie()
        {
            if (movie != MoviePhase.Picking || !Application.isFocused) return;
            if (ViewChanged) { DismissMovie(); return; }
            gameWidth = UnityEngine.Screen.width;
            gameHeight = UnityEngine.Screen.height;
            movieViewport = UnityEngine.Screen.safeArea;
            int width = selection?.Width ?? gameWidth, height = selection?.Height ?? gameHeight;
            try
            {
                if (!VideoEncoder.Begin(width, height, FrameRate, movieVoice)) { movie = MoviePhase.Failed; return; }
                movie = MoviePhase.Recording;
                pixels = new Texture2D(width, height, TextureFormat.RGBA32, false, true);
                rgba = new byte[width * height * 4];
                lastFrame = -1000;
                began = Time.realtimeSinceStartupAsDouble;
            }
            catch (Exception) { CancelMovie(true); }
        }

        private void FreeFrame()
        {
            if (pixels) Destroy(pixels);
            pixels = null;
            if (rgba != null) Array.Clear(rgba, 0, rgba.Length);
            rgba = null;
        }

        private void DismissMovie()
        {
            CancelMovie();
            if (InReply) EndReply(true, true);
        }

        private void CancelMovie(bool error = false)
        {
            if (movie == MoviePhase.Recording || movie == MoviePhase.Saving)
            {
                try { VideoEncoder.Cancel(); }
                catch (Exception) { error = true; }
            }
            if (PickingZone) CancelPointer();
            movieVoice = false;
            selection = null;
            FreeFrame();
            if (encoded != null) Array.Clear(encoded, 0, encoded.Length);
            encoded = null;
            movie = error ? MoviePhase.Failed : MoviePhase.Idle;
        }

        private void FinishMovie()
        {
            if (movie != MoviePhase.Recording) return;
            try
            {
                int duration = Math.Max(lastFrame + 1, Elapsed);
                if (lastFrame < 0 || !VideoEncoder.Finish(duration)) { CancelMovie(true); return; }
                FreeFrame();
                movie = MoviePhase.Saving;
                saving = Time.realtimeSinceStartupAsDouble;
                encoded = new byte[8000000];
            }
            catch (Exception) { CancelMovie(true); }
        }

        private void MovieUpdate()
        {
            if (PickingZone && ViewChanged)
            {
                DismissMovie();
                return;
            }
            if (movie == MoviePhase.Recording)
            {
                if (ViewChanged || Elapsed >= MaxTime) FinishMovie();
                return;
            }
            if (movie != MoviePhase.Saving) return;
            try
            {
                int size = VideoEncoder.Poll(encoded);
                if (size == 0 && Time.realtimeSinceStartupAsDouble - saving < 15) return;
                if (size < 1 || size > encoded.Length) { CancelMovie(true); return; }
                var bytes = new byte[size];
                Buffer.BlockCopy(encoded, 0, bytes, 0, size);
                bool attached = draft.Attach(bytes, 2);
                Array.Clear(bytes, 0, bytes.Length);
                CancelMovie(!attached);
                requestFocus = attached;
            }
            catch (Exception) { CancelMovie(true); }
        }

        private void ReadGame()
        {
            // Read only Unity's current Game View, before drawing the recording controls.
            // Never read a camera's unrelated render target or the desktop.
            if (Event.current.type != EventType.Repaint || movie != MoviePhase.Recording) return;
            int elapsed = Elapsed;
            if (elapsed - lastFrame < 1000 / FrameRate) return;
            if (elapsed >= MaxTime || ViewChanged) { FinishMovie(); return; }
            try
            {
                var target = RenderTexture.active;
                if (target && (target.width != UnityEngine.Screen.width || target.height != UnityEngine.Screen.height)) { CancelMovie(true); return; }
                pixels.ReadPixels(new Rect(selection?.X ?? 0, selection?.Y ?? 0, pixels.width, pixels.height), 0, 0, false);
                pixels.GetRawTextureData<byte>().CopyTo(rgba);
                int result = VideoEncoder.Frame(rgba, elapsed);
                if (result < 0) CancelMovie(true);
                if (result > 0) lastFrame = elapsed;
            }
            catch (Exception) { CancelMovie(true); }
        }

        private void MoviePanel(Rect area, float markY, int shieldId)
        {
            if (PickingZone) { ZonePanel(area, shieldId); return; }
            if (movie == MoviePhase.Recording)
            {
                ReadGame();
                if (movie != MoviePhase.Recording) return;
                float center = placement.X(area.width);
                var stop = RectOf(Bar.RecordingPill(center, markY, left));
                var hit = new Rect(center - 32, markY - 32, 64, 64);
                Picture(hit, left ? mirrored : mark);
                Box(stop, Pink, 8);
                Box(new Rect(stop.x + 10, stop.center.y - 3.5f, 7, 7), Ink, 3.5f);
                if (clockStyle == null)
                {
                    clockStyle = new GUIStyle(tooltip) { padding = new RectOffset(), alignment = TextAnchor.MiddleLeft };
                    clockStyle.normal.textColor = TextInk(Ink);
                }
                int seconds = Elapsed / 1000;
                CardLabel(new Rect(stop.x + 23, stop.y, 35, 30), "0:" + seconds.ToString("00"), clockStyle);
                double started = began;
                Accessible("stopMovie", stop, "Stop recording. Elapsed " + seconds + (seconds == 1 ? " second" : " seconds"),
                    () => { if (movie == MoviePhase.Recording && began == started) FinishMovie(); });
                if (PlainButton(stop, 8) || GUI.Button(hit, GUIContent.none, GUIStyle.none)) FinishMovie();
                shield.Cover(Event.current, shieldId, stop);
                shield.Cover(Event.current, shieldId, hit);
                return;
            }
            float w = Mathf.Min(370, area.width - 24);
            var card = new Rect(area.center.x - w / 2, area.center.y - 86, w, 172);
            Elevation(card, 22);
            Panel(card, 22);
            float x = card.x + 16, y = card.y + 14;
            Picture(new Rect(x, y + 6, 24, 24), movieAccent);
            title.fontSize = w < 310 ? 16 : 20;
            CardLabel(new Rect(x + 32, y, w - 112, 36), "Record game", title);
            var exit = new Rect(card.xMax - 52, y, 36, 36);
            var phase = movie;
            Accessible("cancelMovie", exit, "Cancel recording", () => { if (movie == phase) DismissMovie(); });
            if (Round(exit, dismiss)) { DismissMovie(); return; }
            string text = movie == MoviePhase.Failed ? "Couldn’t save the recording. Try again." :
                "Saving recording…";
            var status = new Rect(x, y + 40, w - 32, 52);
            CardLabel(status, text, field);
            Accessible("movieStatus", status, text, null);
            if (movie == MoviePhase.Failed)
            {
                var retry = new Rect(x, y + 98, w - 32, 44);
                void Retry() { if (movie == MoviePhase.Failed) PickZone(false); }
                Accessible("retryMovie", retry, "Try again", Retry);
                if (SheetButton(retry, "Try again")) Retry();
            }
            shield.Cover(Event.current, shieldId, card);
        }
    }
}
#endif
