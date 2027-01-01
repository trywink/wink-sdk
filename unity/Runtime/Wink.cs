#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using View = TryWink.Draft.View;

[assembly: UnityEngine.Scripting.AlwaysLinkAssembly]

namespace TryWink
{
    // One development overlay, including during scene changes. No project settings or input map changes.
    [DefaultExecutionOrder(-10000)]
    public sealed partial class Wink : MonoBehaviour
    {
        private static Wink instance;
        private readonly PointerShield shield = new PointerShield();
        private Draft draft = new Draft();
        private readonly List<Texture2D> textures = new List<Texture2D>();
        private Texture2D thumbnailTexture, mark, mirrored, close, captureIcon, pencil, erase, chat, dismiss, mic, cameraAccent, frame;
        private Texture2D voiceAccent, movieAccent, send, mutedSend;
        private Texture2D record, inbox, closeLeft, mutedErase, activePencil, chatAccent, ring;
        private TextBalance balance;
        private string counted;
        private GUIStyle replyStyle;
        private Texture2D activeRecord;
        private bool placeCaret, requestFocus, dragging, confirm, failed;
        private Bar.Placement placement;
        private bool left => placement.Left;
        private Vector2 press, position, scroll;
        private int owned;
        private GUIStyle caption, label, field, tooltip, counter, warning, title, badge;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        private static void StartOverlay()
        {
            if (Application.isBatchMode || instance != null) return;
            var overlay = new GameObject("Wink") { hideFlags = HideFlags.HideAndDontSave };
            DontDestroyOnLoad(overlay);
            instance = overlay.AddComponent<Wink>();
        }

        private Texture2D Texture(Art art)
        {
            var texture = new Texture2D(art.Size, art.Size, TextureFormat.RGBA32, true)
            {
                filterMode = FilterMode.Trilinear,
                wrapMode = TextureWrapMode.Clamp
            };
            textures.Add(texture);
            texture.SetPixelData(art.Pixels, 0);
            texture.Apply(true, true);
            return texture;
        }

        private System.Func<float> displayDpi = () => UnityEngine.Screen.dpi;
        private int artworkDensity;

        // A window resize can change its aspect ratio without rotating the display.
        private System.Func<bool?> displayPortrait = () =>
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            return NativeClient.DisplayPortrait();
#else
            switch (UnityEngine.Screen.orientation)
            {
                case ScreenOrientation.Portrait:
                case ScreenOrientation.PortraitUpsideDown: return true;
                case ScreenOrientation.LandscapeLeft:
                case ScreenOrientation.LandscapeRight: return false;
                default: return null;
            }
#endif
        };

        private Art Icon(string path, uint tint = Art.Ink, double stroke = 2, int size = 48) =>
            Art.Icon(path, tint, stroke, size * artworkDensity / 2);

        private void ReleaseArtwork()
        {
            foreach (var texture in textures) if (texture) Destroy(texture);
            textures.Clear();
            artworkDensity = 0;
        }

        private void EnsureArtwork(int density)
        {
            if (density == artworkDensity) return;
            ReleaseArtwork();
            counted = null;
            artworkDensity = density;
            mark = Texture(Art.Mark(false, false, artworkDensity));
            mirrored = Texture(Art.Mark(true, false, artworkDensity));
            playIcon = Texture(Icon("M 7 4 L 20 12 L 7 20 Z", Art.Pink));
            close = Texture(Art.Mark(false, true, artworkDensity));
            closeLeft = Texture(Art.Mark(true, true, artworkDensity));
            record = Texture(Icon(Art.Record, Art.Muted));
            activeRecord = Texture(Icon(Art.Record, Art.Ink, 2.4, 40));
            inbox = Texture(Icon(Art.Inbox));
            InboxIcons();
            tray = Texture(Icon(Art.Inbox, Art.Pink));
            tick = Texture(Icon(Art.Check, Art.Paper, 2.4, 40));
            refresh = Texture(Icon("M 20 10 C 19 6 16 4 12 4 C 7 4 4 8 4 12 C 4 17 8 20 12 20 C 16 20 19 18 20 15 M 20 4 L 20 10 L 14 10"));
            mutedErase = Texture(Icon(Art.Erase, Art.Muted));
            activePencil = Texture(Icon(Art.Draw, Art.Paper));
            chatAccent = Texture(Icon(Art.Chat, Art.Pink));
            captureIcon = Texture(Icon(Art.Capture));
            pencil = Texture(Icon(Art.Draw));
            erase = Texture(Icon(Art.Erase));
            chat = Texture(Icon(Art.Chat));
            dismiss = Texture(Art.Dismiss(artworkDensity));
            mic = Texture(Icon("M 12 3 L 12 3 C 13.657 3 15 4.343 15 6 L 15 11 C 15 12.657 13.657 14 12 14 L 12 14 C 10.343 14 9 12.657 9 11 L 9 6 C 9 4.343 10.343 3 12 3 Z M 5 11 C 5 14.866 8.134 18 12 18 C 15.866 18 19 14.866 19 11 M 12 18 L 12 21", Art.Muted, 2.4, 40));
            activeMic = Texture(Icon("M 12 3 L 12 3 C 13.657 3 15 4.343 15 6 L 15 11 C 15 12.657 13.657 14 12 14 L 12 14 C 10.343 14 9 12.657 9 11 L 9 6 C 9 4.343 10.343 3 12 3 Z M 5 11 C 5 14.866 8.134 18 12 18 C 15.866 18 19 14.866 19 11 M 12 18 L 12 21", Art.Ink, 2.4, 40));
            voiceAccent = Texture(Icon("M 12 3 L 12 3 C 13.657 3 15 4.343 15 6 L 15 11 C 15 12.657 13.657 14 12 14 L 12 14 C 10.343 14 9 12.657 9 11 L 9 6 C 9 4.343 10.343 3 12 3 Z M 5 11 C 5 14.866 8.134 18 12 18 C 15.866 18 19 14.866 19 11 M 12 18 L 12 21", Art.Pink));
            const string arrow = "M 12 19 L 12 5 M 6 11 L 12 5 L 18 11";
            send = Texture(Icon(arrow, Art.Ink, 2.2, 36));
            mutedSend = Texture(Icon(arrow, Art.Muted, 2.2, 36));
            movieAccent = Texture(Icon(Art.Record, Art.Pink));
            cameraAccent = Texture(Icon(Art.Capture, Art.Pink));
        }

