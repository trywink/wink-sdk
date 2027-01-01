#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System.Collections.Generic;
using UnityEngine;

namespace TryWink
{
    public sealed partial class Wink
    {
        private enum Sheet { None, Connections, Pair, Inbox, Alias, Replace }
        private Sheet sheet;
        private NativeClient.Item comparison;
        private GUIStyle digitsStyle, rowTitle, rowDetail, sectionTime, amount;
        private string blockNotice = "";
        private GUIStyle groupHeader, groupTitle, groupAction, groupHint, inactiveAction, deviceText;
        private string copiedKind;
        private double copiedAt;
        private readonly NativeClient client = new NativeClient();
        private readonly PairCode code = new PairCode();
        private readonly List<NativeClient.Item> entries = new List<NativeClient.Item>();
        private string connection = "unavailable", notice = "";
        private bool submitting, focusCode, asking, nativeBadge;
        private int waiting;
        private string draftError = "";
        private bool CanPair => client.Active && PairCode.Allowed(connection);
        private ConnectionInfo info = new ConnectionInfo();
        private string activity = "checking";
        private static readonly Color Online = new Color32(22, 163, 74, 255);
        private long deviceRevision = -1, editRevision;
        private string deviceAlias = "", accountAlias = "", aliasInput = "", aliasError = "";
        private bool renaming;
        private bool revoked;
        private void ResetChannel()
        {
            ForgetPictures();
            // The previous channel no longer owns any input, rendered image, or pending action.
            StopAllCoroutines();
            CancelPointer();
            ResetInfo();
            Clear();
            revoked = false;
            shownThread = null;
            shownCount = 0;
            focusCode = false;
            connection = "unavailable";
            if (sheet != Sheet.None)
            {
                draft.Toggle();
                Show(Sheet.Connections);
            }
        }

        private TextPolicy textPolicy;

        private void ResetInfo()
        {
            ClearAccess();
            ClearGlyphs();
            ForgetImages();
            imageRequest = null;
            blockNotice = "";
            returnToInbox = false;
            textPolicy = default;
            counted = null;
            EndReply(false, false);
            CancelMovie();
            CancelVoice();
            if (sheet == Sheet.Alias) Show(Sheet.Connections);
            deviceRevision = -1;
            deviceAlias = accountAlias = aliasInput = aliasError = "";
            renaming = false;
            submitting = false;
            draftError = "";
            info = new ConnectionInfo();
            activity = "checking";
            conversation.Clear(entries);
            ticks.Clear();
            ticked = tickChannel = null;
            ordered.Clear();
            threadOrder.Clear();
            waiting = 0;
            nativeBadge = asking = false;
            lines.Clear();
            copied = null;
            copiedUntil = 0;
            notice = "";
            sheetScroll = default;
            tab = 0;
            code.Clear();
            comparison = null;
            thread = null;
        }
        private Vector2 sheetScroll;
        private bool Paired => client.Active && connection == "paired";

        // Explicit startup only. The overlay still works without the native library.
        public static bool Open(string origin = "https://cloud.trywink.dev") =>
            instance != null && instance.isActiveAndEnabled && instance.client.Open(origin);

        private void Show(Sheet next)
        {
            ForgetImages();
            CloseAttachment();
            if (comparison != null)
            {
                client.Confirm(comparison.id, false);
                comparison = null;
            }
            code.Clear();
            ResetAnswerFocus();
            expandedQuestion = disclosureFocus = null;
            scrollDisclosure = false;
            conversation.Cancel = null;
            copiedKind = null;
            if (next == Sheet.None || next == Sheet.Inbox) returnToInbox = false;
            sheet = next;
            rowPress.Clear();
            if (next == Sheet.Inbox) RefreshActiveInbox();
            aliasError = "";
            aliasInput = sheet == Sheet.Alias ? deviceAlias : "";
            editRevision = deviceRevision;
            thread = null;
            tab = 0;
            sheetScroll = default;
            confirm = false;
            requestFocus = sheet == Sheet.None && draft.Mode == Draft.View.Writing;
            focusCode = sheet == Sheet.Pair || sheet == Sheet.Alias;
            if (focusCode) notice = "";
        }

        private bool returnToInbox;
        private int inboxTab;
        private Vector2 inboxPosition;

        private void ConnectionsFromInbox()
        {
            returnToInbox = true;
            inboxTab = tab;
            inboxPosition = sheetScroll;
            Show(Sheet.Connections);
        }

        private void DismissSheet()
        {
            if (sheet == Sheet.Connections && returnToInbox && Paired)
            {
                Show(Sheet.Inbox);
                tab = inboxTab;
                sheetScroll = inboxPosition;
                return;
            }
            Show(Sheet.None);
            if (submitting && draft.Mode != Draft.View.Folded) Fold();
        }

