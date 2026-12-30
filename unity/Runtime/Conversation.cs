#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System.Collections.Generic;
using Item = TryWink.NativeClient.Item;

namespace TryWink
{
    // Keep pointer ownership tied to a task even if the inbox reorders while pressed.
    internal sealed class RowPress
    {
        private string held;
        private double began;
        private float x, y;
        private bool consumed;
        internal string Expanded { get; private set; }

        internal void Clear() { held = Expanded = null; consumed = false; }

        internal void Begin(string id, double now, float px, float py)
        {
            held = id;
            began = now;
            x = px;
            y = py;
            consumed = false;
        }

        internal void Toggle(string id)
        {
            Expanded = Expanded == id ? null : id;
            consumed = true;
        }

        internal void Move(string id, double now, float px, float py, bool inside)
        {
            if (held != id || consumed) return;
            float dx = px - x, dy = py - y;
            if (!inside || dx * dx + dy * dy > 100) consumed = true;
            else Tick(id, now);
        }

        internal void Tick(string id, double now)
        {
            if (held == id && !consumed && now - began >= .4) Toggle(id);
        }

        internal bool End(string id)
        {
            bool open = held == id && !consumed;
            held = null;
            return open;
        }
    }

    internal sealed class Conversation
    {
        private readonly Dictionary<string, string> drafts = new Dictionary<string, string>();
        private readonly Dictionary<(string Root, string Key), byte[]> voices = new Dictionary<(string, string), byte[]>();
        private string pendingKey, pendingRoot;
        internal string Pending { get; private set; }
        internal string Selected;
        internal int Mask;
        internal string Editing;
        internal string Cancel;

        internal static void Apply(List<Item> entries, Item item)
        {
            if (item.type == "task" && item.state == "removed")
            {
                entries.RemoveAll(row => row.id == item.id || row.Root == item.id);
                return;
            }
            int index = entries.FindIndex(row => row.id == item.id && row.type == item.type);
            if (index >= 0) entries[index] = item;
            else entries.Insert(0, item);
            // Evict old children before their root. Otherwise a long history
            // can leave an active conversation without a reply target.
            if (entries.Count <= 100) return;
            int oldest = entries.Count - 1;
            while (oldest > 0 && entries[oldest].Main)
            {
                string root = entries[oldest].id;
                if (!entries.Exists(row => !row.Main && row.Root == root)) break;
                oldest--;
            }
            entries.RemoveAt(oldest);
        }

        // Replay can deliver a message before the question that it answers.
        // Keep the root first, then each question with its answer and each message with its reply.
        internal static void Lines(List<Item> entries, string thread, List<Item> result)
        {
            result.Clear();
            if (thread == null) return;
            foreach (var item in entries)
                if (Visible(entries, item, thread)) result.Add(item);
            result.Sort((a, b) => string.CompareOrdinal(a.id, b.id));
            var root = result.Find(row => row.Main);
            if (root != null) { result.Remove(root); result.Insert(0, root); }
            // The PC can address the final response to the root, not to the
            // message that answered the question. Keep each pair adjacent even
            // if the message ID sorts after that final response.
            for (int i = 0; i < result.Count; ++i)
            {
                var item = result[i];
                if (item.type != "entry" || item.state != "question") continue;
                int answer = result.FindIndex(row => row.type == "task" && row.answers == item.id);
                if (answer < 0 || answer == i + 1) continue;
                var message = result[answer];
                result.RemoveAt(answer);
                if (answer < i) --i;
                result.Insert(i + 1, message);
            }
            // An entry about a particular message must never precede it.
            for (int i = result.Count - 1; i >= 0; --i)
            {
                var item = result[i];
                if (item.type == "task") continue;
                string dependency = item.type == "reply" ? item.id : item.about;
                if (string.IsNullOrEmpty(dependency) || dependency == thread) continue;
                int parent = result.FindIndex(i + 1, row => row.id == dependency && row.type == "task");
                if (parent <= i) continue;
                result.RemoveAt(i);
                result.Insert(parent, item);
            }
        }

        internal static bool IsAnswer(Item item, string thread) =>
            !string.IsNullOrEmpty(item.text) && !string.IsNullOrEmpty(thread) &&
            (item.type == "reply" && item.state == "done" && item.id == thread ||
                item.type == "entry" && item.state == "reply" && item.Root == thread &&
                (string.IsNullOrEmpty(item.about) || item.about == thread));