        /// Replace app-wide task metadata. A null or empty dictionary clears it.
        public static bool ConfigureMetadata(System.Collections.Generic.IReadOnlyDictionary<string, string> defaults)
        {
            var next = NativeClient.Metadata(defaults);
            if (next == null) return false;
            NativeClient.Defaults = next;
            return true;
        }

        /// Replace current screen metadata. Values override app-wide keys on every new task.
        public static bool Screen(System.Collections.Generic.IReadOnlyDictionary<string, string> metadata)
        {
            var next = NativeClient.Metadata(metadata);
            if (next == null) return false;
            NativeClient.Current = next;
            return true;
        }

        public static void Capture(string screen = null)
        {
            if (instance != null && instance.isActiveAndEnabled) instance.Request(false, screen);
        }

        private void Request(bool draw, string screen = null, bool chooseArea = false)
        {
            // A public capture can arrive from Update while an inactive control still owns the press.
            // Never hide its receiver before MouseUp, and never queue a delayed screenshot.
            if (pictureSync != null || voice != VoicePhase.Idle || movie != MoviePhase.Idle || sheet != Sheet.None || submitting || owned != 0 || shield.Holding || draft.Mode == View.Capturing) return;
            if (screen != null && !draft.HasFrame && draft.Media == null &&
                !Screen(new Dictionary<string, string> { ["screen"] = screen })) return;
            confirm = false;
            if (draw && !draft.HasFrame) { draft.Draw(); return; }
            if (draft.NeedsPicture) { WriteCard(); return; }
            if (chooseArea && !draft.HasFrame)
            {
                if (draft.Mode == View.Actions && draft.Media == null) PickZone(true);
                return;
            }
            if (draft.BeginCapture())
            {
                StartCoroutine(TakeFrame(draw));
            }
            else if (draw) draft.Draw();
        }

        private int focusRevision;
        private IEnumerator TakeFrame(bool draw, bool picked = false, MovieZone? zone = null, bool review = false)
        {
            int revision = focusRevision;
            var safe = UnityEngine.Screen.safeArea;
            int width = UnityEngine.Screen.width, height = UnityEngine.Screen.height;
            // Even when invoked late in OnGUI, wait for an entire frame without Wink.
            yield return null;
            yield return new WaitForEndOfFrame();
            try
            {
                if (picked && (revision != focusRevision || inactive || suspended || !Application.isFocused || ViewChanged))
                    throw new System.InvalidOperationException();
                if (review && (revision != focusRevision || inactive || suspended || safe != UnityEngine.Screen.safeArea ||
                    width != UnityEngine.Screen.width || height != UnityEngine.Screen.height))
                    throw new System.InvalidOperationException();
                frame = ScreenCapture.CaptureScreenshotAsTexture();
                if (picked && frame && (frame.width != gameWidth || frame.height != gameHeight))
                    throw new System.InvalidOperationException();
                if (frame && zone is MovieZone crop)
                {
                    var data = crop.Extract(frame.GetPixels32(), frame.width, frame.height);
                    var copy = new Texture2D(crop.Width, crop.Height, TextureFormat.RGBA32, false, false);
                    try
                    {
                        copy.SetPixels32(data);
                        copy.Apply(false, false);
                    }
                    catch { Destroy(copy); throw; }
                    Destroy(frame);
                    frame = copy;
                }
                // Metal captures display-encoded pixels in an untagged texture. Sample them as sRGB.
                if (frame && QualitySettings.activeColorSpace == ColorSpace.Linear && !frame.isDataSRGB)
                {
                    var copy = new Texture2D(frame.width, frame.height, frame.format, false, false);
                    try
                    {
                        copy.LoadRawTextureData(frame.GetRawTextureData<byte>());
                        copy.Apply(false, false);
                    }
                    catch { Destroy(copy); throw; }
                    Destroy(frame);
                    frame = copy;
                }
            }
            catch (System.Exception) { if (frame) Destroy(frame); frame = null; }
            failed = !frame;
            draft.FinishCapture(!failed, draw);
            if (review && !failed) ReviewPicture(safe);
            if (picked && failed && InReply) EndReply(true, true);
        }

        private static readonly Color Border = new Color32(228, 223, 215, 255);
        private static readonly Color Danger = new Color32(220, 38, 38, 255);
        private static readonly Color Ink = new Color32(22, 22, 29, 255);
        private static readonly Color Surface = new Color32(244, 241, 236, 255);
        private static readonly Color Pink = new Color32(255, 61, 139, 255);

        private static Color Display(Color color) =>
            QualitySettings.activeColorSpace == ColorSpace.Linear ? color.linear : color;

        // The linear Editor Game view needs an explicit sRGB text color
        // conversion. Player GUIStyle already handles these colors.
        private static Color TextInk(Color color) => Application.isEditor ? Display(color) : color;

        private static void Picture(Rect rect, Texture2D image)
        {
            if (Event.current.type != EventType.Repaint) return;
            if (QualitySettings.activeColorSpace == ColorSpace.Linear) Graphics.DrawTexture(rect, image);
            else GUI.DrawTexture(rect, image);
        }

        // A small rounded, center-cropped preview, sampled once per captured frame.
        private Texture2D Thumbnail()
        {
            if (thumbnailTexture) return thumbnailTexture;
            const int size = 72;
            var pixels = new Color32[size * size];
            float width = Mathf.Min(1, (float)frame.height / frame.width);
            float height = Mathf.Min(1, (float)frame.width / frame.height);
            for (int j = 0; j < size; j++)
            for (int i = 0; i < size; i++)
            {
                float dx = i + .5f - size / 2, dy = j + .5f - size / 2;
                float edge = new Vector2(Mathf.Max(0, Mathf.Abs(dx) - 16), Mathf.Max(0, Mathf.Abs(dy) - 16)).magnitude;
                Color c = frame.GetPixelBilinear(.5f + dx * width / size, .5f + dy * height / size);
                c = Color.Lerp(c, Border, Mathf.Clamp01(edge - 17.5f));
                c.a = Mathf.Clamp01(20.5f - edge);
                pixels[j * size + i] = c;
            }
            thumbnailTexture = new Texture2D(size, size, TextureFormat.RGBA32, false);
            thumbnailTexture.SetPixels32(pixels);
            thumbnailTexture.Apply(false, false);
            return thumbnailTexture;
        }