        private float previewScale = 1;

        private void Submit()
        {
            if (submitting || new TextBalance(draft.Text, textPolicy).Over) return;
            draftError = "";
            try
            {
                byte[] png = draft.HasFrame ? Attachment() : null;
                if (draft.HasFrame && (png == null || png.Length == 0 || png.Length > 5000000))
                {
                    draftError = "Capture unavailable or too large";
                    return;
                }
                if (InReply) { SendReply(png); return; }
                submitting = draft.Narration != null
                    ? client.Narrate(draft.Text, png ?? draft.Media, png == null ? 2 : 0, draft.Narration)
                    : draft.Media == null ? client.Send(draft.Text, png)
                    : client.Media(draft.Text, draft.Media, draft.MediaKind);
                if (submitting) { notice = ""; Show(Sheet.Inbox); }
                else draftError = "Could not send. Draft kept.";
            }
            catch (System.Exception) { draftError = "Could not send. Draft kept."; }
        }

        // Paint on a copy. Coordinates in the preview start at the top left,
        // while Unity's texture rows start at the bottom left.
        private byte[] Attachment()
        {
            if (!frame) return null;
            if (draft.Annotated) return frame.EncodeToPNG();
            var copy = PaintedFrame(new Rect(0, 0, frame.width, frame.height));
            try { return copy.EncodeToPNG(); }
            finally { Destroy(copy); }
        }

        private Texture2D PaintedFrame(Rect bounds)
        {
            int width = frame.width, height = frame.height;
            Color32[] pixels = frame.GetPixels32();
            float radius = Mathf.Max(1, 1.5f / previewScale);
            foreach (var line in draft.Lines)
            {
                Vector2 previous = default;
                for (int i = 0; i < line.Count; ++i)
                {
                    var point = new Vector2(bounds.x + line[i].X * bounds.width, bounds.y + (1 - line[i].Y) * bounds.height);
                    if (i == 0) previous = point;
                    int steps = Mathf.Max(1, Mathf.CeilToInt(Vector2.Distance(previous, point) * 2 / radius));
                    for (int j = 0; j <= steps; ++j)
                    {
                        var center = Vector2.Lerp(previous, point, (float)j / steps);
                        int top = Mathf.Min(height - 1, Mathf.CeilToInt(center.y + radius));
                        int right = Mathf.Min(width - 1, Mathf.CeilToInt(center.x + radius));
                        for (int y = Mathf.Max(0, Mathf.FloorToInt(center.y - radius)); y <= top; ++y)
                        for (int x = Mathf.Max(0, Mathf.FloorToInt(center.x - radius)); x <= right; ++x)
                        {
                            float dx = x + .5f - center.x, dy = y + .5f - center.y;
                            if (dx * dx + dy * dy <= radius * radius) pixels[y * width + x] = Pink;
                        }
                    }
                    previous = point;
                }
            }
            var copy = new Texture2D(width, height, TextureFormat.RGB24, false);
            try
            {
                copy.SetPixels32(pixels);
                copy.Apply(false, false);
                return copy;
            }
            catch { Destroy(copy); throw; }
        }

