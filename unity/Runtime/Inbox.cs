#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;
using System.Collections.Generic;

namespace TryWink
{
    public sealed partial class Wink
    {
        private readonly Conversation conversation = new Conversation();
        private readonly List<NativeClient.Item> lines = new List<NativeClient.Item>();
        private string shownThread;
        private int shownCount;
        private int tab;
        private string thread;
        private Texture2D tray, tick, refresh, device, cloud, desktop, agent, back, forward, offBack, offForward, copy;
        private Texture2D pathArrow, smallPathArrow, smallDevice, smallCloud, smallDesktop, smallAgent;
        private GUIStyle quotaText, queueTitle, inboxHeading;
        private Texture2D replyCamera, replyDraw, replyChat, replyRecordOff;
        private Texture2D copiedTick, identifierCopy, transcriptCamera, transcriptPlay, disclosure;

        // Graphics.DrawTexture bypasses the scroll clip. Use an alpha mask here
        // and convert the tint just once, as for the other IMGUI surfaces.
        private static void TranscriptIcon(Rect rect, Texture2D mask, Color tint)
        {
            rect.x = Mathf.Round(rect.x);
            rect.y = Mathf.Round(rect.y);
            GUI.DrawTexture(rect, mask, ScaleMode.StretchToFill, true, 0, Display(tint), 0, 0);
        }
        private string copied;
        private double copiedUntil;

        // Keep the full width for the transcript. Trackpads and mouse wheels deliver
        // ScrollWheel here. Leave touch gestures to IMGUI's scroll view.
        private void ScrollConversation(Event input, Rect viewport, float rows)
        {
            float last = Mathf.Max(0, rows - viewport.height);
            sheetScroll.y = Mathf.Clamp(sheetScroll.y, 0, last);
            if (last == 0) return;
            float delta;
            if (input.type == EventType.ScrollWheel && viewport.Contains(input.mousePosition))
                delta = input.delta.y * 20;
            else if (input.type == EventType.KeyDown && !input.alt && !input.command && !input.control &&
                (input.keyCode == KeyCode.PageDown || input.keyCode == KeyCode.PageUp))
                delta = Mathf.Max(1, viewport.height - 32) * (input.keyCode == KeyCode.PageDown ? 1 : -1);
            else return;
            sheetScroll.y = Mathf.Clamp(sheetScroll.y + delta, 0, last);
            input.Use();
        }

        private float SentBubble(NativeClient.Item item, float width, float top, bool spacious, bool draw)
        {
            var words = new GUIContent(item.text);
            float textWidth = Mathf.Min(width - 64, Mathf.Ceil(sentText.CalcSize(words).x));
            float height = Mathf.Max(20, Mathf.Ceil(sentText.CalcHeight(words, textWidth))) + (spacious ? 20 : 14);
            if (draw)
            {
                var bubble = new Rect(width - textWidth - 28, top, textWidth + 28, height);
                Box(bubble, Ink, 18);
                Box(new Rect(width - 24, bubble.yMax - 24, 24, 24), Ink, 6);
                var content = new Rect(bubble.x + 14, top, textWidth, height);
                GUI.Label(content, words, sentText);
                DrawGlyphs(content, item.text, sentText, Ink);
                if (spacious)
                {
                    string state = item.state == "done" || item.state == "received" ? "On your computer" : (item.DeliveryText ?? "Queued");
                    GUI.Label(new Rect(0, bubble.yMax + 4, width - 8, 18), state, deliveryText);
                }
            }
            return height + (spacious ? 32 : 8);
        }

        // Transcript controls use scroll-local coordinates. Only expose the
        // part of a control that is visible inside the current viewport.
        private Rect TranscriptFrame(Rect rect, Rect viewport)
        {
            rect.position += viewport.position - sheetScroll;
            rect.xMin = Mathf.Max(rect.xMin, viewport.xMin);
            rect.xMax = Mathf.Min(rect.xMax, viewport.xMax);
            rect.yMin = Mathf.Max(rect.yMin, viewport.yMin);
            rect.yMax = Mathf.Min(rect.yMax, viewport.yMax);
            return rect;
        }

        private void TranscriptAttachment(Rect hit, Rect viewport, NativeClient.Item item)
        {
            void Open()
            {
                if (sheet == Sheet.Inbox && item.Root == thread && entries.Contains(item))
                    OpenAttachment(item.id, null, item.AttachmentKind);
            }
            Accessible("line-attachment-" + item.id, TranscriptFrame(hit, viewport), "View · " + item.media, Open);
            if (GUI.Button(hit, GUIContent.none, GUIStyle.none)) Open();
        }

        private void AnswerRow(Rect row, Rect viewport, NativeClient.Item item, bool inline, bool canRespond)
        {
            float width = row.width;
            float y = row.y;
            float buttons = inline ? y : row.yMax - 38;
            var block = inline ? row : new Rect(0, y + 24, width, row.height - 68);
            Box(block, Border, 14);
            Box(new Rect(block.x + 1, block.y + 1, block.width - 2, block.height - 2), Surface, 13);
            CardLabel(new Rect(inline ? 10 : 0, inline ? y + 8 : y, 56, 18), "Answer", caption);
            if (inline) CardLabel(new Rect(68, y + 6, width - 224, row.height - 12), item.text, field);
            else CardLabel(new Rect(14, block.y + 10, width - 28, block.height - 20), item.text, messageText);
            bool copiedNow = copied == item.id && copiedUntil > Time.realtimeSinceStartupAsDouble;
            var action = new Rect(inline ? width - 150 : -2, buttons, 86, inline ? row.height : 36);
            TranscriptIcon(new Rect(action.x + 2, action.center.y - 9, 18, 18), copiedNow ? copiedTick : copy, Ink);
            var copyLabel = new Rect(action.x + 26, buttons, 60, action.height);
            var priorAlignment = label.alignment;
            label.alignment = TextAnchor.MiddleLeft;
            CardLabel(copyLabel, copiedNow ? "Copied" : "Copy", label);
            label.alignment = priorAlignment;
            void CopyAnswer()
            {
                if (sheet != Sheet.Inbox || !entries.Contains(item) || !Conversation.IsAnswer(item, thread)) return;
                GUIUtility.systemCopyBuffer = item.text;
                copied = item.id;
                copiedUntil = Time.realtimeSinceStartupAsDouble + 1.5;
            }
            var copyHit = TouchArea(action);
            Accessible("copy-" + item.id, TranscriptFrame(copyHit, viewport), copiedNow ? "Copied" : "Copy", CopyAnswer);
            if (GUI.Button(copyHit, GUIContent.none, GUIStyle.none)) CopyAnswer();
            if (!canRespond) return;
            var reply = new Rect(width - 60, buttons, 60, action.height);
            var prior = label.normal.textColor;
            label.normal.textColor = TextInk(AccentText);
            CardLabel(inline ? reply : new Rect(width - 38, buttons, 38, action.height), "Reply", label);
            label.normal.textColor = prior;
            void FocusReply()
            {
                if (sheet != Sheet.Inbox || !entries.Contains(item) || !Conversation.IsAnswer(item, thread)) return;
                disclosureFocus = null;
                focusAnswerInput = true;
            }
            var replyHit = TouchArea(reply);
            Accessible("reply-" + item.id, TranscriptFrame(replyHit, viewport), "Reply", FocusReply);
            if (PlainButton(replyHit, 14, reply)) FocusReply();
        }

