#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;

namespace TryWink
{
    public sealed partial class Wink
    {
        private string previewTask, previewState;
        private Texture2D viewedImage, playIcon;
        private int previewKind, requestedKind = -1;
        private static readonly float[] waveform = { .35f, .8f, .5f, 1, .65f, .3f };

        private void Waveform(Vector2 center, float scale = 1)
        {
            for (int i = 0; i < waveform.Length; i++)
            {
                float height = (6 + 16 * waveform[i]) * scale;
                Box(new Rect(center.x + (6 * i - 16.5f) * scale, center.y - height / 2, 3 * scale, height), Pink, 1.5f * scale);
            }
        }

        private void ChangeAttachment(int kind)
        {
            if (kind == previewKind || requestedKind >= 0 || previewState == "loading") return;
            if (previewKind != 0 && previewState != "failed")
            {
                // AVKit owns the previous player until its close callback arrives.
                requestedKind = kind;
                client.DismissPreview();
                return;
            }
            StartPreview(kind, null);
        }

        private void StartPreview(int kind, byte[] bytes)
        {
            requestedKind = -1;
            previewKind = kind;
            if (viewedImage) Destroy(viewedImage);
            viewedImage = null;
            previewState = client.Preview(previewTask, bytes, kind) ? "loading" : "failed";
        }

        private void OpenAttachment(string task, byte[] bytes, int kind)
        {
            if (previewTask != null || voice != VoicePhase.Idle || movie != MoviePhase.Idle) return;
            GUI.FocusControl(null);
            previewTask = task;
            StartPreview(kind, bytes);
        }

        private void CloseAttachment(bool notify = true)
        {
            if (previewTask == null) return;
            previewTask = null;
            requestedKind = -1;
            previewState = null;
            if (viewedImage) Destroy(viewedImage);
            viewedImage = null;
            if (notify) client.DismissPreview();
        }