        private void Update()
        {
            draft.ObserveOrientation(displayPortrait());
            PollPictures();
            if (pendingRemovals.Count > 0 && Time.realtimeSinceStartupAsDouble >= retryRemovalAt) RetryRemovals();
            if (activityPending) SyncActivity();
            MovieUpdate();
            VoiceUpdate();
            if (!client.Active) { info.ForgetIdentifiers(); return; }
            for (int i = 0; i < 16; ++i)
            {
                var item = client.Poll();
                if (item == null) break;
                switch (item.type)
                {
                    case "thumbnail":
                        ReceiveThumbnail(item);
                        break;
                    case "inboxNotice":
                        info.InboxNotice(item.state, item.id, item.text);
                        break;
                    case "compatibility":
                        if (Paired) info.Compatibility(item.state);
                        break;
                    case "signal":
                        if (Paired && item.state == "signed") info.SetSignal(item.id);
                        break;
                    case "echo":
                        if (Paired) info.SetEcho(item.state, item.id);
                        break;
                    case "identifier":
                        if (Paired) { info.Identify(item.state, item.text); LoadPictures(); }
                        break;
                    case "policy":
                        if (item.state == "text" && TextPolicy.TryParse(item.text, out var policy))
                        {
                            textPolicy = policy;
                            counted = null;
                        }
                        break;
                    case "badge":
                        nativeBadge = Conversation.TryBadge(item, out waiting, out asking);
                        if (!nativeBadge) waiting = Conversation.Waiting(entries, out asking);
                        break;
                    case "preview":
                        PreviewEvent(item);
                        break;
                    case "reset":
                        CloseAttachment();
                        if (item.state == "channel") ResetChannel();
                        break;
                    case "alias":
                        if (item.state == "account") accountAlias = item.text ?? "";
                        if (item.state == "device" && long.TryParse(item.id, out long revision) && revision >= deviceRevision)
                        {
                            deviceRevision = revision;
                            deviceAlias = item.text ?? "";
                        }
                        break;
                    case "activity":
                        activity = item.state;
                        break;
                    case "light":
                        info.SetLight(item.state, item.id, item.text);
                        break;
                    case "usage":
                        if (item.state == "unknown") { info.Messages = info.Media = default; break; }
                        var value = new ConnectionInfo.Balance(item.id, item.text);
                        if (item.state == "messages") info.Messages = value;
                        if (item.state == "media") info.Media = value;
                        break;
                    case "refreshed":
                        notice = "";
                        break;
                    case "replace":
                    case "confirm":
                        if (connection != "blocked" && sheet == Sheet.Pair && comparison == null && !string.IsNullOrEmpty(item.id) && !string.IsNullOrEmpty(item.text))
                            comparison = item;
                        else client.Confirm(item.id, false);
                        break;
                    case "status":
                        connection = item.state;
                        if (!Paired)
                        {
                            if (connection != "blocked") returnToInbox = false;
                            info.ForgetIdentifiers();
                            info.SetEcho("unavailable");
                            info.SetSignal("");
                            copiedKind = null;
                        }
                        blockNotice = connection == "blocked" ? ConnectionInfo.Blocked(item.text) : "";
                        if (connection == "blocked")
                        {
                            CloseAttachment();
                            code.Clear();
                            if (sheet != Sheet.None && sheet != Sheet.Connections) Show(Sheet.Connections);
                        }
                        if (connection == "revoked" || connection == "unpaired")
                        {
                            if (InReply) { EndReply(false, false); submitting = false; }
                            conversation.ForgetDrafts();
                            ForgetPictures();
                        }
                        if (connection == "revoked")
                        {
                            CloseAttachment();
                            revoked = true;
                            CancelVoice();
                            CancelMovie();
                            submitting = false;
                            renaming = false;
                            activity = "resting";
                            info = new ConnectionInfo();
                            if (sheet != Sheet.None) Show(Sheet.Connections);
                        }
                        if (connection == "paired") notice = "";
                        if (sheet == Sheet.Pair && connection == "paired") Show(Sheet.Connections);
                        break;
                    case "action":
                        if (item.state == "alias")
                        {
                            renaming = false;
                            if (sheet == Sheet.Alias) Show(Sheet.Connections);
                            break;
                        }
                        if (conversation.Finish(item.state, true)) notice = "";
                        break;
                    case "queued":
                        if (!string.IsNullOrEmpty(item.state) && conversation.Finish(item.state, true))
                        {
                            if (InReply && item.state == "reply")
                            {
                                submitting = false;
                                RetirePicture();
                                EndReply(false, sheet != Sheet.None);
                            }
                            notice = "";
                            break;
                        }
                        if (submitting && string.IsNullOrEmpty(item.state))
                        {
                            submitting = false;
                            RetirePicture();
                            bool visible = sheet != Sheet.None;
                            Clear();
                            if (visible) { draft.Toggle(); Show(Sheet.Inbox); }
                        }
                        notice = "Queued";
                        break;
                    case "reply":
                    case "entry":
                    case "task":
                        if (string.IsNullOrEmpty(item.id)) break;
                        Conversation.Apply(entries, item);
                        conversation.PruneVoices(entries);
                        if (!nativeBadge) waiting = Conversation.Waiting(entries, out asking);
                        if (item.state == "removed" && (item.id == imageRequest || retained.ContainsKey(item.id))) ForgetImages();
                        if (item.state == "removed" && item.id == previewTask) CloseAttachment();
                        if (item.state == "removed" && item.id == thread) Show(Sheet.Inbox);
                        notice = "";
                        break;
                    case "error":
                        if (item.state == "thumbnail") { ReceiveThumbnail(item); break; }
                        if (!client.Active) CloseAttachment();
                        if (item.state == "preview") { if (previewTask != null && client.CurrentPreview(item)) previewState = "failed"; break; }
                        if (renaming && (item.state == "aliasConflict" || item.state == "alias" || item.state == "busy"))
                        {
                            renaming = false;
                            aliasError = item.state == "aliasConflict" ? "Alias changed. Close and refresh." : "Could not save alias";
                            break;
                        }
                        if (InReply && submitting && (item.state == "reply" || item.state == "unavailable" || item.state == "busy"))
                        {
                            conversation.Finish("reply", false);
                            submitting = false;
                            draftError = "Could not send. Draft kept.";
                            if (sheet == Sheet.Inbox) Show(Sheet.None);
                            break;
                        }
                        conversation.Finish(item.state, false);
                        if (submitting && (item.state == "send" || item.state == "media" || item.state == "unavailable" ||
                            item.state == "invalid" || item.state == "open" || item.state == "busy"))
                        {
                            submitting = false;
                            draftError = "Could not send. Draft kept.";
                            if (sheet == Sheet.Inbox && draft.Mode == Draft.View.Writing) Show(Sheet.None);
                        }
                        notice = "Could not complete the request";
                        if (item.state == "pair" || item.state == "busy")
                        {
                            comparison = null;
                            if (connection == "pairing") connection = revoked ? "revoked" : "unpaired";
                        }
                        break;
                }
            }
            if (sheet != Sheet.Pair || !Application.isFocused || !CanPair) return;
            string digits = code.Take(Time.realtimeSinceStartupAsDouble);
            if (digits == null) return;
            if (client.Pair(digits)) { connection = "pairing"; notice = ""; }
            else notice = "Pairing unavailable";
        }

