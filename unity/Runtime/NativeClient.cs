#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using UnityEngine;

namespace TryWink
{
    internal sealed class NativeClient
    {
        // Snapshot on the caller's thread. No fields are read from the scene automatically.
        internal static string Defaults = "{}", Current = "{}";
        internal static string Metadata(System.Collections.Generic.IReadOnlyDictionary<string, string> values)
        {
            if (values == null || values.Count == 0) return "{}";
            var json = new StringBuilder("{");
            bool Quote(string value)
            {
                if (value == null || value.Length > 65536) return false;
                json.Append('"');
                foreach (char c in value)
                {
                    if (c < 32) json.Append("\\u").Append(((int)c).ToString("x4"));
                    else
                    {
                        if (c == '"' || c == '\\') json.Append('\\');
                        json.Append(c);
                    }
                    if (json.Length > 65536) return false;
                }
                json.Append('"');
                return true;
            }
            foreach (var pair in values)
            {
                if (json.Length > 1) json.Append(',');
                if (!Quote(pair.Key)) return null;
                json.Append(':');
                if (!Quote(pair.Value)) return null;
            }
            string result = json.Append('}').ToString();
            try { return new UTF8Encoding(false, true).GetByteCount(result) <= 65536 ? result : null; }
            catch (EncoderFallbackException) { return null; }
        }

