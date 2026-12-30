#if WINK_TEST_IMGUI
using System;
using TryWink;
using UnityEngine;

// A small event double for the actual PointerShield. Only Game View can verify dispatch order and focus.
namespace UnityEngine
{
    internal enum EventType { MouseDown, MouseUp, MouseMove, MouseDrag, ScrollWheel, ContextClick, Used, Ignore, Layout, Repaint, KeyDown }
    internal static class GUIUtility { internal static int hotControl; }
    internal sealed class Event
    {
        internal EventType type;
        internal (float x, float y) mousePosition;
        internal int button;
        internal void Use() => type = EventType.Used;
    }
    internal readonly struct Rect
    {
        private readonly float x, y, width, height;
        internal Rect(float x, float y, float width, float height)
        { this.x = x; this.y = y; this.width = width; this.height = height; }
        internal bool Contains((float x, float y) p) => p.x >= x && p.y >= y && p.x < x + width && p.y < y + height;
    }
}

internal static class InputCases
{
    internal static void Run(Action<bool, string> check)
    {
        var shield = new PointerShield();
        var bar = new Bar(800, 600, false, default(Bar.Placement).Y(600, 0, 1, 600));
        var capsule = new Rect(bar.X, bar.Y, bar.Width, bar.Height);
        var preview = new Rect(0, 0, 800, 600);
        const int wink = 32, game = 72;
        bool Used(EventType type, float x, float y, Rect? region, int button = 0)
        {
            var e = new Event { type = type, mousePosition = (x, y), button = button };
            if (!shield.Continue(e) && region.HasValue) shield.Cover(e, wink, region.Value);
            return e.type == EventType.Used;
        }

        foreach (var tool in new[] { Bar.Tool.Record, Bar.Tool.Inbox, Bar.Tool.Erase })
        {
            var b = bar.Button(tool);
            check(Used(EventType.MouseDown, b.X + 24, b.Y + 24, capsule) && GUIUtility.hotControl == wink,
                tool + " cannot pass an inactive press through the bar");
            check(shield.Holding && !Used(EventType.MouseUp, 5, 5, null, 1) && shield.Holding,
                "a different button cannot free the held " + tool + " press");
            check(Used(EventType.MouseDrag, 5, 5, capsule) && Used(EventType.MouseUp, 5, 5, capsule) && GUIUtility.hotControl == 0,
                "drag and release outside remain owned by the original press");
        }
        check(!shield.Holding, "a completed gesture allows capture again");
        Used(EventType.MouseDown, 310, 240, preview);
        shield.Release();
        shield.Release();
        check(!shield.Holding && GUIUtility.hotControl == 0 && !Used(EventType.MouseUp, 310, 240, null),
            "repeated cancellation leaves no stale control or later release");
        Used(EventType.MouseDown, 310, 240, preview);
        GUIUtility.hotControl = game;
        check(!Used(EventType.MouseDrag, 5, 5, null) && !shield.Holding && GUIUtility.hotControl == game,
            "a newly focused host control keeps its gesture");
        GUIUtility.hotControl = 0;
        check(Used(EventType.MouseDown, 300, 240, preview) && Used(EventType.MouseUp, 300, 240, preview), "preview shields the game");
        check(Used(EventType.MouseDown, 2, 2, preview, 1) && Used(EventType.ContextClick, 2, 2, preview) &&
            Used(EventType.MouseUp, 2, 2, null, 1) && GUIUtility.hotControl == 0, "letterbox context gesture finishes after folding");
        check(!Used(EventType.MouseDown, 300, 240, capsule) && !Used(EventType.MouseUp, 300, 240, capsule) &&
            GUIUtility.hotControl == 0, "outside the open bar the host retains input");
        check(!Used(EventType.MouseDown, 300, 240, null) && !Used(EventType.ScrollWheel, 300, 240, null),
            "without a visible region idle host events are untouched");
        var panel = new Rect(180, 160, 440, 280);
        check(Used(EventType.ScrollWheel, 200, 200, panel) && !Used(EventType.ScrollWheel, 10, 10, panel),
            "wheel interception is limited to the panel");
        foreach (var type in new[] { EventType.Layout, EventType.Repaint, EventType.KeyDown, EventType.MouseUp, EventType.MouseDrag })
            check(!Used(type, 20, 20, preview), "unclaimed " + type + " is untouched");
        GUIUtility.hotControl = game;
        check(!Used(EventType.MouseDown, 320, 320, preview) && !Used(EventType.MouseDrag, 320, 320, preview) &&
            !Used(EventType.MouseUp, 320, 320, preview) && GUIUtility.hotControl == game, "never steal the host's active gesture");
        GUIUtility.hotControl = 0;
        Used(EventType.MouseDown, 20, 20, preview);
        Used(EventType.Ignore, 20, 20, preview);
        check(GUIUtility.hotControl == 0, "cancelled gesture releases capture");
        Used(EventType.MouseDown, 20, 20, preview);
        GUIUtility.hotControl = game;
        shield.Release();
        check(GUIUtility.hotControl == game, "disable cannot release another control");
        GUIUtility.hotControl = 0;
    }
}
#endif