        private void InboxIcons()
        {
            const string previous = "M 15 6 L 9 12 L 15 18", next = "M 9 6 L 15 12 L 9 18";
            back = Texture(Art.Chevron(previous, Art.Ink, artworkDensity));
            forward = Texture(Art.Chevron(next, Art.Ink, artworkDensity));
            offBack = Texture(Art.Chevron(previous, Art.Muted, artworkDensity));
            offForward = Texture(Art.Chevron(next, Art.Muted, artworkDensity));
            const string linkPath = "M 2 12 L 22 12 M 8 6 L 2 12 L 8 18 M 16 6 L 22 12 L 16 18";
            pathArrow = Texture(Art.Mask(linkPath, 2.2, 12, artworkDensity));
            smallPathArrow = Texture(Art.Mask(linkPath, 2.2, 10, artworkDensity));
            device = Texture(Art.DisplayMask(false, artworkDensity));
            const string cloudPath = "M 5 20 C 0 20 -1 13 4 11 C 4 3 15 2 17 9 C 25 8 26 20 18 20 Z";
            cloud = Texture(Art.Mask(cloudPath, 0, 20, artworkDensity));
            desktop = Texture(Art.DisplayMask(true, artworkDensity));
            agent = Texture(Art.Sparkles(artworkDensity));
            // Resolve the compact masks at their own size to avoid fractional mip levels.
            smallDevice = Texture(Art.DisplayMask(false, artworkDensity, 16));
            smallCloud = Texture(Art.Mask(cloudPath, 0, 16, artworkDensity));
            smallDesktop = Texture(Art.DisplayMask(true, artworkDensity, 16));
            smallAgent = Texture(Art.Sparkles(artworkDensity, 16));
            const uint mask = 0xFFFFFFFF;
            choiceArrow = Texture(Art.Mask("M 12 19 L 12 5 M 6 11 L 12 5 L 18 11", 2.2, 18, artworkDensity));
            choiceTick = Texture(Art.Mask(Art.Check, 2.5, 18, artworkDensity));
            optionTick = Texture(Art.Mask(Art.Check, 3, 12, artworkDensity));
            copiedTick = Texture(Icon(Art.Check, mask, 2.2, 36));
            transcriptCamera = Texture(Icon(Art.Capture, mask, 2.4, 40));
            transcriptPlay = Texture(Icon("M 7 4 L 20 12 L 7 20 Z", mask, 2.4, 40));
            disclosure = Texture(Icon(next, mask, 2.4, 40));
            // The bar uses 24-point icons. Keep the 20-point artwork on its own
            // exact mip levels (40 and 20 pixels) to avoid a trilinear blend.
            replyCamera = Texture(Icon(Art.Capture, Art.Ink, 2.4, 40));
            replyDraw = Texture(Icon(Art.Draw, Art.Ink, 2.4, 40));
            replyChat = Texture(Icon(Art.Chat, mask, 2.4, 40));
            replyRecordOff = Texture(Icon(Art.Record, Art.Muted, 2.4, 40));
            identifierCopy = Texture(Icon("M 7 15 L 5 15 C 4 15 3 14 3 13 L 3 5 C 3 4 4 3 5 3 L 11 3 L 15 7 L 15 8 M 10 3 L 10 7 L 14 7 M 10 9 L 17 9 L 21 13 L 21 20 C 21 21 20 22 19 22 L 10 22 C 9 22 8 21 8 20 L 8 11 C 8 10 9 9 10 9 Z M 16 9 L 16 14 L 21 14", mask, 1.6, 48));
            copy = Texture(Icon("M 9 9 L 20 9 L 20 20 L 9 20 Z M 5 15 L 4 15 L 4 4 L 15 4 L 15 5", mask, 2.2, 36));
        }

        private string Neighbor(int direction)
        {
            int index = threadOrder.IndexOf(thread);
            int next = index + direction;
            return index < 0 || next < 0 || next >= threadOrder.Count ? null : threadOrder[next];
        }

        private readonly List<string> threadOrder = new List<string>();
        private readonly List<NativeClient.Item> ordered = new List<NativeClient.Item>();
        private readonly Dictionary<string, int> stages = new Dictionary<string, int>();
        private readonly Dictionary<string, string> latest = new Dictionary<string, string>();
        private readonly HashSet<string> heard = new HashSet<string>();
        private readonly Dictionary<string, HashSet<string>> ticks = new Dictionary<string, HashSet<string>>();
        private string tickChannel, ticked;
        private double tickTime;
        private int oldTab;
        private double tabTime = -1;

        private static string TickKey(string channel, string id) =>
            "wink.resolved." + Hash128.Compute(channel + ":" + id);

        private bool FollowUpNeeded(string id)
        {
            if (!Conversation.News(entries, id, heard, out string last)) return false;
            latest[id] = last;
            if (!ticks.TryGetValue(id, out var saved))
            {
                string key = TickKey(tickChannel, id);
                string value = tickChannel.Length == 0 ? "" : PlayerPrefs.GetString(key, "");
                ticks[id] = saved = new HashSet<string>(value.Split('\n'));
            }
            return !heard.IsSubsetOf(saved);
        }

        private bool Resolvable(string id) => sections[id] == 0 && stages[id] == 3;

        private void Tick(NativeClient.Item item, bool header)
        {
            if (sheet != Sheet.Inbox || thread != (header ? item.id : null) || ticked != null ||
                !sections.ContainsKey(item.id) ||
                tickChannel != info.Channel || !entries.Contains(item) || !Resolvable(item.id) ||
                Conversation.InboxSection(entries, item) != 3 || !FollowUpNeeded(item.id)) return;
            // Snapshot now. Anything arriving during the tick animation stays unresolved.
            ticks[item.id] = new HashSet<string>(heard);
            if (tickChannel.Length > 0)
            {
                try { PlayerPrefs.SetString(TickKey(tickChannel, item.id), string.Join("\n", heard)); }
                catch (PlayerPrefsException) { } // Keep the session tick if preferences are full.
            }
            ticked = item.id;
            tickTime = Time.realtimeSinceStartupAsDouble;
        }

        private void TickButton(Rect r, NativeClient.Item item, Rect? viewport)
        {
            bool header = !viewport.HasValue;
            bool selected = ticked == item.id;
            float amount = selected ? AllowsMotion() ? Mathf.Clamp01((float)(Time.realtimeSinceStartupAsDouble - tickTime) / .15f) : 1 : 0;
            Box(r, Color.Lerp(new Color32(119, 115, 110, 255), Ink, amount), 16);
            Box(new Rect(r.x + 2, r.y + 2, 28, 28), Color.Lerp(header ? Color.white : Surface, Ink, amount), 14);
            if (selected) TranscriptIcon(new Rect(r.x + 7, r.y + 7, 18, 18), choiceTick, new Color(1, 1, 1, amount));
            if (ticked != null) return;
            var hit = TouchArea(r);
            Accessible("resolve-" + item.id, header ? hit : TranscriptFrame(hit, viewport.Value),
                "Mark as resolved" + (header ? "" : item.state == "done" ? ". Handled" : ". Could not be completed"),
                () => Tick(item, header));
            if (PlainButton(hit, 16, r)) Tick(item, header);
        }

        private bool PlainButton(Rect rect, float radius, Rect? face = null)
        {
            int before = GUIUtility.hotControl;
            bool result = GUI.Button(rect, GUIContent.none, GUIStyle.none);
            if (before == 0 && GUIUtility.hotControl != 0) plainControl = GUIUtility.hotControl;
            if (plainControl != 0 && GUIUtility.hotControl == plainControl && rect.Contains(Event.current.mousePosition))
                Box(face ?? rect, new Color(1, 1, 1, .35f), radius);
            return result;
        }
        private int plainControl;
        private readonly RowPress rowPress = new RowPress();