        private static void Elevation(Rect r, float radius, bool dock = false)
        {
            if (Event.current.type != EventType.Repaint) return;
            for (int i = 8; i >= 1; i--)
            {
                float spread = dock ? i : i * 2f;
                Box(new Rect(r.x - spread, r.y + (dock ? 8 : 12) - spread, r.width + spread * 2, r.height + spread * 2),
                    new Color(Ink.r, Ink.g, Ink.b, dock ? .044f : .022f), radius + spread);
            }
        }

        private static void Box(Rect r, Color color, float radius = 0)
        {
            if (Event.current.type == EventType.Repaint)
                GUI.DrawTexture(r, Texture2D.whiteTexture, ScaleMode.StretchToFill, true, 0, Display(color), 0, radius);
        }

        private void OnGUI()
        {
            var safe = UnityEngine.Screen.safeArea;
            if (draft.Mode == View.Capturing || UnityEngine.Screen.width == 0 || UnityEngine.Screen.height == 0 || safe.width < 1 || safe.height < 1)
            {
                ClearAccess();
                CancelVoice();
                CancelPointer();
                return;
            }
            float minimumWidth = movie != MoviePhase.Idle || sheet != Sheet.None || draft.Mode == View.Writing || safe.height < 368 ? 280 : 196;
            int canvasScale = 0;
#if UNITY_WEBGL && !UNITY_EDITOR
            if (Mathf.Min(safe.width, safe.height) >= 960 && Mathf.Max(safe.width, safe.height) >= 1440)
                canvasScale = NativeClient.CanvasScale();
#endif
            float density = Bar.Density(safe.width, safe.height, displayDpi(), canvasScale);
            EnsureArtwork(density >= 3 ? 3 : 2);
            bool drawingBar = draft.Mode == View.Drawing && movie == MoviePhase.Idle && sheet == Sheet.None && safe.height < 368;
            float scale = drawingBar ? Mathf.Min(density, safe.width / 240, safe.height / 180)
                : Mathf.Min(density, safe.width / minimumWidth, safe.height / 196);
            var prior = GUI.matrix;
            var tint = GUI.color;
            try
            {
                BeginAccess();
                // IMGUI retains each component's depth to order later frames, including after re-enabling.
                GUI.depth = -10000;
                GUI.color = Color.white;
                float safeTop = UnityEngine.Screen.height - safe.yMax;
                GUI.matrix = Matrix4x4.TRS(new Vector3(safe.x, safeTop, 0),
                    Quaternion.identity, new Vector3(scale, scale, 1));
                var area = new Rect(0, 0, safe.width / scale, safe.height / scale);
                var e = Event.current;
                int shieldId = GUIUtility.GetControlID(FocusType.Passive);
                if (shield.Continue(e)) return;
                if (pictureSync != null)
                {
                    ClearAccess();
                    shield.Cover(e, shieldId, area);
                    GUI.Label(area, "Saving…");
                    return;
                }
                if (previewTask != null) { AttachmentPanel(area, shieldId); return; }
                if (owned != 0 && (GUIUtility.hotControl != owned || e.type == EventType.Ignore)) Release();
                if (draft.Mode != View.Folded && e.type == EventType.KeyDown && e.keyCode == KeyCode.Escape)
                {
                    if (owned != 0) Release();
                    if (voice != VoicePhase.Idle) CancelVoice();
                    else if (movie != MoviePhase.Idle) DismissMovie();
                    else if (sheet != Sheet.None) { GUI.FocusControl(null); DismissSheet(); }
                    else Fold();
                    e.Use();
                    return;
                }
                if (label == null)
                {
                    label = new GUIStyle(GUI.skin.label) { alignment = TextAnchor.MiddleCenter, fontSize = 14, richText = false };
                    label.normal.textColor = TextInk(Ink);
                    tooltip = new GUIStyle(label) { fontSize = 13 };
                    tooltip.normal.textColor = Color.white;
                    badge = new GUIStyle(tooltip) { fontSize = 11, fontStyle = FontStyle.Bold };
                    title = new GUIStyle(label) { alignment = TextAnchor.MiddleLeft, fontSize = 20, fontStyle = FontStyle.Bold };
                    warning = new GUIStyle(label);
                    warning.normal.textColor = TextInk(Danger);
                    counter = new GUIStyle(label) { padding = new RectOffset() };
                    field = new GUIStyle(label) { alignment = TextAnchor.UpperLeft, fontSize = 16, wordWrap = true };
                    field.focused.textColor = label.normal.textColor;
                    field.font = PlayerFonts.Get("Inter-Regular");
                    replyStyle = new GUIStyle(field) { wordWrap = false, padding = new RectOffset() };
                    label.font = warning.font = badge.font = counter.font = PlayerFonts.Get("Inter-SemiBold");
                    tooltip.font = PlayerFonts.Get("Inter-Medium");
                    title.font = PlayerFonts.Get("SpaceGrotesk-Bold");
                    title.fontStyle = badge.fontStyle = FontStyle.Normal;
                }
                if (caption == null)
                {
                    caption = new GUIStyle(field) { fontSize = 13, alignment = TextAnchor.MiddleLeft, wordWrap = false };
                    Color muted = new Color32(92, 90, 87, 255);
                    caption.normal.textColor = TextInk(muted);
                    field.padding = caption.padding = title.padding = new RectOffset();
                }
                float markY = placement.Y(UnityEngine.Screen.height, safeTop, scale, area.height);
                if (movie != MoviePhase.Idle) { MoviePanel(area, markY, shieldId); return; }
                if (sheet != Sheet.None) { ConnectionPanel(area, shieldId); return; }
                if (draft.Mode == View.Folded) { Dock(area, markY); return; }
                if (submitting) { Show(Sheet.Inbox); return; }
                if (draft.Mode == View.Writing) Composer(area, shieldId);
                else Controls(area, shieldId, markY);
            }
            finally
            {
                try { EndAccess(); }
                finally { GUI.matrix = prior; GUI.color = tint; }
            }
        }