        private bool SheetButton(Rect r, string text, bool active = true)
        {
            Box(r, active ? Ink : Surface, r.height / 2);
            CardLabel(r, text, active ? tooltip : label);
            return active && GUI.Button(r, GUIContent.none, GUIStyle.none);
        }

        private void ReplacementPanel(Rect area, int shieldId)
        {
            bool beforeCode = sheet == Sheet.Replace;
            string message = beforeCode
                ? "Linking another project removes the previous project’s tasks, unsent messages, drafts and attachments from this app. Cancel to keep them."
                : comparison.text;
            float w = Mathf.Min(440, area.width - 24);
            float width = w - 40;
            float textHeight = Mathf.Ceil(field.CalcHeight(new GUIContent(message), width)) + 2;
            float h = Mathf.Min(area.height - 16, 136 + textHeight);
            var panel = new Rect(Mathf.Round(area.center.x - w / 2), Mathf.Round(area.center.y - h / 2), w, h);
            Elevation(panel, 22);
            Panel(panel, 22);
            float x = panel.x + 20, y = panel.y + 16;
            title.fontSize = width < 255 ? 16 : 20;
            CardLabel(new Rect(x, y, width - 38, 36), "Replace connection?", title);
            if (Round(new Rect(panel.xMax - 56, y, 36, 36), dismiss)) { Show(Sheet.Connections); return; }
            var viewport = new Rect(x, y + 44, width, h - 136);
            if (textHeight > viewport.height)
            {
                width -= 16;
                textHeight = Mathf.Ceil(field.CalcHeight(new GUIContent(message), width)) + 2;
            }
            sheetScroll = GUI.BeginScrollView(viewport, sheetScroll, new Rect(0, 0, width, textHeight));
            CardLabel(new Rect(0, 0, width, textHeight), message, field);
            GUI.EndScrollView();
            float row = panel.yMax - 60;
            float half = (w - 52) / 2;
            var cancel = new Rect(x, row, half, 44);
            var primary = new Rect(x + half + 12, row, half, 44);
            Panel(new Rect(cancel.x, row + 4, half, 36), 18);
            CardLabel(cancel, "Cancel", label);
            Box(new Rect(primary.x, row + 4, half, 36), beforeCode ? Pink : Danger, 18);
            CardLabel(primary, beforeCode ? "Continue" : "Replace", beforeCode ? label : tooltip);
            if (GUI.Button(cancel, GUIContent.none, GUIStyle.none)) Show(Sheet.Connections);
            else if (GUI.Button(primary, GUIContent.none, GUIStyle.none))
            {
                if (beforeCode)
                {
                    if (CanPair) Show(Sheet.Pair);
                }
                else
                {
                    if (!client.Confirm(comparison.id, true)) notice = "Pairing unavailable";
                    comparison = null;
                }
            }
            shield.Cover(Event.current, shieldId, panel);
        }

        private static readonly Color Grouped = new Color32(242, 242, 247, 255);
        private static readonly Color Divider = new Color32(230, 230, 234, 255);

        // The destination is fixed by the SDK, never supplied by a task or the relay.
        private void Upgrade(Rect hit)
        {
            var original = label.normal.textColor;
            label.normal.textColor = TextInk(AccentText);
            CardLabel(hit, "Upgrade", label);
            label.normal.textColor = original;
            if (GUI.Button(hit, GUIContent.none, GUIStyle.none)) Application.OpenURL("https://trywink.dev/");
        }