        private void RefreshActiveInbox()
        {
            if (CanAct && !inactive && !suspended &&
                entries.Exists(e => e.Main && Conversation.InboxSection(entries, e) == 2))
                client.Refresh();
        }

        private void ReturnToInbox()
        {
            conversation.Cancel = null;
            thread = null;
            rowPress.Clear();
            sheetScroll = default;
            RefreshActiveInbox();
        }

        private void CloseConversation(string id)
        {
            // Accessibility can deliver an action after the task has rejoined the pager.
            if (sheet != Sheet.Inbox || thread != id || id == null ||
                entries.Exists(item => item.Main && item.id == id && Conversation.InboxSection(entries, item) != 1)) return;
            if (Event.current != null) GUI.FocusControl(null);
            Show(Sheet.None);
            if (draft.Mode != Draft.View.Folded) draft.Toggle();
        }

        private bool QueueAction(float left, float top, string title, Texture2D icon)
        {
            float width = Mathf.Ceil(label.CalcSize(new GUIContent(title)).x) + 52;
            var hit = new Rect(left, top, width, 36);
            Box(hit, new Color32(230, 224, 215, 255), 18);
            TranscriptIcon(new Rect(left + 14, top + 9, 18, 18), icon, Ink);
            CardLabel(new Rect(left + 38, top, width - 52, 36), title, label);
            return CanAct && PlainButton(hit, 18);
        }

        private void QueueButton(Rect row, NativeClient.Item item, bool actionable)
        {
            var input = Event.current;
            var point = input.mousePosition;
            var kind = input.type;
            bool inside = row.Contains(point);
            double now = Time.realtimeSinceStartupAsDouble;
            if (kind == EventType.MouseDown && input.button == 0 && inside)
                rowPress.Begin(item.id, now, point.x, point.y);
            if (kind == EventType.ContextClick && inside && actionable)
            {
                rowPress.Toggle(item.id);
                input.Use();
            }
            // Repaint can carry an unrelated editor cursor position. Only pointer events move a press.
            if (actionable && (kind == EventType.MouseDrag || kind == EventType.MouseUp))
                rowPress.Move(item.id, now, point.x, point.y, inside);
            if (actionable && kind == EventType.Repaint && GUIUtility.hotControl != 0 && GUIUtility.hotControl == plainControl)
                rowPress.Tick(item.id, now);
            bool clicked = PlainButton(row, 14);
            if (clicked && (kind != EventType.MouseUp || rowPress.End(item.id)))
            {
                OpenQueueRow(item);
            }
        }

        private void OpenQueueRow(NativeClient.Item item, bool edit = false)
        {
            if (sheet != Sheet.Inbox || thread != null || !entries.Contains(item)) return;
            if (edit && item.editable != "true") return;
            rowPress.Clear();
            thread = item.id;
            sheetScroll = default;
            if (edit || (item.editable == "true" && Conversation.InboxSection(entries, item) == 1))
                conversation.BeginEdit(item);
            else conversation.Editing = null;
            if (Event.current != null) GUI.FocusControl(null);
        }

        private void SelectTab(int filter)
        {
            if (sheet != Sheet.Inbox || thread != null || tab == filter) return;
            oldTab = tab;
            tabTime = AllowsMotion() ? Time.realtimeSinceStartupAsDouble : -1;
            tab = filter;
            sheetScroll = default;
        }

        private static Rect TouchArea(Rect face)
        {
            float width = Mathf.Max(44, face.width), height = Mathf.Max(44, face.height);
            return new Rect(face.center.x - width / 2, face.center.y - height / 2, width, height);
        }

        private bool Round(Rect r, Texture2D icon, bool enabled = true, Rect? hit = null)
        {
            Box(r, enabled ? Surface : new Color32(249, 248, 246, 255), 18);
            var prior = GUI.color;
            if (!enabled) GUI.color = new Color(1, 1, 1, .5f);
            Picture(new Rect(r.x + 8, r.y + 8, 20, 20), icon);
            GUI.color = prior;
            return enabled && PlainButton(hit ?? r, 18, r);
        }

        private Rect PathIcons(Rect available)
        {
            bool low = false;
            string quota = Paired ? info.Percent(System.DateTimeOffset.UtcNow, out low) : null;
            // Four nodes, two outer links and 28 points around the grouped link.
            float quotaWidth = 0;
            float PathWidth(bool small)
            {
                float width = small ? 4 * 16 + 2 * 15 + 28 : 4 * 20 + 2 * 21 + 28;
                if (quota == null) return width;
                quotaText.fontSize = small ? 11 : 12;
                quotaWidth = Mathf.Ceil(quotaText.CalcSize(new GUIContent(quota)).x);
                return width + (small ? 11 : 15) + quotaWidth;
            }
            float path = PathWidth(false);
            bool compact = available.width < path + 24;
            if (compact) path = PathWidth(true);
            float gap = compact ? 4 : 8;
            path = Mathf.Min(path, available.width - 2 * gap);
            var r = new Rect(available.xMax - gap - path, available.center.y - 22, path, 44);
            float node = compact ? 16 : 20;
            float link = compact ? 15 : 21;
            float pair = node * 2 + 28, group = r.xMax - pair;
            float cloudX = r.x + node + link, room = group - link - cloudX;
            float mid = r.center.y;
            Color active = new Color32(22, 163, 74, 255);
            bool shown = info.ShowLight(Paired, activity);
            bool checking = Paired && !info.Outdated && !shown;
            Color idle = checking ? new Color32(92, 90, 87, 255) : new Color32(153, 44, 70, 255);
            bool relay = shown && info.Cloud, computer = shown && info.Computer;
            // IMGUI already repaints while the game runs. Never schedule an animation.
            bool pulse = info.Animate(Paired, activity) && Event.current.type == EventType.Repaint && AllowsMotion();
            float offset = pulse ? (compact ? 2 : 4) *
                (float)System.Math.Cos(Time.realtimeSinceStartupAsDouble * System.Math.PI / 1.35) : 0;
            void Node(float x, Texture2D icon, bool online) =>
                TranscriptIcon(new Rect(x, mid - node / 2, node, node), icon, online ? active : idle);
            void Link(float x, float width, bool online, bool grouped = false)
            {
                if (pulse && online && !grouped)
                {
                    Box(new Rect(x + width / 2 + offset - 2.5f, mid - 2.5f, 5, 5), active, 2.5f);
                    return;
                }
                Color tint = online ? active : checking ? idle : Danger;
                if (grouped) tint.a = .48f;
                float size = grouped || compact ? 10 : 12;
                TranscriptIcon(new Rect(x + (width - size) / 2, mid - size / 2, size, size), grouped || compact ? smallPathArrow : pathArrow, tint);
            }
            Node(r.x, compact ? smallDevice : device, relay);
            Link(r.x + node, link, relay);
            if (quota != null && room >= node + 8 + quotaWidth)
            {
                Box(new Rect(cloudX, mid - 14, room, 28), Surface, 12);
                float inset = compact ? 3 : 5;
                Node(cloudX + inset, compact ? smallCloud : cloud, relay);
                quotaText.normal.textColor = TextInk(low ? new Color32(162, 92, 12, 255) : Ink);
                float labelX = cloudX + inset + node + 3;
                CardLabel(new Rect(labelX, mid - 14, cloudX + room - labelX, 28), quota, quotaText);
            }
            else Node(cloudX + (room - node) / 2, compact ? smallCloud : cloud, relay);
            Link(group - link, link, relay && computer);
            Box(new Rect(group, mid - 14, pair, 28), Surface, 12);
            Node(group + 5, compact ? smallDesktop : desktop, computer);
            Link(group + node + 5, 18, shown && info.Agent, true);
            Node(r.xMax - node - 5, compact ? smallAgent : agent, shown && info.Agent);
            return r;
        }

