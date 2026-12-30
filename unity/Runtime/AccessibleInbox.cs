#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;
using System.Runtime.InteropServices;
#if UNITY_6000_0_OR_NEWER && WINK_ACCESSIBILITY
using System.Collections.Generic;
using UnityEngine.Accessibility;
#endif

namespace TryWink
{
    public sealed partial class Wink
    {
        private bool AllowsMotion()
        {
#if UNITY_6000_0_OR_NEWER && WINK_ACCESSIBILITY
            if (reader != null) return false;
#endif
#if UNITY_EDITOR_OSX || (UNITY_STANDALONE_OSX && !UNITY_EDITOR)
            return MacMotion.Enabled();
#else
            return false;
#endif
        }

#if UNITY_EDITOR_OSX || (UNITY_STANDALONE_OSX && !UNITY_EDITOR)
        private static class MacMotion
        {
            private const string ObjC = "/usr/lib/libobjc.A.dylib";
            [DllImport(ObjC)] private static extern System.IntPtr objc_getClass(string name);
            [DllImport(ObjC)] private static extern System.IntPtr sel_registerName(string name);
            [DllImport(ObjC, EntryPoint = "objc_msgSend")]
            private static extern System.IntPtr Workspace(System.IntPtr type, System.IntPtr selector);
            [DllImport(ObjC, EntryPoint = "objc_msgSend")]
            private static extern byte Flag(System.IntPtr workspace, System.IntPtr selector);

            private static System.IntPtr workspace, reduce, voiceOver;
            internal static bool Enabled()
            {
                if (workspace == System.IntPtr.Zero)
                {
                    workspace = Workspace(objc_getClass("NSWorkspace"), sel_registerName("sharedWorkspace"));
                    reduce = sel_registerName("accessibilityDisplayShouldReduceMotion");
                    voiceOver = sel_registerName("isVoiceOverEnabled");
                }
                return workspace != System.IntPtr.Zero && Flag(workspace, reduce) == 0 &&
                    Flag(workspace, voiceOver) == 0;
            }
        }
#endif

        partial void BeginAccess();
        partial void EndAccess();
        partial void ClearAccess();
        partial void Accessible(string key, Rect frame, string name, System.Action activate);
        partial void AccessibleRow(Rect row, Rect viewport, NativeClient.Item item, string title, string state);
        partial void AccessibleStatus(Rect frame);
        partial void AccessibleDraftAction(Rect frame, string label, bool send);

#if UNITY_6000_0_OR_NEWER && WINK_ACCESSIBILITY
        // The game can own the active hierarchy. Never replace or clear its nodes.
        private AccessibilityHierarchy reader, createdReader;
        private sealed class Element
        {
            internal AccessibilityNode Node;
            internal System.Action Action;
            internal bool Visible;
            internal bool Invoke()
            {
                if (!Visible || Action == null) return false;
                var invoke = Action;
                Action = null;
                invoke();
                return true;
            }
        }
        private readonly Dictionary<string, Element> elements = new Dictionary<string, Element>();
        private readonly List<string> retired = new List<string>();
        private System.Func<AccessibilityHierarchy> hierarchySource;

        private AccessibilityHierarchy CurrentReader()
        {
            if (!AssistiveSupport.isScreenReaderEnabled) return null;
            var tree = AssistiveSupport.activeHierarchy;
            if (tree != null) return tree;
            createdReader = new AccessibilityHierarchy();
            AssistiveSupport.activeHierarchy = createdReader;
            return createdReader;
        }

        partial void BeginAccess()
        {
            if (Event.current.type != EventType.Repaint) return;
            hierarchySource ??= CurrentReader;
            var target = hierarchySource();
            if (target != reader) ClearAccess();
            reader = target;
            foreach (var tag in elements.Values) tag.Visible = false;
        }

        partial void Accessible(string key, Rect frame, string name, System.Action activate)
        {
            if (reader == null || Event.current.type != EventType.Repaint || frame.height <= 0) return;
            if (!elements.TryGetValue(key, out var item))
            {
                item = new Element { Node = reader.AddNode(name, null) };
                if (activate != null) item.Node.invoked += item.Invoke;
                item.Node.role = activate == null ? AccessibilityRole.StaticText : AccessibilityRole.Button;
                elements.Add(key, item);
            }
            item.Visible = true;
            item.Action = activate;
            var node = item.Node;
            if (node.label != name) node.label = name;
            Vector2 point = GUI.matrix.MultiplyPoint3x4(frame.position);
            var scaled = new Rect(point, frame.size * GUI.matrix.m00);
            if (node.frame != scaled) node.frame = scaled;
        }