        internal static bool ValidImageHeader(byte[] b)
        {
            if (b == null || b.Length < 33 || b.Length > 5000000 || b[0] != 137 || b[1] != 80 ||
                b[2] != 78 || b[3] != 71 || b[4] != 13 || b[5] != 10 || b[6] != 26 || b[7] != 10 ||
                b[8] != 0 || b[9] != 0 || b[10] != 0 || b[11] != 13 ||
                b[12] != 73 || b[13] != 72 || b[14] != 68 || b[15] != 82) return false;
            int Dimension(int i) => (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
            int w = Dimension(16), h = Dimension(20);
            return w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 16777216;
        }

        [Serializable]
        internal sealed class Item
        {
            public string type = "", id = "", text = "", state = "";
            public string thread = "", kind = "", answers = "", refersTo = "", about = "", header = "", at = "";
            public string selected = "", matched = "", size = "", finishedAt = "";
            public string notice = "", cap = "", retryAt = "", offersUpgrade = "";
            public string deliveryActivity = "";
            internal string DeliveryText => state != "pending" ? null :
                deliveryActivity == "sending" ? "Sending" :
                deliveryActivity == "awaitingHost" ? "Waiting for your computer" : null;
            internal bool Upgrade => notice == "limit" && offersUpgrade == "true" &&
                (cap == "month" || cap == "recordings" || cap == "weekly_media" || cap == "weekly_text");
            internal string Delivery
            {
                get
                {
                    if (notice == "media_too_long") return "Recording too long. Send a shorter clip.";
                    if (notice == "waiting") return "On hold · goes when another one ends";
                    if (notice == "expired") return "Expired. Delivery unconfirmed.";
                    if (notice == "retrying") return "Not sent yet after several attempts · still trying";
                    if (notice != "limit") return "";
                    if (!DateTimeOffset.TryParse(retryAt, System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.AdjustToUniversal, out var end)) return "Send limit";
                    var local = end.ToLocalTime();
                    string date = local.ToString("MMM d") + " " + local.ToString("t");
                    switch (cap)
                    {
                        case "day": return "Daily send limit · retries " + date;
                        case "weekly_media": return "Weekly media limit · renews " + date;
                        case "weekly_text": return "Weekly text limit · renews " + date;
                        case "service_media": return "Wink has paused new attachments for everyone. They return on " + date + ". You can still send text.";
                        case "service_tasks": return "Wink has paused new tasks for everyone. They return on " + date + ". You can continue open ones.";
                        case "month": return "Monthly send limit · renews " + date;
                        case "recordings": return "Recording limit · renews " + date;
                        case "files": return "Daily file transfer limit · retries " + date;
                        default: return "Send limit · retries " + date;
                    }
                }
            }
            // Text matches are display hints only. Never restore an active selection from them.
            internal bool Highlight(int index)
            {
                if (index < 0 || index >= 8) return false;
                if (!string.IsNullOrEmpty(selected)) return selected == index.ToString();
                return !string.IsNullOrEmpty(matched) && ("," + matched + ",").Contains("," + index + ",");
            }
            public string media = "", voice = "", editable = "", attempted = "", cancelable = "", multiple = "", optionCount = "";
            public string option0 = "", option1 = "", option2 = "", option3 = "", option4 = "", option5 = "", option6 = "", option7 = "";
            internal string Root => string.IsNullOrEmpty(thread) ? id : thread;
            internal int AttachmentKind => media == "image" ? 0 : media == "audio" ? 1 : media == "video" ? 2 : -1;
            internal bool Main => type == "task" && Root == id && kind != "cancellation";
            internal int Options => int.TryParse(optionCount, out int n) && n > 0 && n <= 8 ? n : 0;
            internal string Option(int i)
            {
                switch (i)
                {
                    case 0: return option0;
                    case 1: return option1;
                    case 2: return option2;
                    case 3: return option3;
                    case 4: return option4;
                    case 5: return option5;
                    case 6: return option6;
                    case 7: return option7;
                    default: return "";
                }
            }
        }

        internal bool Active { get; private set; }
        internal string DrawingScope { get; private set; }
        private ulong previewSerial = 0, thumbnailSerial = 0;
        internal bool CurrentThumbnail(Item item) => !string.IsNullOrEmpty(item.text) && MatchesPreview(item.text, thumbnailSerial);

        // Versioned clients tag each accepted request, even when two drafts
        // share the empty task ID. Older local bridges do not provide a tag.
        internal static bool MatchesPreview(string serial, ulong current) =>
            string.IsNullOrEmpty(serial) || (current != 0 && serial == current.ToString(System.Globalization.CultureInfo.InvariantCulture));

        internal bool CurrentPreview(Item item) => MatchesPreview(item.text, previewSerial);

        internal static bool ValidAlias(string name)
        {
            if (name == null || name.IndexOf('\0') >= 0) return false;
            string normalized;
            try { normalized = name.Trim().Normalize(); }
            catch (ArgumentException) { return false; }
            int count = 0;
            for (int i = 0; i < normalized.Length; i++)
            {
                var category = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(normalized, i);
                if (char.IsControl(normalized[i]) || normalized[i] == '\u2028' || normalized[i] == '\u2029' ||
                    category == System.Globalization.UnicodeCategory.Format || ++count > 48) return false;
                if (char.IsSurrogatePair(normalized, i)) ++i;
                else if (char.IsSurrogate(normalized[i])) return false;
            }
            return true;
        }

#if UNITY_EDITOR_OSX || ((UNITY_STANDALONE_OSX || UNITY_WEBGL) && !UNITY_EDITOR)
#if UNITY_WEBGL && !UNITY_EDITOR
        private const string Library = "__Internal";
        [DllImport(Library)] private static extern int wink_canvas_scale();
        [DllImport(Library)] private static extern int wink_display_axis();
        internal static bool? DisplayPortrait()
        {
            int axis = wink_display_axis();
            return axis == 0 ? (bool?)null : axis == 1;
        }
        [DllImport(Library)] private static extern int wink_sync_drawings();
        internal static int SyncPictures() => wink_sync_drawings();
        private static int canvasFrame = -1, canvasScale;

        // Layout, input and repaint must use the same canvas bounds.
        internal static int CanvasScale()
        {
            if (canvasFrame != Time.frameCount)
            {
                canvasScale = wink_canvas_scale();
                canvasFrame = Time.frameCount;
            }
            return canvasScale;
        }
#else
        private const string Library = "WinkClient";
#endif
        [DllImport(Library)] private static extern int wink_client_glyph(string text, int size, [Out] byte[] rgba, int capacity);
        internal static bool Glyph(string text, int size, byte[] rgba)
        {
            try { return wink_client_glyph(text, size, rgba, rgba.Length) == 1; }
            catch (Exception) { return false; }
        }
        [DllImport(Library)] private static extern int wink_client_open(string directory, string origin);
        [DllImport(Library)] private static extern int wink_client_pair(string reference, string device);
        [DllImport(Library)] private static extern int wink_client_confirm(string attempt, int approved);
        [DllImport(Library)] private static extern int wink_client_refresh();
        [DllImport(Library)] private static extern int wink_client_echo();
        [DllImport(Library)] private static extern int wink_client_alias(string name, long revision);
        [DllImport(Library)] private static extern int wink_client_action(string action, string target, string text, string question, int option);
        [DllImport(Library)] private static extern int wink_client_reply_media(string target, string text, string question, byte[] bytes, int count, int kind);
        [DllImport(Library)] private static extern int wink_client_media(string text, byte[] data, int length, int kind);
        [DllImport(Library)] private static extern int wink_client_preview(string task, byte[] bytes, int count, int kind);
        [DllImport(Library)] private static extern int wink_client_preview_close();
        [DllImport(Library)] private static extern int wink_client_image([Out] byte[] bytes, int capacity);
        [DllImport(Library)] private static extern int wink_client_send(string text, byte[] png, int count);
        [DllImport(Library)] private static extern int wink_client_poll([Out] byte[] buffer, int capacity);
        [DllImport(Library)] private static extern void wink_client_close();
        [DllImport(Library)] private static extern int wink_client_screen(string defaults, string screen);
        [DllImport(Library)] private static extern int wink_client_capture_voice(string text, byte[] capture, int count,
            int kind, byte[] audio, int audioCount);
        [DllImport(Library)] private static extern int wink_client_reply_capture_voice(string target, string text, string question,
            byte[] capture, int count, int kind, byte[] audio, int audioCount);
        [DllImport(Library)] private static extern int wink_client_active(int active);
        internal bool SetActive(bool active)
        {
            if (!Active) return false;
            try { return wink_client_active(active ? 1 : 0) == 1; }
            catch (EntryPointNotFoundException) { return true; }
        }
        internal bool Narrate(string text, byte[] capture, int kind, byte[] audio, string target = null, string question = "")
        {
            if (!Active || capture == null || audio == null || (kind != 0 && kind != 2) || text.IndexOf('\0') >= 0) return false;
            if (target != null && (string.IsNullOrEmpty(target) || target.IndexOf('\0') >= 0 ||
                question == null || question.IndexOf('\0') >= 0)) return false;
            try
            {
                return ApplyScreen() && (target == null
                    ? wink_client_capture_voice(text, capture, capture.Length, kind, audio, audio.Length)
                    : wink_client_reply_capture_voice(target, text, question, capture, capture.Length, kind, audio, audio.Length)) == 1;
            }
            catch (EntryPointNotFoundException) { return false; }
        }
        private bool ApplyScreen()
        {
            try { return wink_client_screen(Defaults, Current) == 1; }
            catch (EntryPointNotFoundException) { return Defaults == "{}" && Current == "{}"; }
        }
        [DllImport(Library)] private static extern int wink_client_thumbnail(string id, int size);
        [DllImport(Library)] private static extern int wink_client_thumbnail_read([Out] byte[] bytes, int capacity);
        internal bool RequestThumbnail(string id, int size)
        {
            if (!Active || string.IsNullOrEmpty(id) || id.IndexOf('\0') >= 0 || size < 56 || size > 224) return false;
            try
            {
                if (wink_client_thumbnail(id, size) != 1) return false;
                ++thumbnailSerial;
                return true;
            }
            catch (EntryPointNotFoundException) { return false; }
        }
        internal byte[] ReadThumbnail(int size)
        {
            if (!Active || size < 56 || size > 224) return null;
            var bytes = new byte[4 * size * size];
            try { if (wink_client_thumbnail_read(bytes, bytes.Length) == bytes.Length) return bytes; }
            catch (EntryPointNotFoundException) { }
            Array.Clear(bytes, 0, bytes.Length);
            return null;
        }
        private byte[] buffer;

        internal bool Open(string origin, string root = null)
        {
            if (Active || string.IsNullOrEmpty(origin) || origin.IndexOf('\0') >= 0) return false;
            try
            {
#if UNITY_WEBGL && !UNITY_EDITOR
                // The browser scopes storage to the page origin. Use a stable project
                // namespace rather than the versioned URL of a downloaded data file.
                string path = root ?? Application.companyName + "\n" + Application.productName;
#else
                string key;
                using (var hash = System.Security.Cryptography.SHA256.Create())
                    key = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(Application.dataPath + "\n" + origin))).Replace("-", "");
                string path = Path.Combine(root ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Personal),
                    "Library", "Application Support", "TryWink", "Unity"), key);
                if (!Path.IsPathRooted(path)) return false;
#endif
                Active = wink_client_open(path, origin) == 1;
                if (Active)
                {
                    DrawingScope = path + "\n" + origin;
                    thumbnailSerial = previewSerial = 0;
                }
                return Active;
            }
            catch (Exception) { return false; }
        }

        internal bool Act(string action, string target, string text, string question, int option)
        {
            if (!Active || text.IndexOf('\0') >= 0) return false;
            try { return ApplyScreen() && wink_client_action(action, target, text, question, option) == 1; }
            catch (EntryPointNotFoundException) { return false; }
        }

        internal bool Pair(string value) => Active && Invoke(() => wink_client_pair(value, "Unity"));
        internal bool Confirm(string id, bool approved) => Active && Invoke(() => wink_client_confirm(id, approved ? 1 : 0));
        internal bool ReplyMedia(string target, string text, string question, byte[] data, int kind)
        {
            if (!Active || data == null || text.IndexOf('\0') >= 0 || target.IndexOf('\0') >= 0 || question.IndexOf('\0') >= 0) return false;
            try { return ApplyScreen() && wink_client_reply_media(target, text, question, data, data.Length, kind) == 1; }
            catch (EntryPointNotFoundException) { return false; }
        }
        internal bool Preview(string task, byte[] bytes, int kind)
        {
            if (!Active || task == null || task.IndexOf('\0') >= 0 || kind < 0 || kind > 2 ||
                (task.Length == 0) != (bytes != null) || (kind == 0 && bytes != null)) return false;
            try
            {
                if (wink_client_preview(task, bytes, bytes?.Length ?? 0, kind) != 1) return false;
                ++previewSerial;
                return true;
            }
            catch (EntryPointNotFoundException) { return false; }
        }

        internal void DismissPreview()
        {
            if (!Active) return;
            try { wink_client_preview_close(); }
            catch (EntryPointNotFoundException) { }
        }

        internal byte[] Image()
        {
            if (!Active) return null;
            try
            {
                int n = wink_client_image(null, 0);
                if (n >= 0 || n < -5000000) return null;
                var data = new byte[-n];
                if (wink_client_image(data, data.Length) == data.Length) return data;
                Array.Clear(data, 0, data.Length);
            }
            catch (EntryPointNotFoundException) { }
            return null;
        }

        internal bool Rename(string name, long revision)
        {
            if (!Active || revision < 0 || !ValidAlias(name)) return false;
            try { return wink_client_alias(name, revision) == 1; }
            catch (EntryPointNotFoundException) { return false; }
        }
        internal bool Echo()
        {
            if (!Active) return false;
            try { return wink_client_echo() == 1; }
            catch (EntryPointNotFoundException) { return false; }
        }
        internal bool Refresh() => Active && Invoke(wink_client_refresh);
        internal bool Media(string text, byte[] data, int kind)
        {
            if (!Active || data == null || text.IndexOf('\0') >= 0) return false;
            try { return ApplyScreen() && wink_client_media(text, data, data.Length, kind) == 1; }
            catch (EntryPointNotFoundException) { return false; }
        }

        internal bool Send(string text, byte[] png) =>
            Active && text.IndexOf('\0') < 0 && ApplyScreen() && Invoke(() => wink_client_send(text, png, png?.Length ?? 0));

        private bool Invoke(Func<int> request)
        {
            try { return request() == 1; }
            catch (Exception) { Close(); return false; }
        }

        internal Item Poll()
        {
            if (!Active) return null;
            try
            {
                if (buffer == null) buffer = new byte[4096];
                int n = wink_client_poll(buffer, buffer.Length);
                if (n < -buffer.Length && n >= -1048576)
                {
                    buffer = new byte[-n];
                    n = wink_client_poll(buffer, buffer.Length);
                }
                if (n == 0) return null;
                if (n <= 1 || n > buffer.Length || buffer[n - 1] != 0) throw new InvalidDataException();
                string json = Encoding.UTF8.GetString(buffer, 0, n - 1);
                Array.Clear(buffer, 0, n);
                return JsonUtility.FromJson<Item>(json) ?? throw new InvalidDataException();
            }
            catch (Exception) { Close(); return new Item { type = "error", state = "unavailable" }; }
        }

        internal void Close()
        {
            if (!Active) return;
            Active = false;
            buffer = null;
            try { wink_client_close(); }
            catch (Exception) { }
        }
#else
        internal static bool Glyph(string text, int size, byte[] rgba) => false;
        internal bool Open(string origin, string root = null) => false;
        internal bool SetActive(bool active) => false;
        internal bool RequestThumbnail(string id, int size) => false;
        internal byte[] ReadThumbnail(int size) => null;
        internal bool Narrate(string text, byte[] capture, int kind, byte[] audio, string target = null, string question = "") => false;
        internal bool Act(string action, string target, string text, string question, int option) => false;
        internal bool Pair(string value) => false;
        internal bool Confirm(string id, bool approved) => false;
        internal bool Echo() => false;
        internal bool Refresh() => false;
        internal bool Preview(string task, byte[] bytes, int kind) => false;
        internal void DismissPreview() { }
        internal byte[] Image() => null;
        internal bool ReplyMedia(string target, string text, string question, byte[] data, int kind) => false;
        internal bool Rename(string name, long revision) => false;
        internal bool Media(string text, byte[] data, int kind) => false;
        internal bool Send(string text, byte[] png) => false;
        internal Item Poll() => null;
        internal void Close() { }
#endif
    }
}
#endif