        private void QueueBadge(float x, float y, string value, bool link)
        {
            float width = Mathf.Max(20, Mathf.Ceil(badge.CalcSize(new GUIContent(value)).x) + 8);
            float screen = UnityEngine.Screen.safeArea.width / GUI.matrix.m00;
            x = Mathf.Clamp(x, width / 2 + 2, screen - width / 2 - 2);
            var dot = new Rect(Mathf.Round(x - width / 2), y - 10, width, 20);
            Box(new Rect(dot.x - 2, dot.y - 2, width + 4, 24), Color.white, 12);
            Box(dot, link ? Danger : Pink, 10);
            badge.normal.textColor = TextInk(link ? Color.white : Ink);
            CardLabel(dot, value, badge);
        }

        private void Dock(Rect area, float markY)
        {
            var e = Event.current;
            int id = GUIUtility.GetControlID(FocusType.Passive);
            if (!dragging) position = new Vector2(placement.X(area.width), markY);
            float size = Bar.Mark;
            var bounds = new Rect(Mathf.Round(position.x - size / 2), Mathf.Round(position.y - size / 2), size, size);
            Elevation(new Rect(bounds.x + 6, bounds.y + 6, size - 12, size - 12), 14, true);
            Accessible("mark", bounds, "Open Wink", () => draft.Toggle());
            Picture(bounds, left ? mirrored : mark);
            float x = left ? bounds.x + 6 : bounds.xMax - 6, y = bounds.y + 6;
            if (!Paired) QueueBadge(x, y, "!", true);
            else if (asking || waiting > 0) QueueBadge(x, y, asking ? "?" : waiting.ToString(), false);
            if (e.type == EventType.MouseDown && e.button == 0 && GUIUtility.hotControl == 0 && bounds.Contains(e.mousePosition))
            {
                owned = GUIUtility.hotControl = id;
                press = e.mousePosition;
                e.Use();
            }
            else if (owned == id && GUIUtility.hotControl == id && e.type == EventType.MouseDrag)
            {
                dragging |= (e.mousePosition - press).sqrMagnitude > 36;
                if (dragging) position = new Vector2(Mathf.Clamp(e.mousePosition.x, Bar.Center, area.width - Bar.Center),
                    Mathf.Clamp(e.mousePosition.y, Bar.Center, area.height - Bar.Center));
                e.Use();
            }
            else if (owned == id && GUIUtility.hotControl == id && e.type == EventType.MouseUp)
            {
                if (dragging)
                {
                    placement = new Bar.Placement(position.x, position.y, area.width, area.height);
                }
                else if (bounds.Contains(e.mousePosition)) draft.Toggle();
                Release();
                e.Use();
            }
        }

        private void Release()
        {
            if (owned != 0 && GUIUtility.hotControl == owned) GUIUtility.hotControl = 0;
            owned = 0;
            zoneTrace.Cancel();
            dragging = false;
            draft.End();
        }

        private void CancelPointer()
        {
            shield.Release();
            Release();
        }

        private bool inactive, suspended, activityPending;
        private void SyncActivity()
        {
            activityPending = client.Active && !client.SetActive(!inactive && !suspended);
        }

        private void OnApplicationFocus(bool focused)
        {
            inactive = !focused;
            SyncActivity();
            if (!focused) LeaveGame();
        }

        private void OnApplicationPause(bool paused)
        {
            suspended = paused;
            SyncActivity();
            if (paused) LeaveGame();
        }

        private void LeaveGame()
        {
            focusRevision++;
            ForgetImages(); imageRequest = null; CloseAttachment(); ClearAccess(); code.Clear(); CancelVoice();
            if (PickingZone) DismissMovie();
            else CancelMovie();
            CancelPointer();
        }

        private void Fold()
        {
            if (!submitting && (draft.Annotated || (draft.HasFrame && draft.Mode == View.Writing)))
            {
                GUI.FocusControl(null);
                ParkPicture(() => { if (InReply) EndReply(false, true); else draft.Toggle(); });
                return;
            }
            if (InReply && !submitting && !draft.NeedsPicture) { EndReply(true, true); return; }
            GUI.FocusControl(null);
            draft.Toggle();
            confirm = false;
        }

        private static Rect RectOf(Bar.Bounds b) => new Rect(b.X, b.Y, b.Width, b.Height);

        private static void Panel(Rect r, float radius)
        {
            Box(r, Border, radius);
            Box(new Rect(r.x + 1, r.y + 1, r.width - 2, r.height - 2), Color.white, radius - 1);
        }

        private string tip;
        private Rect tipSource;

        private bool Action(Bar bar, Bar.Tool tool, Texture2D icon, string title, bool enabled = true, bool selected = false)
        {
            var r = RectOf(bar.Button(tool));
            bool hover = r.Contains(Event.current.mousePosition);
            if (hover) { tip = title; tipSource = r; }
            bool pressed = enabled && GUI.Button(r, GUIContent.none, GUIStyle.none);
            if (selected || (hover && enabled))
            {
                float side = Mathf.Min(r.width, r.height);
                Box(new Rect(r.center.x - side / 2, r.center.y - side / 2, side, side), selected ? Ink : Border, side / 2);
            }
            Picture(new Rect(r.center.x - 12, r.center.y - 12, 24, 24), icon);
            return pressed;
        }