        partial void AccessibleDraftAction(Rect frame, string label, bool send)
        {
            if (reader == null || Event.current.type != EventType.Repaint) return;
            var shown = draft;
            string words = shown.Text;
            var image = this.frame;
            var media = shown.Media;
            var voiceNote = shown.Narration;
            bool confirming = confirm;
            // Keep the destructive confirmation distinct from the initial button.
            string key = send ? "sendDraft" : confirming ? "confirmDiscard" : "discardDraft";
            Accessible(key, frame, label, () =>
            {
                // A delayed activation must never act on a different draft or attachment.
                if (draft != shown || draft.Mode != Draft.View.Writing || draft.Text != words || this.frame != image ||
                    draft.Media != media || draft.Narration != voiceNote || confirm != confirming || submitting || sheet != Sheet.None ||
                    previewTask != null || voice != VoicePhase.Idle || movie != MoviePhase.Idle) return;
                if (!send) { DiscardDraft(); return; }
                if (!Paired) return;
                GUI.FocusControl(null);
                Submit();
            });
        }

        partial void AccessibleRow(Rect row, Rect viewport, NativeClient.Item item, string title, string state)
        {
            if (reader == null || Event.current.type != EventType.Repaint) return;
            row.position += viewport.position - sheetScroll;
            if (Resolvable(item.id)) row.xMin += 56;
            if (item.AttachmentKind >= 0 && RowThumbnail(item))
            {
                var thumbnail = new Rect(row.x + 12, row.center.y - 28, 56, 56);
                thumbnail.yMin = Mathf.Max(thumbnail.yMin, viewport.yMin);
                thumbnail.yMax = Mathf.Min(thumbnail.yMax, viewport.yMax);
                Accessible("attachment-" + item.id, thumbnail, "View · " + item.media, () =>
                {
                    if (sheet == Sheet.Inbox && thread == null && entries.Contains(item))
                        OpenAttachment(item.id, null, item.AttachmentKind);
                });
                row.xMin += 80;
            }
            row.yMin = Mathf.Max(row.yMin, viewport.yMin);
            row.yMax = Mathf.Min(row.yMax, viewport.yMax);
            Accessible("task-" + item.id, row, title + ". " + (item.Delivery.Length == 0 ? state : item.Delivery), () =>
            {
                var current = entries.Find(e => e.id == item.id && e.Main);
                if (current != null) OpenQueueRow(current);
            });
        }

        partial void AccessibleStatus(Rect frame)
        {
            if (reader == null || Event.current.type != EventType.Repaint) return;
            string detail = "Connections. Wink Cloud " + (info.Outdated ? "update needed" : info.Cloud ? "connected" : "not verified") +
                ". Computer " + (info.Computer ? "verified" : "not verified") + ". Agent " + info.AgentStatus;
            if (activity == "resting" && Paired && info.Notice.Length > 0) detail += ". " + info.Notice;
            string quota = info.Percent(System.DateTimeOffset.UtcNow);
            if (quota != null)
                detail += ". Weekly quota remaining: " + quota + ". Media " + info.Media.Remaining + " of " + info.Media.Limit + " remaining. Text only " +
                    info.Messages.Remaining + " of " + info.Messages.Limit + " remaining";
            Accessible("status", frame, detail, ConnectionsFromInbox);
        }

        private void RemoveAccess(Element item)
        {
            item.Visible = false;
            item.Action = null;
            item.Node.invoked -= item.Invoke;
            if (reader.ContainsNode(item.Node)) reader.RemoveNode(item.Node, true);
        }

        partial void EndAccess()
        {
            if (reader == null || Event.current.type != EventType.Repaint) return;
            retired.Clear();
            foreach (var pair in elements) if (!pair.Value.Visible) retired.Add(pair.Key);
            foreach (string key in retired) { RemoveAccess(elements[key]); elements.Remove(key); }
            retired.Clear();
        }

        partial void ClearAccess()
        {
            if (reader != null)
                foreach (var item in elements.Values) RemoveAccess(item);
            elements.Clear();
            retired.Clear();
            reader = null;
            if (createdReader != null && createdReader == AssistiveSupport.activeHierarchy && createdReader.rootNodes.Count == 0)
                AssistiveSupport.activeHierarchy = null;
            createdReader = null;
        }
#endif
    }
}
#endif