        private void AccountRows(float y, float width)
        {
            CardLabel(new Rect(20, y, width - 40, 26), "Account", groupHeader);
            if (deviceAlias.Length > 0) CardLabel(new Rect(112, y, width - 132, 26), deviceAlias, sectionTime, Grouped);
            Box(new Rect(0, y + 32, width, 171), Color.white, 26);
            CardLabel(new Rect(20, y + 32, 102, 74), "Project", rowTitle);
            CardLabel(new Rect(118, y + 32, width - 184, 74), info.ChannelPrefix, sectionTime);
            Box(new Rect(20, y + 105, width - 40, 1), Divider);
            CardLabel(new Rect(20, y + 106, width - 74, 72), "Device ID", rowTitle);
            var idBox = new Rect(20, y + 158, width - 40, 40);
            deviceText.fontSize = 13;
            var id = new GUIContent(info.Device);
            while (deviceText.fontSize > 10 && deviceText.CalcSize(id).x > idBox.width) deviceText.fontSize--;
            CardLabel(idBox, info.Device, deviceText, Color.white);
            CopyIdentifier("channel", y + 47);
            CopyIdentifier("device", y + 120);

            void CopyIdentifier(string kind, float top)
            {
                if (info.CopyValue(kind).Length == 0) return;
                var hit = new Rect(width - 56, top, 44, 44);
                bool recent = copiedKind == kind && Time.realtimeSinceStartupAsDouble - copiedAt < 1.5;
                TranscriptIcon(new Rect(hit.x + 10, hit.y + 10, 24, 24), recent ? copiedTick : identifierCopy, AccentText);
                if (!GUI.Button(hit, GUIContent.none, GUIStyle.none)) return;
                GUIUtility.systemCopyBuffer = info.CopyValue(kind);
                copiedKind = kind;
                copiedAt = Time.realtimeSinceStartupAsDouble;
            }
        }

        private void TestRows(float y, float width)
        {
            CardLabel(new Rect(20, y, width - 40, 26), "Test", groupHeader);
            string age = Paired ? info.SignalAge(System.DateTimeOffset.UtcNow) : "";
            Box(new Rect(0, y + 32, width, (Paired ? 104 : 52) + (age.Length > 0 ? 52 : 0)), Color.white, 26);
            if (age.Length > 0)
            {
                CardLabel(new Rect(20, y + 32, width - 40, 52), "Last signed signal", rowTitle);
                CardLabel(new Rect(20, y + 32, width - 40, 52), age, sectionTime);
                Box(new Rect(20, y + 83, width - 40, 1), Divider);
                y += 52;
            }
            var check = new Rect(0, y + 32, width, 52);
            CardLabel(new Rect(20, check.y, width - 40, 52), "Check Wink Cloud", groupAction);
            if (GUI.Button(check, GUIContent.none, GUIStyle.none))
                notice = client.Refresh() ? "" : "Refresh unavailable";
            if (!Paired) return;
            Box(new Rect(20, y + 83, width - 40, 1), Divider);
            var hit = new Rect(0, y + 84, width, 52);
            bool ready = info.Echo == "available";
            bool stacked = width < 360 && info.EchoResult.Length > 0;
            CardLabel(new Rect(20, hit.y, width - 40, stacked ? 26 : 52),
                info.Testing ? "Waiting for a reply…" : "Test round trip", ready ? groupAction : inactiveAction);
            if (info.EchoResult.Length > 0)
                CardLabel(new Rect(20, hit.y + (stacked ? 22 : 0), width - 40, stacked ? 26 : 52), info.EchoResult, sectionTime);
            if (ready && GUI.Button(hit, GUIContent.none, GUIStyle.none))
                info.SetEcho(client.Echo() ? "checking" : "failed");
            CardLabel(new Rect(20, y + 139, width - 40, 58),
                "The test sends a control message to Echo on your computer without screenshots or files.", groupHint);
        }