        private GUIStyle itemTitle, smallTab, selectedTab, inactiveTab, messageText, sentText, deliveryText, positionText, replyPrompt;

        private readonly Dictionary<string, (string status, bool view, float words, float subtitle, float height)> rowLayouts =
            new Dictionary<string, (string, bool, float, float, float)>();
        private readonly List<NativeClient.Item> queueItems = new List<NativeClient.Item>();
        private readonly Dictionary<string, int> sections = new Dictionary<string, int>();
        private GUIStyle overline, questionMark, viewReply, statusText;
        private static readonly string[] sectionNames = { "FOLLOW-UPS", "TO SEND", "IN PROGRESS", "DONE" };

        private bool Includes(NativeClient.Item item, int filter) =>
            item.Main && (filter == 0 || (filter == 1 ? sections[item.id] == 1 : stages[item.id] == 2));

        private bool Asking(NativeClient.Item item) =>
            stages[item.id] == 2 && Conversation.LatestQuestion(entries, item.id) != null;

        private bool RowThumbnail(NativeClient.Item item) =>
            !Resolvable(item.id) && !Asking(item) && (item.AttachmentKind >= 0 || stages[item.id] != 3);

        private void RowIcon(Rect r, NativeClient.Item item, Rect viewport)
        {
            bool question = Asking(item);
            bool failed = item.state == "failed" || item.state == "cancelled" || item.state == "discarded";
            if (Resolvable(item.id))
            {
                TickButton(r, item, viewport);
                Outcome(r, failed, 5);
                return;
            }
            if (!RowThumbnail(item))
            {
                Box(r, question ? Pink : failed ? new Color32(255, 224, 236, 255) : Ink, 16);
                if (question || failed) CardLabel(r, question ? "?" : "!", questionMark);
                else TranscriptIcon(new Rect(r.x + 7, r.y + 7, 18, 18), choiceTick, new Color32(255, 246, 239, 255));
                return;
            }
            Box(r, Border, 10);
            if (item.AttachmentKind == 1) Waveform(r.center);
            else if (item.AttachmentKind == 2) TranscriptIcon(new Rect(r.x + 19, r.y + 19, 18, 18), transcriptPlay, Ink);
            else if (item.AttachmentKind < 0 || !PaintCapture(r, item, r.y, viewport))
            {
                var tint = new Color32(217, 211, 202, 255);
                Box(new Rect(r.x + 8, r.y + 13, 40, 6), tint, 3);
                Box(new Rect(r.x + 8, r.y + 25, 28, 6), tint, 3);
                if (item.AttachmentKind < 0) Box(new Rect(r.x + 8, r.y + 37, 34, 6), tint, 3);
            }
            if (item.AttachmentKind >= 0 && stages[item.id] == 3) Outcome(r, failed, 4);
            if (item.AttachmentKind >= 0 && GUI.Button(r, GUIContent.none, GUIStyle.none)) OpenAttachment(item.id, null, item.AttachmentKind);
        }

        private void Outcome(Rect r, bool failed, float offset)
        {
            float x = r.xMax + offset - 16, y = r.yMax + offset - 16;
            Box(new Rect(x - 2, y - 2, 20, 20), Surface, 10);
            var outcome = new Rect(x, y, 16, 16);
            Box(outcome, failed ? Pink : new Color32(22, 163, 74, 255), 8);
            if (failed) CardLabel(outcome, "!", smallTab);
            else TranscriptIcon(new Rect(x + 3, y + 3, 10, 10), choiceTick, Color.white);
        }