        private void Controls(Rect area, int shieldId, float markY)
        {
            bool drawing = draft.Mode == View.Drawing;
            var bar = new Bar(area.width, area.height, left, markY, drawing);
            var bounds = new Rect(bar.X, bar.Y, bar.Width, bar.Height);
            bool preview = draft.HasFrame && (draft.Mode == View.Preview || drawing);
            if (preview)
            {
                Box(area, Ink);
                Rect available = bar.Flat
                    ? new Rect(0, bounds.center.y > area.center.y ? 0 : bounds.yMax + 8, area.width,
                        bounds.center.y > area.center.y ? bounds.yMin - 8 : area.height - bounds.yMax - 8)
                    : new Rect(left ? bounds.xMax + 8 : 0, 0, area.width - bounds.width - 20, area.height);
                float factor = Mathf.Min(available.width / frame.width, available.height / frame.height);
                float w = frame.width * factor, h = frame.height * factor;
                var image = new Rect(available.center.x - w / 2, available.center.y - h / 2, w, h);
                // IMGUI applies an extra display conversion in linear projects.
                if (QualitySettings.activeColorSpace != ColorSpace.Linear) GUI.DrawTexture(image, frame);
                else if (Event.current.type == EventType.Repaint) Graphics.DrawTexture(image, frame);
                previewScale = factor;
                if (!draft.Annotated) Annotate(image);
            }
            else if (drawing || draft.NeedsPicture)
            {
                previewScale = 1 / GUI.matrix.m00;
                Annotate(area, bounds);
            }
            Elevation(bounds, 36);
            Panel(bounds, 36);
            bool ink = draft.Lines.Count != 0 && !draft.Annotated;
            tip = null;
            var shown = draft;
            var mode = draft.Mode;
            bool Current() => draft == shown && draft.Mode == mode && sheet == Sheet.None && !submitting && previewTask == null &&
                draft.Mode != View.Capturing && draft.Mode != View.Writing && draft.Mode != View.Folded;
            void Pencil()
            {
                if (!Current()) return;
                if (drawing) draft.Back();
                else if (draft.Annotated) ParkPicture(() => Request(true));
                else Request(true);
            }
            void Erase() { if (Current() && !draft.Annotated) draft.Erase(); }
            void Write() { if (Current()) WriteCard(); }
            Box(RectOf(bar.Group(false)), Surface, 28);
            if (!drawing)
            {
                Box(RectOf(bar.Group(true)), Surface, 28);
                if (draft.Media == null)
                    Accessible("capture", RectOf(bar.Button(Bar.Tool.Capture)), draft.HasFrame ? "Preview" : "Capture", () => Request(false, chooseArea: true));
                if (Action(bar, Bar.Tool.Capture, captureIcon, draft.Media != null ? "Recording attached" : draft.HasFrame ? "Preview" : "Capture", draft.Media == null)) { Request(false, chooseArea: true); return; }
                bool video = client.Active && !draft.NeedsPicture && !draft.HasFrame && draft.Media == null && (canRecord ??= VideoEncoder.Available());
                if (video) Accessible("recordGame", RectOf(bar.Button(Bar.Tool.Record)), "Record game", () =>
                {
                    if (draft.Mode == View.Actions && client.Active && !draft.HasFrame && draft.Media == null &&
                        !submitting && sheet == Sheet.None && movie == MoviePhase.Idle) PickZone(false);
                });
                if (Action(bar, Bar.Tool.Record, video ? movieAccent : record, video ? "Record game" : "Record unavailable", video))
                {
                    PickZone(false);
                    return;
                }
            }
            if (draft.Media == null) Accessible("draw", RectOf(bar.Button(Bar.Tool.Draw)), drawing ? "Stop drawing" : "Draw", Pencil);
            if (ink) Accessible("erase", RectOf(bar.Button(Bar.Tool.Erase)), "Erase strokes", Erase);
            if (Action(bar, Bar.Tool.Draw, drawing ? activePencil : pencil, draft.Media != null ? "Recording attached" : drawing ? "Stop drawing" : "Draw", draft.Media == null, drawing))
            {
                Pencil();
                return;
            }
            if (Action(bar, Bar.Tool.Erase, ink ? erase : mutedErase, "Erase strokes", ink)) Erase();
            Accessible("chat", RectOf(bar.Button(Bar.Tool.Chat)), "Chat", Write);
            if (Action(bar, Bar.Tool.Chat, chat, "Chat")) { Write(); return; }
            if (drawing)
            {
                var expand = RectOf(bar.Button(Bar.Tool.Close));
                Picture(expand, left ? mirrored : mark);
                Accessible("mark", expand, "Open Wink", Pencil);
                if (GUI.Button(expand, GUIContent.none, GUIStyle.none)) { Pencil(); return; }
                shield.Cover(Event.current, shieldId, area);
                return;
            }
            void OpenInbox()
            {
                if (!Current()) return;
                if (draft.Annotated)
                {
                    ParkPicture(() => { if (InReply) EndReply(false, true); else Show(Sheet.Inbox); });
                    return;
                }
                if (InReply && !draft.NeedsPicture) EndReply(true, true);
                else Show(Paired ? Sheet.Inbox : Sheet.Connections);
            }
            Accessible("inbox", RectOf(bar.Button(Bar.Tool.Inbox)), Paired ? "Inbox" : "Connections", OpenInbox);
            if (Action(bar, Bar.Tool.Inbox, inbox, "Inbox")) { OpenInbox(); return; }
            if (Paired && waiting > 0)
            {
                var queue = RectOf(bar.Button(Bar.Tool.Inbox));
                QueueBadge(queue.xMax - 7, queue.y + 7, waiting.ToString(), false);
            }
            var exit = RectOf(bar.Button(Bar.Tool.Close));
            Accessible("fold", exit, "Close Wink", Fold);
            if (GUI.Button(exit, GUIContent.none, GUIStyle.none)) Fold();
            Picture(exit, left ? closeLeft : close);
            if (pendingRemovals.Count > 0) { tip = RemovalNotice; tipSource = RectOf(bar.Button(Bar.Tool.Inbox)); }
            else if (failed) { tip = "Capture unavailable"; tipSource = RectOf(bar.Button(Bar.Tool.Capture)); }
            if (tip != null)
            {
                float w = label.CalcSize(new GUIContent(tip)).x + 20;
                float x = bar.Flat ? tipSource.center.x - w / 2 : left ? bounds.xMax + 12 : bounds.x - 12 - w;
                float y = bar.Flat ? (bounds.y < 48 ? bounds.yMax + 12 : bounds.y - 42) : tipSource.center.y - 15;
                var r = new Rect(Mathf.Clamp(x, 0, area.width - w), y, w, 30);
                Box(r, Ink, 8);
                GUI.Label(r, tip, tooltip);
                shield.Cover(Event.current, shieldId, r);
            }
            // The preview paints the whole safe area, including its letterbox. Otherwise only the bar is opaque.
            shield.Cover(Event.current, shieldId, preview ? area : bounds);
        }