        private void ConnectionPanel(Rect area, int shieldId)
        {
            if (sheet == Sheet.Inbox) { InboxPanel(area, shieldId); return; }
            if (sheet == Sheet.Replace || comparison?.type == "replace") { ReplacementPanel(area, shieldId); return; }
            float w = Mathf.Min(440, area.width - 24);
            bool usage = sheet == Sheet.Connections && Paired && info.Percent(System.DateTimeOffset.UtcNow) != null;
            bool blocked = sheet == Sheet.Connections && connection == "blocked";
            bool split = usage && area.height < 510 && area.width >= 630;
            bool account = Paired && sheet == Sheet.Connections && info.HasIdentifiers;
            bool grouped = sheet == Sheet.Connections && (Paired || blocked);
            if (split) w = Mathf.Min(660, area.width - 24);
            float topHeight = split ? 232 : 202 + (usage ? 232 : 0);
            bool outdated = grouped && Paired && info.Outdated;
            if (outdated) topHeight += 64;
            float testY = topHeight + (account && !split ? 218 : 0);
            float contentHeight = blocked ? 336 : grouped ? testY + (split && account ? 210 : 202) : 246;
            if (grouped && Paired && info.Signed != default) contentHeight += 52;
            if (grouped && notice.Length > 0 && !blocked) contentHeight += 28;
            // Keep breathing room below the final action when there is space.
            if (grouped && area.height >= contentHeight + 106) contentHeight += 22;
            float h = Mathf.Min(area.height - 16, grouped ? contentHeight + 68 : 322);
            var panel = new Rect(Mathf.Round(area.center.x - w / 2), Mathf.Round(area.center.y - h / 2), w, h);
            Elevation(panel, 22);
            if (grouped) Box(panel, Grouped, 22);
            else Panel(panel, 22);
            float inset = grouped ? 20 : 16;
            float x = panel.x + inset, y = panel.y + 12, width = w - inset * 2;
            if (grouped && Paired && Round(new Rect(x, y, 36, 36), inbox))
            {
                Show(Sheet.Inbox);
                return;
            }
            if (sheet == Sheet.Connections && Paired && deviceRevision >= 0 &&
                Round(new Rect(x + width - 78, y, 36, 36), pencil, !renaming))
            {
                Show(Sheet.Alias);
                return;
            }
            string heading = sheet == Sheet.Alias ? "Device alias" : comparison != null ? "Check the number" : sheet == Sheet.Pair ? "Six-digit pairing code" : sheet.ToString();
            title.fontSize = width < 270 ? 16 : 20;
            if (grouped)
            {
                groupTitle ??= new GUIStyle(label) { fontSize = 17 };
                CardLabel(new Rect(x + 40, y, width - 80, 36), width < 360 ? "Connections" : "Wink · Connections", groupTitle);
            }
            else
            {
                var oldAlignment = title.alignment;
                title.alignment = TextAnchor.MiddleCenter;
                while (title.fontSize > 12 && title.CalcSize(new GUIContent(heading)).x > width - 44) title.fontSize--;
                CardLabel(new Rect(x, y, width - 44, 36), heading, title);
                title.alignment = oldAlignment;
            }
            var exit = new Rect(x + width - 36, y, 36, 36);
            if (sheet == Sheet.Connections) Accessible("dismissConnection", exit, "Close Connections", DismissSheet);
            Box(exit, Surface, 18);
            Picture(new Rect(exit.x + 8, y + 8, 20, 20), dismiss);
            if (GUI.Button(exit, GUIContent.none, GUIStyle.none))
            {
                GUI.FocusControl(null);
                if (sheet == Sheet.Pair || sheet == Sheet.Alias) Show(Sheet.Connections);
                else DismissSheet();
                return;
            }
            var viewport = new Rect(x, y + 44, width, h - 68);
            float inner = grouped || contentHeight <= viewport.height ? width : width - 16;
            if (grouped)
            {
                ScrollConversation(Event.current, viewport, contentHeight);
                sheetScroll = GUI.BeginScrollView(viewport, sheetScroll, new Rect(0, 0, inner, contentHeight),
                    false, false, GUIStyle.none, GUIStyle.none);
            }
            else
            {
                ScrollConversation(Event.current, viewport, contentHeight);
                sheetScroll = GUI.BeginScrollView(viewport, sheetScroll, new Rect(0, 0, inner, contentHeight));
            }
            float column = split ? (inner - 24) / 2 : inner;
            if (digitsStyle == null)
            {
                digitsStyle = new GUIStyle(label) { fontSize = 26, padding = new RectOffset() };
                digitsStyle.focused.textColor = label.normal.textColor;
                groupHeader = new GUIStyle(label) { alignment = TextAnchor.MiddleLeft, fontSize = 16, padding = new RectOffset() };
                groupHeader.normal.textColor = TextInk(new Color32(132, 132, 139, 255));
                groupHint = new GUIStyle(caption) { wordWrap = true, padding = new RectOffset() };
                groupHint.normal.textColor = TextInk(new Color32(110, 110, 118, 255));
                groupAction = new GUIStyle(field) { alignment = TextAnchor.MiddleLeft, padding = new RectOffset() };
                groupAction.normal.textColor = TextInk(AccentText);
                inactiveAction = new GUIStyle(groupAction);
                inactiveAction.normal.textColor = TextInk(new Color32(170, 170, 178, 255));
                deviceText = new GUIStyle(groupHint);
                rowTitle = new GUIStyle(field) { alignment = TextAnchor.MiddleLeft, wordWrap = false, fontSize = 16, padding = new RectOffset() };
                rowDetail = new GUIStyle(rowTitle) { alignment = TextAnchor.MiddleRight, fontSize = 14 };
                rowDetail.normal.textColor = TextInk(new Color32(102, 99, 99, 255));
                sectionTime = new GUIStyle(caption) { alignment = TextAnchor.MiddleRight };
                amount = new GUIStyle(label) { alignment = TextAnchor.MiddleRight, fontSize = 13 };
                amount.normal.textColor = rowDetail.normal.textColor;
            }
            if (sheet == Sheet.Connections)
            {
                string status = !client.Active ? "Unavailable" : Paired ? "Paired" :
                    connection == "unpaired" ? "Not paired" : connection == "pairing" ? "Checking…" :
                    connection == "revoked" ? "Revoked" : connection == "blocked" ? "Blocked" : "Unavailable";
                float pad = grouped ? 20 : 14;
                float rowHeight = grouped ? 52 : 44;
                float first = grouped ? 32 : 26;
                float connectionY = usage && !split ? 232 : 0;
                first += connectionY;
                CardLabel(new Rect(pad, connectionY, column - pad * 2, 26), "Connection", groupHeader);
                Box(new Rect(0, first, column, rowHeight * (blocked ? 4 : 3)), grouped ? Color.white : Surface, grouped ? 26 : 18);
                bool cached = Paired && activity == "resting";
                string time = info.LastCheck(System.DateTimeOffset.Now);
                if (cached) time = time.Length == 0 ? "Not updated" : "Cached · " + time;
                CardLabel(new Rect(114, connectionY, column - 114 - pad, 26), time, sectionTime);
                bool shown = info.ShowLight(Paired, activity);
                string cloudStatus = outdated ? "Update needed" : blocked ? "Offline" : !Paired ? status : info.Light == "red" ? "Offline" :
                    shown && info.Cloud ? "Connected" : cached ? "Not updated" : "Checking…";
                Row(first, "Wink Cloud", cloudStatus, shown && info.Cloud);
                Row(first + rowHeight, "Computer", !Paired ? "Unknown" : info.Computer ? "Verified" : info.Light == "orange" ? "Disconnected" : "Unknown", shown && info.Computer);
                Row(first + 2 * rowHeight, "Agent", Paired ? info.AgentStatus : "Unknown", shown && info.Agent);
                void Row(float top, string name, string detail, bool online)
                {
                    float splitAt = Mathf.Min(132, column * .46f);
                    CardLabel(new Rect(pad, top, splitAt - pad, rowHeight), name, rowTitle);
                    CardLabel(new Rect(splitAt, top, column - splitAt - pad - 19, rowHeight), detail, rowDetail);
                    Color light = online ? Online : detail == "Unknown" ? new Color32(217, 119, 6, 255) : new Color32(120, 115, 111, 255);
                    Box(new Rect(column - pad - 9, top + Mathf.Floor((rowHeight - 9) / 2), 9, 9), light, 4.5f);
                    if (top < first + 2 * rowHeight || blocked) Box(new Rect(pad, top + rowHeight - 1, column - 2 * pad, 1), Divider);
                }
                if (blocked) CardLabel(new Rect(20, first + 156, column - 40, 52), blockNotice, column < 330 ? groupHint : rowTitle);
                if (Paired)
                {
                    if (usage)
                    {
                        if (split) GUI.BeginGroup(new Rect(column + 24, 0, column, 232));
                        CardLabel(new Rect(20, 0, column - 40, 26), "Plan Limits", groupHeader);
                        Upgrade(new Rect(column - 94, 0, 84, 32));
                        Box(new Rect(0, 37, column, 164), Divider, 28);
                        Box(new Rect(1, 38, column - 2, 162), Color.white, 27);
                        Quota(53, "Media", info.Media);
                        Quota(105, "Text only", info.Messages);
                        var reset = info.Messages.End.ToLocalTime();
                        CardLabel(new Rect(20, 158, column - 40, 26), "Resets " + reset.ToString("ddd") + " " + reset.ToString("t"), groupHint);
                        CardLabel(new Rect(20, 201, column - 40, 30), "Shared across all projects and devices.", groupHint);
                        if (split) GUI.EndGroup();
                    }
                    void Quota(float top, string name, ConnectionInfo.Balance balance)
                    {
                        float track = column - 40;
                        CardLabel(new Rect(20, top, 82, 30), name, rowTitle);
                        string remaining = balance.Remaining + " of " + balance.Limit + " remaining";
                        CardLabel(new Rect(99, top, column - 119, 30), remaining, amount);
                        Box(new Rect(20, top + 36, track, 8), new Color32(222, 239, 254, 255), 4);
                        if (balance.Remaining > 0) Box(new Rect(20, top + 36, track * balance.Remaining / balance.Limit, 8),
                            new Color32(50, 152, 246, 255), 4);
                    }
                    if (outdated)
                    {
                        Box(new Rect(0, topHeight - 64, inner, 56), Color.white, 18);
                        CardLabel(new Rect(16, topHeight - 64, inner - 32, 56),
                            "This app has an older version of Wink that Wink Cloud no longer takes. Update the app.", groupHint);
                    }
                    if (account) AccountRows(topHeight, split ? column : inner);
                    if (split && account)
                    {
                        GUI.BeginGroup(new Rect(column + 24, testY, column, 258));
                        TestRows(0, column);
                        GUI.EndGroup();
                    }
                    else TestRows(testY, inner);
                }
                else if (blocked) TestRows(252, inner);
                else if (SheetButton(new Rect(0, 170, inner, 44), "Pair", CanPair))
                    Show(revoked ? Sheet.Replace : Sheet.Pair);
            }
            else if (sheet == Sheet.Alias)
            {
                CardLabel(new Rect(0, 0, inner, 44), accountAlias.Length > 0 ? "Account · " + accountAlias : "This device", caption);
                Box(new Rect(0, 46, inner, 54), Pink, 10);
                Box(new Rect(1, 47, inner - 2, 52), Surface, 9);
                GUI.SetNextControlName("TryWink.Alias");
                GUI.enabled = !renaming;
                aliasInput = GUI.TextField(new Rect(8, 51, inner - 16, 44), aliasInput, field);
                GUI.enabled = true;
                if (focusCode && Event.current.type == EventType.Repaint) { GUI.FocusControl("TryWink.Alias"); focusCode = false; }
                bool valid = NativeClient.ValidAlias(aliasInput);
                string hint = valid ? "Leave empty to remove the alias" : "Use up to 48 characters without controls";
                CardLabel(new Rect(0, 104, inner, 56), aliasError.Length > 0 ? aliasError : hint, caption);
                float half = (inner - 8) / 2;
                if (SheetButton(new Rect(0, 170, half, 44), "Cancel", !renaming)) Show(Sheet.Connections);
                else if (SheetButton(new Rect(half + 8, 170, half, 44), renaming ? "Saving…" : "Save",
                    Paired && !renaming && valid && aliasInput.Trim() != deviceAlias))
                {
                    renaming = client.Rename(aliasInput.Trim(), editRevision);
                    aliasError = renaming ? "" : "Could not save alias";
                }
            }
            else if (comparison != null)
            {
                CardLabel(new Rect(0, 0, inner, 58), "Do you see this number on your computer?", field);
                int originalSize = digitsStyle.fontSize;
                while (digitsStyle.fontSize > 12 && digitsStyle.CalcSize(new GUIContent(comparison.text)).x > inner - 24)
                    digitsStyle.fontSize--;
                CardLabel(new Rect(12, 60, inner - 24, 44), comparison.text, digitsStyle);
                digitsStyle.fontSize = originalSize;
                CardLabel(new Rect(0, 108, inner, 56), "Confirm on both. If it is different, cancel.", field);
                float half = (inner - 8) / 2;
                if (SheetButton(new Rect(0, 170, half, 44), "Cancel")) Show(Sheet.Connections);
                else if (SheetButton(new Rect(half + 8, 170, half, 44), "They match"))
                {
                    if (!client.Confirm(comparison.id, true)) notice = "Pairing unavailable";
                    comparison = null;
                }
            }
            else if (sheet == Sheet.Pair)
            {
                CardLabel(new Rect(0, 4, inner, 86), "On your computer, open Wink, choose the project and click “Add device”.", field);
                if (CanPair)
                {
                    Box(new Rect(0, 94, inner, 54), Pink, 10);
                    Box(new Rect(1, 95, inner - 2, 52), Surface, 9);
                    GUI.SetNextControlName("TryWink.Code");
                    string value = GUI.TextField(new Rect(8, 99, inner - 16, 44), code.Text, digitsStyle);
                    if (focusCode && Event.current.type == EventType.Repaint) { GUI.FocusControl("TryWink.Code"); focusCode = false; }
                    if (value != code.Text)
                    {
                        code.Edit(value, Time.realtimeSinceStartupAsDouble);
                        notice = value.Length >= 6 && PairCode.Parse(value) == null ? "Enter the six-digit code" : "";
                    }
                }
                else CardLabel(new Rect(0, 94, inner, 54), connection == "pairing" ? "Checking…" : "Unavailable", label);
            }
            if (!blocked && notice.Length > 0)
                CardLabel(new Rect(0, contentHeight - 28, inner, 28), notice, caption);
            GUI.EndScrollView();
            shield.Cover(Event.current, shieldId, panel);
        }
    }
}
#endif