        private void InboxPanel(Rect area, int shieldId)
        {
            if (itemTitle == null)
            {
                itemTitle = new GUIStyle(label) { alignment = TextAnchor.MiddleLeft, padding = new RectOffset(), wordWrap = true, fontSize = 15, font = tooltip.font };
                messageText = new GUIStyle(field) { fontSize = 14, alignment = TextAnchor.MiddleLeft };
                messageText.normal.textColor = TextInk(Ink);
                sentText = new GUIStyle(messageText);
                sentText.normal.textColor = Color.white;
                deliveryText = new GUIStyle(caption) { alignment = TextAnchor.MiddleRight };
                deliveryText.normal.textColor = TextInk(new Color32(92, 90, 87, 255));
                positionText = new GUIStyle(deliveryText) { alignment = TextAnchor.MiddleCenter };
                replyPrompt = new GUIStyle(field) { alignment = TextAnchor.MiddleLeft };
                replyPrompt.normal.textColor = deliveryText.normal.textColor;
                overline = new GUIStyle(label) { fontSize = 12, alignment = TextAnchor.MiddleLeft, padding = new RectOffset() };
                quotaText = new GUIStyle(label) { fontSize = 11, padding = new RectOffset() };
                queueTitle = new GUIStyle(itemTitle) { alignment = TextAnchor.UpperLeft };
                inboxHeading = new GUIStyle(title);
                inboxHeading.normal.textColor = queueTitle.normal.textColor = quotaText.normal.textColor = TextInk(Ink);
                overline.normal.textColor = TextInk(new Color32(92, 90, 87, 255));
                questionMark = new GUIStyle(title) { fontSize = 18, alignment = TextAnchor.MiddleCenter, padding = new RectOffset() };
                viewReply = new GUIStyle(label) { fontSize = 14, padding = new RectOffset() };
                viewReply.normal.textColor = TextInk(AccentText);
                statusText = new GUIStyle(caption) { wordWrap = true, padding = new RectOffset() };
                smallTab = new GUIStyle(label) { padding = new RectOffset(), fontSize = 13 };
                statusText.normal.textColor = smallTab.normal.textColor = overline.normal.textColor;
                selectedTab = new GUIStyle(tooltip) { font = label.font, padding = new RectOffset() };
                inactiveTab = new GUIStyle(smallTab) { font = tooltip.font };
            }
            if (tickChannel != info.Channel)
            {
                ticks.Clear();
                tickChannel = info.Channel;
                ticked = null;
            }
            if (ticked != null && Time.realtimeSinceStartupAsDouble - tickTime >= (thread == ticked ? .3 : .2))
            {
                if (thread == ticked)
                {
                    int current = ordered.FindIndex(e => e.id == ticked);
                    thread = null;
                    for (int i = 1; i < ordered.Count; ++i)
                    {
                        var next = ordered[(current + i) % ordered.Count];
                        if (next.id != ticked && entries.Contains(next) && next.state != "pending" && FollowUpNeeded(next.id))
                        { thread = next.id; break; }
                    }
                    sheetScroll = default;
                }
                ticked = null;
            }
            bool shortThread = thread != null && area.height < 410;
            float w = Mathf.Min(440, area.width - 24);
            float inboxX = 0;
            if (thread == null)
            {
                var safe = UnityEngine.Screen.safeArea;
                float scale = GUI.matrix.m00;
                (inboxX, w) = Bar.InboxFrame(area.width, safe.xMin / scale, (UnityEngine.Screen.width - safe.xMax) / scale);
            }
            float inset = shortThread ? 10 : w >= 390 || (thread == null && w >= 288) ? 20 : 12;
            float width = w - 2 * inset;
            bool detail = thread != null;
            Conversation.Lines(entries, thread, lines);
            bool compact = width < (detail ? 345 : 356);
            int total = info.Channel.Length == 0 ? 0 : drawings.Count, pending = 0, working = 0, position = 0;
            bool showDrafts = !detail && tab == 0 && total > 0;
            float rows = showDrafts ? 24 + 88 * total : 0;
            var root = detail ? entries.Find(row => row.Main && row.id == thread) : null;
            var question = root != null && Conversation.InboxSection(entries, root) == 2 ? Conversation.LatestQuestion(entries, thread) : null;
            var editing = detail ? entries.Find(row => row.Root == thread && row.id == conversation.Editing && row.editable == "true") : null;
            bool canRespond = detail && Paired && Conversation.CanResume(root);
            AnswerKeys(canRespond && editing == null ? question : null, Event.current);
            bool tight = shortThread && question != null && question.Options > 0;
            bool spacious = detail && !shortThread;
            if (spacious) { disclosureFocus = expandedQuestion = null; scrollDisclosure = false; }
            float margin = tight ? 4 : 8, vertical = tight ? 6 : inset, heading = tight ? 38 : spacious ? 54 : 44;
            float footer = canRespond ? tight ? 88 : 96 : 0;
            if (canRespond)
            {
                string key = editing == null ? question?.id ?? thread : "edit-" + editing.id;
                string current = conversation.Body(key);
                float measured = Mathf.Ceil(field.CalcHeight(new GUIContent(current), width - 28));
                int count = Mathf.Clamp(Mathf.RoundToInt(measured / field.lineHeight), 1, 5);
                if (spacious || count > 1)
                {
                    if (shortThread) count = Mathf.Min(count, Mathf.Max(1, Mathf.FloorToInt((area.height - 230) / 24)));
                    if (spacious || count > 1) footer = 62 + 24 * (count + 1);
                }
            }
            float NoticeHeight(NativeClient.Item item)
            {
                if (item.type != "task" || string.IsNullOrEmpty(item.notice)) return 0;
                string status = item.Delivery;
                if (status.Length == 0) return 0;
                float available = width - 24 - (item.Upgrade ? 86 : 0);
                return Mathf.Max(44, Mathf.Ceil(messageText.CalcHeight(new GUIContent(status), available)) + 16) + 6;
            }
            void DeliveryRow(NativeClient.Item item, float y, float height)
            {
                Box(new Rect(0, y, width, height - 6), Surface, 12);
                CardLabel(new Rect(12, y, width - 24 - (item.Upgrade ? 86 : 0), height - 6), item.Delivery, messageText);
                if (item.Upgrade) Upgrade(new Rect(width - 90, y, 86, height - 6));
            }
            sections.Clear();
            stages.Clear();
            latest.Clear();
            ordered.Clear();
            queueItems.Clear();
            foreach (var item in entries)
            {
                if (!item.Main) continue;
                int stage = stages[item.id] = Conversation.InboxSection(entries, item);
                sections[item.id] = stage != 1 && (FollowUpNeeded(item.id) || ticked == item.id) ? 0 : stage;
                if (sections[item.id] == 0) ordered.Add(item);
                total++;
                if (Includes(item, 1)) pending++;
                if (Includes(item, 2)) working++;
            }
            ordered.Sort((a, b) =>
            {
                bool first = Asking(a);
                bool second = Asking(b);
                return first == second ? string.CompareOrdinal(latest[b.id], latest[a.id]) : first ? -1 : 1;
            });
            for (int stage = 1; stage <= 3; stage++)
                foreach (var item in entries)
                    if (item.Main && sections[item.id] == stage) ordered.Add(item);
            Conversation.ThreadOrder(ordered, sections, threadOrder);
            position = threadOrder.IndexOf(thread) + 1;
            int previousSection = -1;
            float Before(NativeClient.Item item)
            {
                int section = sections[item.id];
                float gap = previousSection < 0 ? 0 : previousSection == section ? 8 : 16;
                if (Conversation.ShowHeading(tab, previousSection, section)) gap += 24;
                previousSection = section;
                return gap;
            }
            rowLayouts.Clear();
            string expandedRow = rowPress.Expanded;
            bool RowActions(NativeClient.Item item) => stages[item.id] != 3 &&
                (item.editable == "true" || item.cancelable == "true");
            float MeasureRow(NativeClient.Item item)
            {
                bool done = item.state == "done";
                var answer = entries.Find(e => e.id == item.id && e.type == "reply" && e.state == "done");
                var ask = stages[item.id] == 2 ? Conversation.LatestQuestion(entries, item.id) : null;
                bool view = done && answer != null && !string.IsNullOrEmpty(answer.text) && ask == null && stages[item.id] == 3;
                var cancellation = entries.Find(e => e.kind == "cancellation" && e.refersTo == item.id);
                string status = item.state == "cancelled" ? "Cancelled" :
                    item.state == "failed" ? "Could not be completed" :
                    !done && cancellation != null ? (cancellation.state == "failed" ? "Cancellation failed" : "Cancellation requested") :
                    ask != null ? "Asks you: " + ask.text :
                    item.state == "discarded" ? "Discarded" : item.state == "withdrawn" ? "Withdrawn" :
                    stages[item.id] == 2 ? (item.DeliveryText ?? "In progress") :
                    done ? (view ? "Reply ready" : "Done, no reply") + Conversation.FinishedAgo(item.finishedAt, System.DateTimeOffset.UtcNow) :
                    "To send";
                bool thumbnail = RowThumbnail(item);
                float room = Mathf.Max(1, width - (thumbnail ? 92 : 68) - (view ? 47 : 0));
                float words = queueTitle.CalcHeight(new GUIContent(TaskTitle(item)), room) > 22 ? 40 : 20;
                // Keep the relative time together when a reply wraps onto a second line.
                if (view && statusText.CalcSize(new GUIContent(status)).x > room)
                    status = status.Replace(" · ", " ·\n");
                float subtitle = statusText.CalcHeight(new GUIContent(status), room) > 20 ? 36 : 18;
                float height = Mathf.Max(thumbnail ? 80 : 67, 29 + words + subtitle);
                rowLayouts[item.id] = (status, view, words, subtitle, height);
                return height + (expandedRow == item.id && RowActions(item) ? 48 : 0);
            }
            if (!detail)
            {
                foreach (var item in ordered)
                {
                    if (!Includes(item, tab)) continue;
                    queueItems.Add(item);
                    rows += Before(item) + MeasureRow(item) + NoticeHeight(item);
                }
                previousSection = -1;
            }
            bool Manage(NativeClient.Item item) => item.type == "task" &&
                (item.editable == "true" || item.cancelable == "true" || (item.state == "failed" && item.notice != "media_too_long"));
            bool InlineCancel(NativeClient.Item item) => (shortThread || item.Main) && item.type == "task" && item.cancelable == "true" &&
                item.editable != "true" && item.state != "failed" && width >= 320;
            bool Choices(NativeClient.Item item) => item.state == "question" && item.Options > 0;
            bool collapse = false;
            bool Expanded(NativeClient.Item item) => Choices(item) &&
                (item == question || !collapse || expandedQuestion == item.id);
            string TaskTitle(NativeClient.Item item) => !string.IsNullOrEmpty(item.text) ? item.text :
                item.AttachmentKind == 1 ? "Voice note" : item.AttachmentKind == 2 ? "Recording" : "Capture";
            string Body(NativeClient.Item item) => string.IsNullOrEmpty(item.header) ? item.text : item.header + " · " + item.text;
            bool InlineAnswer(NativeClient.Item item) => shortThread && width >= 360 &&
                field.CalcHeight(new GUIContent(item.text), width - 224) <= 22;
            float Height(NativeClient.Item item) => BaseHeight(item) + NoticeHeight(item);
            float BaseHeight(NativeClient.Item item)
            {
                if (spacious && item.type == "task" && item.Main)
                {
                    float room = width - 92 - (InlineCancel(item) ? 112 : 0);
                    return Mathf.Max(90, 34 + Mathf.Ceil(itemTitle.CalcHeight(new GUIContent(TaskTitle(item)), room)))
                        + (Manage(item) && !InlineCancel(item) ? 42 : 0);
                }
                if (item.type == "task" && !item.Main && !Manage(item) && item.AttachmentKind < 0)
                    return SentBubble(item, width, 0, spacious, false);
                if (item.type == "task")
                    return Mathf.Max(shortThread ? 42 : 64, (shortThread ? 18 : 32) + Mathf.Ceil(itemTitle.CalcHeight(new GUIContent(TaskTitle(item)), width - 84 - (InlineCancel(item) ? 112 : 0)))) + (Manage(item) && !InlineCancel(item) ? 42 : 0);
                if (Conversation.IsAnswer(item, thread))
                    return InlineAnswer(item) ? 42 : Mathf.Max(20, Mathf.Ceil(messageText.CalcHeight(new GUIContent(item.text), width - 28))) + 96;
                float body = Mathf.Ceil(field.CalcHeight(new GUIContent(Body(item)), width - 40));
                if (Expanded(item)) return QuestionBubble(item, item == question, width, 0, false).height + (spacious ? 10 : 8);
                if (Choices(item)) return Mathf.Max(42, Mathf.Ceil(field.CalcHeight(new GUIContent(Body(item)), width - 72)) + 20);
                return item.state == "question" ? Mathf.Max(42, body + (shortThread ? 20 : 24)) : Mathf.Max(shortThread ? 42 : 50, Mathf.Ceil(field.CalcHeight(new GUIContent(Body(item)), width - 24)) + (shortThread ? 20 : 24));
            }
            foreach (var line in lines) rows += Height(line);
            string message = pendingRemovals.Count > 0 ? RemovalNotice : submitting ? "Sending…" : notice.Length > 0 ? notice : !detail && info.Notice.Length > 0 ?
                info.Notice : info.Outdated && Paired ? "Update needed" : "";
            float messageHeight = message.Length == 0 ? 0 : Mathf.Min(54, Mathf.Max(18, Mathf.Ceil(statusText.CalcHeight(new GUIContent(message), width)))) + 8;
            string TabName(int i) => i == 0 ? "All" : i == 1 ? "To send" : "In progress";
            int TabCount(int i) => i == 0 ? total : i == 1 ? pending : working;
            float MinimumTab(int i, int size, float padding)
            {
                var style = i == tab ? selectedTab : inactiveTab;
                int original = style.fontSize;
                style.fontSize = size;
                // Reserve the same digit width when a count changes from 0 to 1.
                string digits = new string('0', TabCount(i).ToString().Length);
                float labelWidth = style.CalcSize(new GUIContent(TabName(i) + " · " + digits)).x;
                style.fontSize = original;
                return Mathf.Max(44, Mathf.Ceil(labelWidth) + padding);
            }
            // Try roomy, tight and small labels before moving counts to the next line.
            float tabGap = 4;
            int tabSize = 14;
            (float All, float Send, float Working)? tabs = null;
            if (!detail)
            {
                for (int fit = 0; fit < 3; fit++)
                {
                    tabGap = fit == 0 ? 4 : 2;
                    tabSize = fit == 2 ? 13 : 14;
                    float padding = fit == 0 ? 16 : 10;
                    tabs = Bar.InboxTabs(width - 8 - 2 * tabGap, MinimumTab(0, tabSize, padding),
                        MinimumTab(1, tabSize, padding), MinimumTab(2, tabSize, padding));
                    if (tabs.HasValue) break;
                }
            }
            bool stacked = !detail && !tabs.HasValue;
            float header = heading + footer + (detail ? 0 : stacked ? 56 : 52) + messageHeight;
            // Stay at the normal card width unless a wider conversation removes scrolling.
            float space = area.height - 2 * margin - 2 * vertical - header;
            if (shortThread && rows > space && area.width - 24 > w)
            {
                float Measure(float candidate)
                {
                    width = candidate - 2 * inset;
                    float result = 0;
                    foreach (var line in lines) result += Height(line);
                    return result;
                }
                float low = w, high = Mathf.Min(510, Mathf.Floor(area.width - 24));
                if (Measure(high) <= space)
                {
                    while (high - low > 1)
                    {
                        float mid = Mathf.Floor((low + high) / 2);
                        if (Measure(mid) <= space) high = mid;
                        else low = mid;
                    }
                    w = high;
                    rows = Measure(w);
                }
                width = w - 2 * inset;
            }
            // Preserve all choices when they fit. In a short viewport keep the answer
            // itself visible and let the user expand the question again in place.
            if (shortThread && rows > space)
            {
                collapse = true;
                if (question == null && editing == null) DisclosureKeys(Event.current);
                rows = 0;
                foreach (var line in lines) rows += Height(line);
            }
            // The free inbox starts at the top of the safe area. Conversation cards stay centred.
            float availableHeight = area.height - (detail ? 2 * margin : 8 + 12);
            float h = Mathf.Min(availableHeight, 2 * vertical + header + Mathf.Max(44, rows));
            float panelY = detail ? Mathf.Round(area.center.y - h / 2) : area.y + 8;
            float panelX = detail ? Mathf.Round(area.center.x - w / 2) : area.x + inboxX;
            var panel = new Rect(panelX, panelY, w, h);
            Elevation(panel, 22);
            Panel(panel, 22);
            float x = panel.x + inset, y = panel.y + vertical, right = x + width;
            inboxHeading.fontSize = compact && !detail ? 15 : 20;
            if (detail)
            {
                string displayed = thread;
                bool Current() => sheet == Sheet.Inbox && thread == displayed && previewTask == null;
                var backFace = new Rect(x, y, 36, 36);
                var backHit = TouchArea(backFace);
                Accessible("back", backHit, "Back to Inbox", () => { if (Current()) ReturnToInbox(); });
                if (Round(backFace, back, hit: backHit)) { ReturnToInbox(); return; }
                string positionLabel = position + "/" + threadOrder.Count;
                float positionWidth = Mathf.Max(22, Mathf.Ceil(positionText.CalcSize(new GUIContent(positionLabel)).x));
                bool canTick = root != null && Resolvable(root.id);
                // Leave a full target between the 36-point back and 32-point resolve centres.
                if (canTick) TickButton(new Rect(x + 46, y + 2, 32, 32), root, null);
                float startTitle = canTick ? 84 : 44;
                bool showPosition = position > 0 && width > startTitle + 176 + positionWidth;
                float navigation = position == 0 ? 36 : showPosition ? 80 + positionWidth : 80;
                var headingBox = new Rect(x + startTitle, y, width - navigation - startTitle - 4, 36);
                while (inboxHeading.fontSize > 12 && inboxHeading.CalcSize(new GUIContent("Conversation")).x > headingBox.width) inboxHeading.fontSize--;
                CardLabel(headingBox, "Conversation", inboxHeading);
                if (showPosition) GUI.Label(new Rect(right - 40 - positionWidth, y, positionWidth, 36), positionLabel, positionText);
                if (position == 0)
                {
                    string id = thread;
                    var close = new Rect(right - 36, y, 36, 36);
                    var hit = new Rect(close.x - 4, close.y - 4, 44, 44);
                    Box(close, Surface, 18);
                    Picture(new Rect(close.x + 8, close.y + 8, 20, 20), dismiss);
                    Accessible("closeReply", hit, "Close conversation", () => CloseConversation(id));
                    if (PlainButton(hit, 18, close)) { CloseConversation(id); return; }
                }
                else
                {
                    bool Page(float left, int delta, string key, string name, Texture2D icon, Texture2D disabled)
                    {
                        string target = Neighbor(delta);
                        var face = new Rect(left, y, 36, 36);
                        var hit = TouchArea(face);
                        void Navigate()
                        {
                            if (!Current() || target == null || Neighbor(delta) != target) return;
                            conversation.Cancel = null;
                            thread = target;
                            sheetScroll = default;
                        }
                        if (target != null) Accessible(key, hit, name, Navigate);
                        if (!Round(face, target == null ? disabled : icon, target != null, hit)) return false;
                        Navigate();
                        return true;
                    }
                    if (Page(right - navigation, -1, "previousReply", "Previous conversation", back, offBack) ||
                        Page(right - 36, 1, "nextReply", "Next conversation", forward, offForward)) return;
                }
            }
            else
            {
                if (!compact) Picture(new Rect(x, y + 6, 24, 24), tray);
                float start = x + (compact ? 0 : 32);
                if (compact && width >= 264) inboxHeading.fontSize = 17;
                CardLabel(new Rect(start, y, 70, 36), "Inbox", inboxHeading);
                var close = new Rect(right - 36, y, 36, 36);
                var hit = TouchArea(close);
                Accessible("dismissInbox", hit, "Close Inbox", () =>
                {
                    if (sheet == Sheet.Inbox && thread == null && previewTask == null) DismissSheet();
                });
                if (Round(close, dismiss, hit: hit)) { DismissSheet(); return; }
                float titleEnd = start + Mathf.Ceil(inboxHeading.CalcSize(new GUIContent("Inbox")).x);
                var status = PathIcons(new Rect(titleEnd, y, right - 36 - titleEnd, 36));
                if (!submitting) AccessibleStatus(status);
                if (!submitting && GUI.Button(status, GUIContent.none, GUIStyle.none)) { ConnectionsFromInbox(); return; }
            }
            y += heading;
            if (message.Length > 0) { CardLabel(new Rect(x, y, width, messageHeight - 8), message, statusText); y += messageHeight; }
            if (!detail)
            {
                float height = stacked ? 40 : 36;
                Box(new Rect(x, y, width, height + 8), Surface, 22);
                float unit = (width - 8 - 2 * tabGap) / 3;
                var (firstWidth, midWidth, _) = tabs ?? (unit, unit, unit);
                // Snap shared edges, not individual widths, so rounding never changes the outer margin.
                float pixels = GUI.matrix.m00;
                float SnapEdge(float edge) => Mathf.Floor(edge * pixels + .5f) / pixels;
                float firstEdge = SnapEdge(x + 4 + firstWidth);
                float midEdge = SnapEdge(x + 4 + firstWidth + tabGap + midWidth);
                Rect TabFrame(int i)
                {
                    float left = i == 0 ? x + 4 : (i == 1 ? firstEdge : midEdge) + tabGap;
                    float end = i == 0 ? firstEdge : i == 1 ? midEdge : x + width - 4;
                    return new Rect(left, y + 4, end - left, height);
                }
                float progress = Mathf.Clamp01((float)(Time.realtimeSinceStartupAsDouble - tabTime) * 5);
                progress = 1 - Mathf.Pow(1 - progress, 3);
                var from = TabFrame(oldTab);
                var to = TabFrame(tab);
                Box(new Rect(Mathf.Lerp(from.x, to.x, progress), to.y, Mathf.Lerp(from.width, to.width, progress), height), Ink, stacked ? 14 : 18);
                for (int i = 0; i < 3; ++i)
                {
                    var r = TabFrame(i);
                    string text = TabName(i) + (stacked ? "\n" : " · ") + TabCount(i);
                    var style = i == (progress < .5f ? oldTab : tab) ? selectedTab : inactiveTab;
                    int originalSize = style.fontSize;
                    style.fontSize = tabSize;
                    while (style.fontSize > 10 && style.CalcSize(new GUIContent(text)).x > r.width - 4) style.fontSize--;
                    CardLabel(r, text, style);
                    style.fontSize = originalSize;
                    int filter = i;
                    // Expand only vertically so the gaps between neighbouring tabs stay inactive.
                    var hit = new Rect(r.x, r.center.y - 22, r.width, 44);
                    Accessible("filter-" + filter, hit, text + (tab == filter ? ", selected" : ""), () =>
                    {
                        SelectTab(filter);
                    });
                    if (PlainButton(hit, stacked ? 14 : 18, r)) SelectTab(i);
                }
                y += height + 16;
            }
            if (canRespond)
            {
                float gap = footer >= 110 ? 10 : tight ? 0 : 8;
                FollowUp(new Rect(x, panel.yMax - vertical - footer + gap, width, footer - gap), editing, question);
            }
            var viewport = new Rect(x, y, width, Mathf.Max(1, panel.yMax - (detail ? vertical : 0) - y - footer));
            float inner = width;
            if (detail && (shownThread != thread || shownCount < lines.Count)) sheetScroll.y = Mathf.Max(0, rows - viewport.height);
            if (imageThread != null && imageThread != thread) ForgetImages();
            shownThread = thread;
            shownCount = lines.Count;
            float scrollHeight = detail ? rows : rows + vertical;
            ScrollConversation(Event.current, viewport, scrollHeight);
            sheetScroll = GUI.BeginScrollView(viewport, sheetScroll, new Rect(0, 0, inner, Mathf.Max(scrollHeight, viewport.height)),
                false, false, GUIStyle.none, GUIStyle.none);
            float top = 0;
            if (showDrafts)
            {
                CardLabel(new Rect(0, 0, inner, 16), "DRAFTS", overline);
                top = 24;
                int number = 0;
                foreach (var picture in drawings)
                {
                    number++;
                    var face = new Rect(0, top, inner, 80);
                    Box(face, Surface, 14);
                    if (top + 80 > sheetScroll.y && top < sheetScroll.y + viewport.height)
                        picture.ShowThumbnail(new Rect(12, top + 12, 56, 56));
                    string name = string.IsNullOrWhiteSpace(picture.Text) ? "Drawing " + number : picture.Text.Trim();
                    float height = Mathf.Min(2 * queueTitle.lineHeight, Mathf.Ceil(queueTitle.CalcHeight(new GUIContent(name), inner - 92)));
                    CardLabel(new Rect(80, top + Mathf.Round((80 - height) / 2), inner - 92, height), name, queueTitle);
                    var hit = face;
                    hit.position += viewport.position - sheetScroll;
                    hit.yMin = Mathf.Max(hit.yMin, viewport.yMin);
                    hit.yMax = Mathf.Min(hit.yMax, viewport.yMax);
                    Accessible("draft-" + System.IO.Path.GetFileName(picture.FileName), hit, "Draft · " + name, () => ResumePicture(picture));
                    if (GUI.Button(face, GUIContent.none, GUIStyle.none))
                    {
                        GUI.EndScrollView();
                        ResumePicture(picture);
                        return;
                    }
                    top += 88;
                }
            }
            if (rows == 0) CardLabel(new Rect(0, 0, inner, 40), "Nothing in the queue", smallTab);
            var display = detail ? lines : queueItems;
            foreach (var item in display)
            {
                if (detail)
                {
                    float height = BaseHeight(item);
                    float extra = NoticeHeight(item);
                    var spoken = new Rect(0, top + extra, inner, height);
                    if (item.type == "task" && item.AttachmentKind >= 0) spoken.xMin = spacious && item.Main ? 80 : 56;
                    if (Conversation.IsAnswer(item, thread))
                    {
                        if (InlineAnswer(item)) spoken.xMax -= 150;
                        else spoken.yMax -= 46;
                    }
                    spoken = TranscriptFrame(spoken, viewport);
                    Accessible("line-" + item.type + item.id, spoken, item.type == "task" ? TaskTitle(item) : Body(item), null);
                    if (extra > 0) { DeliveryRow(item, top, extra); top += extra; }
                    if (item.type == "task" && !item.Main && !Manage(item) && item.AttachmentKind < 0)
                    {
                        top += SentBubble(item, inner, top, spacious, true);
                        continue;
                    }
                    if (spacious && item.type == "task" && item.Main)
                    {
                        Box(new Rect(0, top, inner, height - 10), Surface, 14);
                        var thumb = new Rect(12, top + 12, 56, 56);
                        Box(thumb, Border, 10);
                        if (item.AttachmentKind >= 0)
                        {
                            if (item.AttachmentKind == 1) Waveform(thumb.center);
                            else if (item.AttachmentKind != 0 || !PaintCapture(thumb, item, thumb.y, viewport))
                                TranscriptIcon(new Rect(31, top + 31, 18, 18), item.AttachmentKind == 0 ? transcriptCamera : transcriptPlay, AccentText);
                            TranscriptAttachment(thumb, viewport, item);
                        }
                        else
                        {
                            var lineInk = new Color32(217, 211, 202, 255);
                            Box(new Rect(20, top + 25, 40, 6), lineInk, 3);
                            Box(new Rect(20, top + 37, 28, 6), lineInk, 3);
                            Box(new Rect(20, top + 49, 34, 6), lineInk, 3);
                        }
                        bool inline = InlineCancel(item);
                        itemTitle.alignment = TextAnchor.UpperLeft;
                        CardLabel(new Rect(80, top + 12, inner - 92 - (inline ? 112 : 0), height - 34 - (Manage(item) && !inline ? 42 : 0)), TaskTitle(item), itemTitle);
                        itemTitle.alignment = TextAnchor.MiddleLeft;
                        if (inline) CancelTask(new Rect(inner - 112, top + 12, 100, 34), item);
                        else if (Manage(item)) TaskControls(new Rect(12, top + height - 56, inner - 24, 36), item);
                        top += height;
                        continue;
                    }
                    if (Conversation.IsAnswer(item, thread))
                    {
                        AnswerRow(new Rect(0, top, inner, height - 8), viewport, item, InlineAnswer(item), canRespond && editing == null);
                        top += height;
                        continue;
                    }
                    if (Expanded(item))
                    {
                        var bubble = QuestionBubble(item, item == question, inner, top, true, viewport);
                        if (collapse && item != question && GUI.Button(bubble, GUIContent.none, GUIStyle.none))
                            expandedQuestion = null;
                        top += height;
                        continue;
                    }
                    if (collapse && Choices(item) && item.id == disclosureFocus)
                    {
                        Box(new Rect(0, top, inner, height - 8), Pink, 14);
                        Box(new Rect(2, top + 2, inner - 4, height - 12), Surface, 12);
                        if (scrollDisclosure)
                        {
                            GUI.ScrollTo(new Rect(0, top, inner, height - 8));
                            scrollDisclosure = false;
                        }
                    }
                    else if (item == question)
                    {
                        Box(new Rect(0, top, inner, height - 8), Pink, 14);
                        Box(new Rect(1, top + 1, inner - 2, height - 10), Surface, 13);
                    }
                    else Box(new Rect(0, top, inner, height - 8), Surface, 14);
                    if (item.type == "task")
                    {
                        float pad = shortThread ? 1 : 12;
                        Box(new Rect(12, top + pad, 32, 32), Color.white, 16);
                        int media = item.AttachmentKind;
                        if (media == 1) Waveform(new Vector2(28, top + pad + 16), .75f);
                        else if (media != 0 || !PaintCapture(new Rect(12, top + pad, 32, 32), item, top + pad, viewport))
                            TranscriptIcon(new Rect(18, top + pad + 6, 20, 20), media < 0 ? replyChat : media == 0 ? transcriptCamera : transcriptPlay, media < 0 ? Ink : Pink);
                        if (media >= 0) TranscriptAttachment(new Rect(6, top, 44, Mathf.Min(height, 44)), viewport, item);
                        bool inline = InlineCancel(item);
                        CardLabel(new Rect(56, top + pad, inner - 68 - (inline ? 112 : 0), height - 8 - 2 * pad - (Manage(item) && !inline ? 42 : 0)),
                            TaskTitle(item), itemTitle);
                        if (inline) CancelTask(new Rect(inner - 112, top + 1, 106, 32), item);
                        else if (Manage(item)) TaskControls(new Rect(12, top + height - 50, inner - 24, 36), item);
                    }
                    else if (Choices(item))
                    {
                        CardLabel(new Rect(12, top + 6, inner - 56, height - 12), Body(item), field);
                        TranscriptIcon(new Rect(inner - 32, top + 7, 20, 20), disclosure, Ink);
                        if (GUI.Button(new Rect(0, top, inner, height - 8), GUIContent.none, GUIStyle.none))
                            expandedQuestion = item.id;
                    }
                    else
                    {
                        CardLabel(new Rect(12, top + (shortThread ? 6 : 8), inner - 24, height - (shortThread ? 20 : 24)), Body(item), field);
                    }
                    top += height;
                    continue;
                }
                float before = Before(item);
                top += before;
                if (before >= 24) CardLabel(new Rect(0, top - 24, inner, 16), sectionNames[sections[item.id]], overline);
                var layout = rowLayouts[item.id];
                var row = new Rect(0, top, inner, layout.height);
                bool expanded = expandedRow == item.id && RowActions(item);
                Box(new Rect(0, top, inner, row.height + (expanded ? 48 : 0)), Surface, 14);
                bool view = layout.view;
                string status = layout.status;
                float side = RowThumbnail(item) ? 56 : 32;
                RowIcon(new Rect(12, Mathf.Floor(row.center.y - side / 2), side, side), item, viewport);
                float textX = 24 + side, available = inner - textX - 12 - (view ? 47 : 0);
                if (view) CardLabel(new Rect(inner - 53, row.center.y - 22, 48, 44), "View", viewReply);
                float textY = Mathf.Round(row.center.y - (layout.words + layout.subtitle + 4) / 2);
                CardLabel(new Rect(textX, textY, available, Mathf.Min(layout.words, 2 * queueTitle.lineHeight)), TaskTitle(item), queueTitle);
                CardLabel(new Rect(textX, textY + layout.words + 4, available, Mathf.Min(layout.subtitle, 2 * statusText.lineHeight)), status, statusText);
                AccessibleRow(row, viewport, item, TaskTitle(item), status);
                QueueButton(row, item, RowActions(item));
                top += row.height;
                if (expanded)
                {
                    if (item.editable == "true" && QueueAction(12, top, "Edit", replyDraw))
                    {
                        OpenQueueRow(item, true);
                    }
                    float left = item.editable == "true" ? 72 + Mathf.Ceil(label.CalcSize(new GUIContent("Edit")).x) : 12;
                    if (item.cancelable == "true" && QueueAction(left, top, "Cancel", dismiss))
                    {
                        rowPress.Clear();
                        Act("cancel", item.id);
                    }
                    top += 48;
                }
                float additional = NoticeHeight(item);
                if (additional > 0) { DeliveryRow(item, top, additional); top += additional; }
            }
            GUI.EndScrollView();
            shield.Cover(Event.current, shieldId, panel);
        }
    }
}
#endif