        private void Annotate(Rect image, Rect excluded = default)
        {
            var e = Event.current;
            int id = GUIUtility.GetControlID(FocusType.Passive);
            if (draft.Mode == View.Drawing)
            {
                bool start = e.type == EventType.MouseDown && e.button == 0 && GUIUtility.hotControl == 0 && image.Contains(e.mousePosition) && !excluded.Contains(e.mousePosition);
                if (start || (owned == id && GUIUtility.hotControl == id && e.type == EventType.MouseDrag))
                {
                    var p = e.mousePosition - image.position;
                    if (start) { owned = GUIUtility.hotControl = id; confirm = false; }
                    draft.Add(Mathf.Clamp01(p.x / image.width), Mathf.Clamp01(p.y / image.height), start);
                    e.Use();
                }
                else if (owned == id && GUIUtility.hotControl == id && e.type == EventType.MouseUp)
                {
                    Release();
                    e.Use();
                }
            }
            if (e.type != EventType.Repaint) return;
            var matrix = GUI.matrix;
            foreach (var line in draft.Lines)
            {
                Vector2 previous = default;
                for (int i = 0; i < line.Count; i++)
                {
                    var point = image.position + new Vector2(line[i].X * image.width, line[i].Y * image.height);
                    if (i == 0) previous = point;
                    var delta = point - previous;
                    GUIUtility.RotateAroundPivot(Mathf.Atan2(delta.y, delta.x) * Mathf.Rad2Deg, previous);
                    Box(new Rect(previous.x - 1.5f, previous.y - 1.5f, delta.magnitude + 3, 3), Pink, 1.5f);
                    GUI.matrix = matrix;
                    previous = point;
                }
            }
        }

        private void Counter(Rect area, string value = null)
        {
            value ??= draft.Text;
            if (counted != value)
            {
                balance = new TextBalance(value, textPolicy);
                counted = value;
                var art = Art.Ring(balance, artworkDensity);
                if (ring) Destroy(ring);
                ring = new Texture2D(art.Size, art.Size, TextureFormat.RGBA32, false);
                ring.LoadRawTextureData(art.Pixels);
                ring.Apply(false, true);
            }
            int size = balance.Diameter;
            var bounds = new Rect(area.center.x - size / 2, area.center.y - size / 2, size, size);
            Picture(bounds, ring);
            string number = balance.Number;
            if (number.Length == 0) return;
            counter.normal.textColor = TextInk(balance.Left <= 0 ? Danger : (Color)new Color32(217, 119, 6, 255));
            counter.fontSize = 11;
            while (counter.fontSize > 6 && counter.CalcSize(new GUIContent(number)).x > size - 6) counter.fontSize--;
            GUI.Label(area, number, counter);
        }

        // In a linear framebuffer, half ink coverage over white appears at
        // approximately 73% luminance in display space. A second coverage pass
        // brings it close to the sRGB reference without changing glyph advances.
        private static void InkPass(Rect rect, GUIContent text, GUIStyle style)
        {
            if (Event.current.type == EventType.Repaint && QualitySettings.activeColorSpace == ColorSpace.Linear)
                style.Draw(rect, text, false, false, false, false);
        }

        private static void CardLabel(Rect rect, string text, GUIStyle style, Color? background = null)
        {
            GUI.Label(rect, text, style);
            if (style.fontSize != 13) InkPass(rect, new GUIContent(text), style);
            else
            {
                var old = GUI.color;
                try
                {
                    GUI.color = new Color(old.r, old.g, old.b, old.a * .60f);
                    InkPass(rect, new GUIContent(text), style);
                }
                finally { GUI.color = old; }
            }
            instance?.DrawGlyphs(rect, text, style, background ?? Surface);
        }

        private bool SendButton(Rect hit, bool ready, bool clipped = false)
        {
            bool iconOnly = hit.width < 83;
            float w = iconOnly ? 36 : 83;
            float x = hit.center.x - w / 2;
            Box(new Rect(x, hit.center.y - 18, w, 36), ready ? Pink : clipped ? new Color32(237, 232, 226, 255) : Surface, 18);
            var icon = new Rect(x + (iconOnly ? 9 : 10), hit.center.y - 9, 18, 18);
            if (clipped) TranscriptIcon(icon, choiceArrow, ready ? Ink : new Color32(163, 161, 157, 255));
            else Picture(icon, ready ? send : mutedSend);
            if (!iconOnly)
            {
                var old = label.normal.textColor;
                if (clipped) label.normal.textColor = TextInk(ready ? Ink : new Color32(163, 161, 157, 255));
                else if (!ready) label.normal.textColor = TextInk(new Color32(163, 161, 157, 255));
                if (clipped || !ready) GUI.Label(new Rect(x + 32, hit.y, 39, hit.height), "Send", label);
                else CardLabel(new Rect(x + 32, hit.y, 39, hit.height), "Send", label);
                label.normal.textColor = old;
            }
            return ready && PlainButton(hit, 18);
        }