        internal static bool Visible(List<Item> entries, Item item, string thread)
        {
            if (item.type == "reply")
            {
                var parent = entries.Find(row => row.type == "task" && row.id == item.id);
                return (parent?.Root ?? item.id) == thread && !entries.Exists(row => row.type == "entry" && row.thread == thread &&
                    (string.IsNullOrEmpty(row.about) ? thread : row.about) == item.id &&
                    (item.state == "done" ? row.state == "reply" : row.state == "step" || row.state == "note"));
            }
            return item.Root == thread && item.kind != "cancellation";
        }

        internal static Item LatestQuestion(List<Item> entries, string thread)
        {
            Item latest = null;
            foreach (var row in entries)
                if (row.Root == thread && Open(entries, row) &&
                    (latest == null || string.CompareOrdinal(row.id, latest.id) > 0)) latest = row;
            return latest;
        }

        internal static bool Open(List<Item> entries, Item question)
        {
            if (question.type != "entry" || question.state != "question") return false;
            var root = entries.Find(row => row.Main && row.id == question.Root);
            if (root != null && !CanResume(root)) return false;
            Item latest = null;
            foreach (var row in entries)
            {
                if (row.type != "task" || row.Main || row.kind == "cancellation" || row.Root != question.Root) continue;
                if (row.answers == question.id || (row.id != question.about && string.CompareOrdinal(row.id, question.id) > 0)) return false;
                if (latest == null || string.CompareOrdinal(row.id, latest.id) > 0) latest = row;
            }
            return root == null || root.state != "cancelled" ||
                (latest != null && (latest.state == "received" || latest.state == "working" || latest.state == "pending") &&
                (string.IsNullOrEmpty(question.about) || question.about == latest.id));
        }

        internal static bool MatchesThumbnail(Item row, string id, string thread) =>
            row.id == id && row.AttachmentKind == 0 && (thread == null ? row.Main : row.Root == thread);

        internal static bool ShowHeading(int tab, int previous, int section) =>
            previous != section && (tab == 0 || section == 0 || (section == 2 && previous == 0));

        // A queued draft stays in the inbox, but has no conversation until delivery starts.
        internal static void ThreadOrder(List<Item> ordered, Dictionary<string, int> sections, List<string> result)
        {
            result.Clear();
            foreach (var item in ordered)
                if (sections[item.id] != 1) result.Add(item.id);
        }

        internal static bool CanResume(Item root) =>
            root != null && root.Main && root.state != "failed" && root.state != "withdrawn" && root.state != "discarded";

        internal static int InboxSection(List<Item> entries, Item task)
        {
            if (task.state == "pending") return task.DeliveryText == null ? 1 : 2;

            if (task.state == "received" || task.state == "working" || entries.Exists(row => !row.Main &&
                row.type == "task" && row.kind != "cancellation" && row.Root == task.id &&
                (row.state == "pending" || row.state == "received" || row.state == "working"))) return 2;
            return 3;
        }

        // A replay can include previously unseen entries older than the last visible one.
        // Ticks compare sets of event identities, never a timestamp or a message body.
        internal static bool News(List<Item> entries, string id, HashSet<string> heard, out string latest)
        {
            heard.Clear();
            latest = "";
            bool conversation = false;
            foreach (var row in entries)
            {
                if (row.Root != id || row.kind == "cancellation") continue;
                if (row.type == "entry")
                {
                    if (row.state != "step") heard.Add("entry:" + row.id);
                    if (row.state == "note" || row.state == "question") conversation = true;
                }
                else if (row.type == "task")
                {
                    if (row.state == "done" || row.state == "failed" || row.state == "cancelled" || row.state == "discarded")
                        heard.Add("end:" + row.id);
                    if (row.Main) continue;
                    heard.Add("message:" + row.id);
                    conversation = true;
                }
                else continue;
                if (string.CompareOrdinal(row.id, latest) > 0) latest = row.id;
            }
            return conversation;
        }

        internal static string FinishedAgo(string value, System.DateTimeOffset now)
        {
            if (string.IsNullOrEmpty(value) || !System.DateTimeOffset.TryParse(value, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AdjustToUniversal, out var end)) return "";
            double mins = (now - end).TotalMinutes;
            if (mins < 1) return " · just now";
            if (mins < 60) return " · " + (int)mins + " min ago";
            if (mins < 1440) return " · " + (int)(mins / 60) + " hr ago";
            return " · " + (int)(mins / 1440) + " d ago";
        }