        private void PreviewEvent(NativeClient.Item item)
        {
            if (!client.CurrentPreview(item)) return;
            if (item.state == "image")
            {
                var bytes = client.Image();
                try
                {
                    if (previewTask == null || item.id != previewTask || previewState != "loading") return;
                    previewState = "failed";
                    if (!NativeClient.ValidImageHeader(bytes)) return;
                    viewedImage = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                    if (viewedImage.LoadImage(bytes, true)) previewState = "image";
                }
                finally { if (bytes != null) System.Array.Clear(bytes, 0, bytes.Length); }
                return;
            }
            if (previewTask == null) return;
            if (item.state == "closed" && (item.id == previewTask || string.IsNullOrEmpty(item.id)))
            {
                if (requestedKind >= 0 && !inactive && !suspended) StartPreview(requestedKind, null);
                else CloseAttachment(false);
            }
            else if (item.id != previewTask) return;
            else if (item.state == "opened" || item.state == "playing") previewState = item.state;
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        [System.Runtime.InteropServices.DllImport("__Internal")]
        private static extern int wink_preview_status(out int position, out int duration, out int width, out int height);
        [System.Runtime.InteropServices.DllImport("__Internal")]
        private static extern int wink_preview_control(int action, int milliseconds);
        [System.Runtime.InteropServices.DllImport("__Internal")]
        private static extern int wink_preview_frame(int texture, int width, int height);

        private int uploadedPosition = -1;

        private static string MediaClock(int ms) => $"{ms / 60000}:{ms / 1000 % 60:00}";

        private void WebPlayback(Rect area)
        {
            int state = wink_preview_status(out int position, out int duration, out int width, out int height);
            if (state < 0 || width < 0 || height < 0 || width > 8192 || height > 8192 ||
                width * height > 16777216 || width > SystemInfo.maxTextureSize || height > SystemInfo.maxTextureSize)
            {
                wink_preview_control(0, 0);
                previewState = "failed";
                return;
            }
            var bar = new Rect(area.x + 12, area.yMax - 72, area.width - 24, 56);
            if (previewKind == 1) Waveform(area.center, 2);
            else if (width > 0 && height > 0 && Event.current.type == EventType.Repaint)
            {
                if (!viewedImage || viewedImage.width != width || viewedImage.height != height)
                {
                    if (viewedImage) Destroy(viewedImage);
                    viewedImage = new Texture2D(width, height, TextureFormat.RGBA32, false);
                    viewedImage.Apply(false, true);
                    uploadedPosition = -1;
                }
                if (position != uploadedPosition)
                {
                    int result = wink_preview_frame(viewedImage.GetNativeTexturePtr().ToInt32(), width, height);
                    if (result < 0) { wink_preview_control(0, 0); previewState = "failed"; return; }
                    if (result == 1) uploadedPosition = position;
                }
                if (uploadedPosition >= 0)
                {
                    float scale = Mathf.Min(area.width / width, Mathf.Max(1, bar.y - area.y - 68) / height);
                    Picture(new Rect(area.center.x - width * scale / 2, area.y + 62 + (bar.y - area.y - 68 - height * scale) / 2,
                        width * scale, height * scale), viewedImage);
                }
            }

            Box(bar, new Color(1, 1, 1, .12f), 28);
            var play = new Rect(bar.x + 6, bar.y + 6, 44, 44);
            Box(play, Color.white, 22);
            if (state == 0) Picture(new Rect(play.x + 9, play.y + 9, 26, 26), playIcon);
            else
            {
                Box(new Rect(play.x + 15, play.y + 13, 5, 18), Pink, 2);
                Box(new Rect(play.x + 24, play.y + 13, 5, 18), Pink, 2);
            }
            var task = previewTask;
            int kind = previewKind;
            void Toggle()
            {
                if (previewTask == task && previewKind == kind && requestedKind < 0)
                    wink_preview_control(state == 0 ? 1 : 0, 0);
            }
            Accessible("preview-play", play, state == 0 ? "Play" : "Pause", Toggle);
            var e = Event.current;
            if (GUI.Button(play, GUIContent.none, GUIStyle.none)) Toggle();
            if (e.type == EventType.KeyDown && e.keyCode == KeyCode.Space) { Toggle(); e.Use(); }
            CardLabel(new Rect(bar.xMax - 108, bar.y, 100, 56), MediaClock(position) + " / " + MediaClock(duration), tooltip);
            var track = new Rect(play.xMax + 10, play.y, Mathf.Max(1, bar.width - 170), 44);
            Box(new Rect(track.x, track.center.y - 2, track.width, 4), Color.white, 2);
            if (duration <= 0) return;
            float fraction = Mathf.Clamp01((float)position / duration);
            Box(new Rect(track.x + fraction * track.width - 6, track.center.y - 6, 12, 12), Pink, 6);
            if (GUI.Button(track, GUIContent.none, GUIStyle.none))
                wink_preview_control(2, Mathf.RoundToInt(duration * Mathf.Clamp01((e.mousePosition.x - track.x) / track.width)));
        }
#endif

        private void AttachmentPanel(Rect area, int shieldId)
        {
            Box(area, Ink, 0);
            if (previewState == "image" && viewedImage)
            {
                // Never enlarge a retained image beyond one physical pixel per source pixel.
                float density = GUI.matrix.m00;
                float scale = Mathf.Min(1 / density, Mathf.Min(area.width / viewedImage.width, area.height / viewedImage.height));
                float w = viewedImage.width * scale, h = viewedImage.height * scale;
                float x = Mathf.Floor((area.width - w) * density / 2) / density;
                float y = Mathf.Floor((area.height - h) * density / 2) / density;
                Picture(new Rect(x, y, w, h), viewedImage);
            }
#if UNITY_WEBGL && !UNITY_EDITOR
            else if (requestedKind < 0 && (previewState == "opened" || previewState == "playing")) WebPlayback(area);
#endif
            else GUI.Label(area, previewState == "failed" ? "Preview unavailable" :
                previewState == "loading" ? "Opening…" : "Media preview", tooltip);
            var row = entries.Find(item => item.type == "task" && item.id == previewTask);
            if (row != null && row.voice == "true" && (row.AttachmentKind == 0 || row.AttachmentKind == 2))
            {
                bool tabsEnabled = requestedKind < 0 && previewState != "loading";
                float width = Mathf.Min(102, (area.width - 84) / 2);
                void Tab(int index, int kind, string name)
                {
                    var r = new Rect(area.x + 16 + index * (width + 8), area.y + 12, width, 44);
                    // Preserve legibility over a bright or text-heavy screenshot.
                    Box(r, Ink, 22);
                    Box(r, new Color(1, 1, 1, previewKind == kind ? .28f : .08f), 22);
                    CardLabel(r, name, tooltip);
                    if (tabsEnabled)
                    {
                        Accessible("preview-tab-" + kind, r, name + (previewKind == kind ? ", selected" : ""), () =>
                        {
                            if (previewTask == row.id) ChangeAttachment(kind);
                        });
                        if (GUI.Button(r, GUIContent.none, GUIStyle.none)) ChangeAttachment(kind);
                    }
                }
                Tab(0, row.AttachmentKind, row.AttachmentKind == 0 ? "Capture" : "Video");
                Tab(1, 1, "Voice note");
                var key = Event.current;
                if (tabsEnabled && key.type == EventType.KeyDown && (key.keyCode == KeyCode.LeftArrow || key.keyCode == KeyCode.RightArrow))
                {
                    ChangeAttachment(key.keyCode == KeyCode.LeftArrow ? row.AttachmentKind : 1);
                    key.Use();
                }
            }
            var exit = new Rect(area.xMax - 48, area.y + 12, 36, 36);
            Box(exit, Color.white, 18);
            Picture(new Rect(exit.x + 8, exit.y + 8, 20, 20), dismiss);
            var e = Event.current;
            var close = new Rect(exit.x - 4, exit.y - 4, 44, 44);
            Accessible("dismissAttachment", close, "Close preview", () => CloseAttachment());
            if (GUI.Button(close, GUIContent.none, GUIStyle.none))
                CloseAttachment();
            else if (e.type == EventType.KeyDown && e.keyCode == KeyCode.Escape)
            {
                CloseAttachment();
                e.Use();
            }
            shield.Cover(e, shieldId, area);
        }
    }
}
#endif