        private void Composer(Rect area, int shieldId)
        {
            // Match the iOS card. The text scrolls underneath an inset reserved
            // for the balance. Grow the card before offering any scrolling.
            bool compact = area.height < 340;
            float pad = compact ? 6 : 20, gap = compact ? 2 : 16;
            float maxWidth = Mathf.Floor(area.width - 32);
            float maxHeight = Mathf.Floor(area.height - 16);
            float w = Mathf.Min(440, maxWidth);
            float chrome = 2 * pad + 36 + 2 * gap + (compact ? 0 : 26) + 44;
            float reserve = compact ? 52 : 58;
            var text = new GUIContent(draft.Text);
            float Height(float width) => Mathf.Ceil(field.CalcHeight(text, width - 2 * pad - reserve)) + 16 + chrome;
            float required = Height(w);
            if (required > maxHeight && w < maxWidth)
            {
                float low = w;
                w = maxWidth;
                required = Height(w);
                if (required <= maxHeight)
                {
                    while (w - low > 1)
                    {
                        float mid = Mathf.Floor((low + w) / 2);
                        float measured = Height(mid);
                        if (measured <= maxHeight) { w = mid; required = measured; }
                        else low = mid;
                    }
                }
            }
            float h = Mathf.Min(maxHeight, Mathf.Max(chrome + (compact ? 40 : 113), required));
            if (voice != VoicePhase.Idle)
            {
                w = Mathf.Min(440, maxWidth);
                float meterHeight = compact || InReply ? 76 : 104;
                if (compact && maxHeight >= chrome + meterHeight + 26) meterHeight += 26;
                h = Mathf.Min(maxHeight, chrome + meterHeight);
            }
            var panel = new Rect(Mathf.Round(area.center.x - w / 2), Mathf.Round(area.center.y - h / 2), w, h);
            if (draft.HasFrame && !submitting && voice == VoicePhase.Idle && Event.current.type == EventType.MouseDown &&
                Event.current.button == 0 && GUIUtility.hotControl == 0 && !panel.Contains(Event.current.mousePosition))
            {
                shield.Cover(Event.current, shieldId, area);
                GUI.FocusControl(null);
                ParkPicture(() => { if (InReply) EndReply(false, true); });
                return;
            }
            Elevation(panel, 22);
            Panel(panel, 22);
            float x = panel.x + pad, y = panel.y + pad, right = panel.xMax - pad;
            Picture(new Rect(x, y + 6, 24, 24), draft.HasFrame ? cameraAccent :
                draft.MediaKind == 1 ? voiceAccent : draft.MediaKind == 2 ? movieAccent : chatAccent);
            var exit = new Rect(right - 36, y, 36, 36);
            float titleEnd = exit.x - 8;
            bool PlayDraft(Rect face, bool narration)
            {
                var hit = TouchArea(face);
                var source = draft;
                var bytes = narration ? source.Narration : source.Media;
                int kind = narration ? 1 : source.MediaKind;
                void Play()
                {
                    if (sheet != Sheet.None || draft != source || draft.Mode != View.Writing ||
                        bytes == null || (narration ? draft.Narration : draft.Media) != bytes) return;
                    OpenAttachment("", bytes, kind);
                }
                Accessible(narration ? "playNarration" : "playDraft", hit,
                    narration ? "Play narration" : kind == 1 ? "Play voice note" : "Play recording", Play);
                if (!GUI.Button(hit, GUIContent.none, GUIStyle.none)) return false;
                Play();
                return true;
            }
            if (draft.HasFrame && frame)
            {
                var thumbnail = new Rect(titleEnd - 36, y, 36, 36);
                if (Event.current.type == EventType.Repaint) Picture(thumbnail, Thumbnail());
                if (GUI.Button(new Rect(thumbnail.x - 4, thumbnail.y - 4, 44, 44), GUIContent.none, GUIStyle.none))
                {
                    GUI.FocusControl(null);
                    draft.Back();
                    return;
                }
                titleEnd = thumbnail.x - 8;
            }
            else if (draft.Media != null)
            {
                var play = new Rect(titleEnd - 36, y, 36, 36);
                Box(play, Surface, 18);
                Picture(new Rect(play.x + 7, y + 7, 22, 22), playIcon);
                if (PlayDraft(play, false)) return;
                titleEnd = play.x - 8;
            }
            if (draft.Narration != null)
            {
                var listen = new Rect(titleEnd - 36, y, 36, 36);
                Box(listen, Surface, 18);
                Picture(new Rect(listen.x + 8, y + 8, 20, 20), activeMic);
                if (PlayDraft(listen, true)) return;
                titleEnd = listen.x - 8;
            }
            string heading = draft.HasFrame ? "Capture ready" : draft.MediaKind == 1 ? "Voice note" :
                draft.MediaKind == 2 ? "Recording ready" : "New instruction";
            float room = titleEnd - x - 32;
            if (InReply) heading = "Reply";
            if (compact && draftError.Length > 0) heading = "Could not send";
            title.fontSize = 20;
            while (title.fontSize > 15 && title.CalcSize(new GUIContent(heading)).x > room) title.fontSize--;
            CardLabel(new Rect(x + 32, y, room, 36), heading, title);
            Box(exit, Surface, 18);
            Picture(new Rect(exit.x + 8, y + 8, 20, 20), dismiss);
            var closeDraft = new Rect(exit.x - 4, y - 4, 44, 44);
            var card = draft;
            void BackToDraft()
            {
                if (card != draft || draft.Mode != View.Writing || submitting || sheet != Sheet.None) return;
                GUI.FocusControl(null);
                confirm = false;
                // Keep the card open until the recorder attaches the note for review.
                if (voice == VoicePhase.Recording) { StopVoice(false); return; }
                if (voice == VoicePhase.Saving) return;
                CancelVoice();
                if (draft.HasFrame)
                {
                    RetirePicture();
                    bool resume = draft.Annotated;
                    if (InReply) conversation.Discard(mediaThread, mediaKey);
                    if (resume)
                    {
                        draft.ReturnToInk();
                        DropPicture();
                        draftError = "";
                    }
                    else if (InReply) EndReply(false, true);
                    else { Clear(); draft.Toggle(); }
                }
                else if (InReply) EndReply(true, true);
                else draft.Back();
            }
            Accessible("closeDraft", closeDraft, "Close", BackToDraft);
            if (GUI.Button(closeDraft, GUIContent.none, GUIStyle.none)) { BackToDraft(); return; }
            y += 36 + gap;
            if (voice != VoicePhase.Idle)
            {
                VoicePanel(panel, x, y, w - 2 * pad, panel.yMax - pad - 44, gap, shieldId);
                return;
            }
            if (!compact)
            {
                CardLabel(new Rect(x, y, w - 2 * pad, 18), draftError.Length > 0 ? draftError : InReply ? "Write a message" : "What should it do?", caption);
                y += 26;
            }
            var body = new Rect(x, y, w - 2 * pad, h - chrome);
            Box(body, GUI.GetNameOfFocusedControl() == "TryWink.Note" ? Pink : Border, 8);
            Box(new Rect(x + 1, y + 1, body.width - 2, body.height - 2), Surface, 7);
            var viewport = new Rect(x + 8, y + 8, body.width - reserve, body.height - 16);
            float contentHeight = Mathf.Max(viewport.height, required - chrome - 16);
            var content = new Rect(0, 0, viewport.width, contentHeight);
            scroll.y = Mathf.Clamp(scroll.y, 0, contentHeight - viewport.height);
            scroll = GUI.BeginScrollView(viewport, scroll, content, false, false, GUIStyle.none, GUIStyle.none);
            GUI.SetNextControlName("TryWink.Note");
            // IMGUI selects an existing value when focus changes. Restoring a draft
            // must not let the next keystroke silently replace the whole note.
            var settings = GUI.skin.settings;
            Color oldCursor = settings.cursorColor, oldSelection = settings.selectionColor;
            bool key = Event.current.type == EventType.KeyDown;
            bool following = placeCaret;
            string value;
            try
            {
                settings.cursorColor = Display(Pink);
                settings.selectionColor = Display(new Color(1, .24f, .55f, .25f));
                value = GUI.TextArea(content, draft.Text, field);
            }
            finally
            {
                settings.cursorColor = oldCursor;
                settings.selectionColor = oldSelection;
            }
            if (placeCaret && GUI.GetNameOfFocusedControl() == "TryWink.Note" && GUIUtility.keyboardControl != 0)
            {
                var editor = (TextEditor)GUIUtility.GetStateObject(typeof(TextEditor), GUIUtility.keyboardControl);
                editor.cursorIndex = editor.selectIndex = value.Length;
                placeCaret = false;
            }
            if (requestFocus && Event.current.type == EventType.Repaint)
            {
                GUI.FocusControl("TryWink.Note");
                placeCaret = true;
                requestFocus = false;
            }
            if (GUI.GetNameOfFocusedControl() == "TryWink.Note" && GUIUtility.keyboardControl != 0)
            {
                var editor = (TextEditor)GUIUtility.GetStateObject(typeof(TextEditor), GUIUtility.keyboardControl);
                if (editor.cursorIndex == editor.selectIndex)
                    InkPass(content, text, field);
                if (key || following || value != draft.Text)
                {
                    float cursor = field.GetCursorPixelPosition(content, new GUIContent(value), editor.cursorIndex).y;
                    scroll.y = Mathf.Max(0, Mathf.Clamp(scroll.y, cursor + field.lineHeight - viewport.height, cursor));
                }
            }
            else InkPass(content, text, field);
            DrawGlyphs(content, value, field, Surface);
            if (draft.Text != value) { confirm = false; draftError = ""; }
            draft.Text = value;
            Vector2 follow = scroll;
            GUI.EndScrollView();
            if (key || following) scroll = follow;
            Counter(new Rect(body.xMax - (compact ? 45 : 49), body.y + (compact ? -3 : 1), 44, 44));
            if (contentHeight > viewport.height)
            {
                float thumb = Mathf.Max(14, viewport.height * viewport.height / contentHeight);
                float offset = (viewport.height - thumb) * scroll.y / (contentHeight - viewport.height);
                Box(new Rect(body.xMax - 6, viewport.y + offset, 3, thumb), new Color(0, 0, 0, .35f), 1.5f);
            }
            float row = panel.yMax - pad - 44;
            VoiceButton(new Rect(x, row, 44, 44));
            string action = confirm ? "Discard now" : "Discard";
            float desired = Mathf.Ceil(label.CalcSize(new GUIContent(action)).x) + 28;
            float sendWidth = Paired && body.width >= desired + 64 + 83 ? 83 : 44;
            var status = new Rect(right - sendWidth, row, sendWidth, 44);
            if (Paired)
            {
                bool ready = !balance.Over && (draft.HasFrame || draft.Media != null || !string.IsNullOrWhiteSpace(draft.Text)) && !submitting;
                if (ready) AccessibleDraftAction(status, "Send", true);
                if (SendButton(status, ready))
                {
                    GUI.FocusControl(null);
                    Submit();
                    return;
                }
            }
            else
            {
                Box(new Rect(status.x + 10, row + 10, 24, 24), Danger, 12);
                Box(new Rect(status.x + 13, row + 13, 18, 18), Color.white, 9);
                Box(new Rect(status.x + 20.5f, row + 14.5f, 3, 10), Danger, 1.5f);
                Box(new Rect(status.x + 20.5f, row + 26, 3, 3), Danger, 1.5f);
                if (GUI.Button(status, GUIContent.none, GUIStyle.none))
                {
                    GUI.FocusControl(null);
                    Show(Sheet.Connections);
                    return;
                }
            }
            float width = Mathf.Min(body.width - 64 - sendWidth, desired);
            var discard = new Rect(status.x - 12 - width, row, width, 44);
            Panel(new Rect(discard.x, row + 4, width, 36), 18);
            CardLabel(discard, action, confirm ? warning : label);
            if (!submitting) AccessibleDraftAction(discard, action, false);
            if (GUI.Button(discard, GUIContent.none, GUIStyle.none))
            {
                DiscardDraft();
                return;
            }
            shield.Cover(Event.current, shieldId, panel);
        }

        private void DiscardDraft()
        {
            if (submitting) return;
            if (!confirm) { confirm = true; return; }
            GUI.FocusControl(null);
            RetirePicture();
            if (InReply) { conversation.Discard(mediaThread, mediaKey); EndReply(false, true); }
            else Clear();
        }

        private void Clear()
        {
            CloseAttachment();
            CancelVoice();
            requestFocus = placeCaret = false;
            draftError = "";
            draft.Clear();
            DropPicture();
            if (ring) Destroy(ring);
            ring = null;
            counted = null;
            scroll = default;
            confirm = failed = false;
        }

        private void OnDisable()
        {
            ClearAccess();
            StopAllCoroutines();
            CancelMovie();
            Show(Sheet.None);
            client.Close();
            UnloadPictures();
            ResetInfo();
            connection = "unavailable";
            revoked = false;
            notice = "";
            submitting = false;
            CancelPointer();
            Clear();
            ReleaseArtwork();
        }
    }
}
#endif