        internal static bool TryBadge(Item item, out int count, out bool asking)
        {
            asking = item.state == "asking";
            count = 0;
            return (asking || item.state == "count") && int.TryParse(item.text, System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out count) && (!asking || count > 0);
        }

        // Count conversations, not individual messages. A later pending message
        // puts a finished conversation back on the mark until the agent settles it.
        internal static int Waiting(List<Item> entries, out bool asking)
        {
            asking = false;
            int count = 0;
            foreach (var task in entries)
            {
                if (!task.Main) continue;
                bool pending = task.state == "pending" || task.state == "received";
                if (!pending) pending = entries.Exists(e => e.Root == task.id && e.type == "task" &&
                    !e.Main && e.kind != "cancellation" && (e.state == "pending" || e.state == "received"));
                if (!pending) continue;
                ++count;
                if (!asking && entries.Exists(e => e.Root == task.id && Open(entries, e))) asking = true;
            }
            return count;
        }

        internal void Toggle(Item question, int index)
        {
            if (question.multiple != "true" || index < 0 || index >= question.Options) return;
            if (Selected != question.id) Mask = 0;
            Selected = question.id;
            Mask ^= 1 << index;
        }

        // Slots are the options, the text field (unless choices are selected), then Send.
        internal static int Step(int from, int delta, int options, bool selected)
        {
            int last = options + 1;
            int next = from < 0 ? (delta > 0 ? 0 : last) : (from + delta + last + 1) % (last + 1);
            if (selected && next == options) next += delta;
            return next;
        }

        internal string Choices(Item question)
        {
            if (Selected != question.id) return "";
            var values = new List<string>();
            for (int i = 0; i < question.Options; ++i)
                if ((Mask & (1 << i)) != 0) values.Add(question.Option(i));
            return string.Join(", ", values);
        }

        internal string Body(string key) => drafts.TryGetValue(key, out string text) ? text : "";
        internal void BeginEdit(Item item)
        {
            Editing = item.id;
            string key = "edit-" + item.id;
            if (!drafts.ContainsKey(key)) drafts[key] = item.text;
        }

        internal void Edit(string key, string text)
        {
            if (text.Length == 0 && key != "edit-" + Editing) drafts.Remove(key);
            else drafts[key] = text;
        }

        internal byte[] Voice(string root, string key) => voices.TryGetValue((root, key), out var note) ? note : null;

        internal void KeepVoice(string root, string key, Draft source)
        {
            if (source.MediaKind != 1) return;
            if (voices.TryGetValue((root, key), out var previous)) System.Array.Clear(previous, 0, previous.Length);
            voices[(root, key)] = (byte[])source.Media.Clone();
        }

        internal void Discard(string root, string key)
        {
            drafts.Remove(key);
            if (!voices.TryGetValue((root, key), out var note)) return;
            System.Array.Clear(note, 0, note.Length);
            voices.Remove((root, key));
        }

        internal void PruneVoices(List<Item> entries)
        {
            if (voices.Count == 0) return;
            foreach (var slot in new List<(string Root, string Key)>(voices.Keys))
            {
                if (!entries.Exists(row => row.Main && row.id == slot.Root) ||
                    (slot.Key != slot.Root && !entries.Exists(row => row.Root == slot.Root && row.id == slot.Key && Open(entries, row))))
                    Discard(slot.Root, slot.Key);
            }
        }

        internal void Begin(string action, string key, string root = null)
        {
            Pending = action;
            pendingKey = key;
            pendingRoot = root;
        }

        internal bool Finish(string action, bool accepted)
        {
            if (Pending == null || Pending != action) return false;
            if (accepted)
            {
                if (pendingKey != null) Discard(pendingRoot, pendingKey);
                Selected = Editing = Cancel = null;
                Mask = 0;
            }
            pendingKey = pendingRoot = Pending = null;
            return true;
        }

        internal void ForgetDrafts()
        {
            foreach (var note in voices.Values) System.Array.Clear(note, 0, note.Length);
            voices.Clear();
            drafts.Clear();
            pendingKey = pendingRoot = Pending = Selected = Editing = Cancel = null;
            Mask = 0;
        }

        internal void Clear(List<Item> entries)
        {
            entries.Clear();
            ForgetDrafts();
        }
    }
}
#endif
