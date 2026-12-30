#if (UNITY_EDITOR || DEVELOPMENT_BUILD) && !WINK_TEST_IMGUI
using System;
using System.Collections;
using System.Reflection;
using TryWink;
using UnityEngine;

// Run in a disposable Game View with one synthetic task 01, video support and an open inbox.
// press and escape dispatch the actual controls and wait for the next visible state.
public static class CapturePick
{
    private const BindingFlags Instance = BindingFlags.Instance | BindingFlags.NonPublic;

    private static void Check(bool ok, string description)
    {
        if (!ok) throw new InvalidOperationException(description);
    }

    public static IEnumerator Run(Wink wink, Func<string, IEnumerator> press, Func<IEnumerator> escape)
    {
        object Field(string name) => typeof(Wink).GetField(name, Instance).GetValue(wink);
        var conversation = Field("conversation");
        var original = Field("draft");
        var originalFrame = Field("frame");
        string Body() => (string)conversation.GetType().GetMethod("Body", Instance).Invoke(conversation, new object[] { "01" });
        string Mode() => Field("draft").GetType().GetProperty("Mode", Instance).GetValue(Field("draft")).ToString();
        bool Visible(string key)
        {
            var item = ((IDictionary)Field("elements"))[key];
            return item != null && (bool)item.GetType().GetField("Visible", Instance).GetValue(item);
        }
        bool Restored() => Field("movie").ToString() == "Idle" && Field("sheet").ToString() == "Inbox" &&
            (string)Field("thread") == "01" && Body() == "Hold" && Field("savedDraft") == null &&
            ReferenceEquals(Field("draft"), original) && ReferenceEquals(Field("frame"), originalFrame) &&
            !(bool)Field("submitting") && Visible("compose-input");

        yield return press("task-01");
        conversation.GetType().GetMethod("Edit", Instance).Invoke(conversation, new object[] { "01", "Hold" });
        yield return null;
        yield return null;
        foreach (bool capture in new[] { true, false })
        {
            yield return press(capture ? "compose-0" : "compose-1");
            Check(Visible("cancelZone") && Visible("wholeGame") && Mode() == "Actions" && Field("frame") == null,
                "Choosing an area must wait for input");
            if (capture) Check(!Visible("movieVoice") && !Visible("movieVoiceOff"), "Capture offers no microphone");
            yield return press("cancelZone");
            Check(Restored(), "Cancel restores the same thread, text and underlying draft");
            yield return press(capture ? "compose-0" : "compose-1");
            yield return escape();
            Check(Restored(), "Escape restores the same thread and text");
        }
        yield return press("compose-0");
        yield return press("wholeGame");
        for (int i = 0; i < 10 && Mode() == "Capturing"; i++) yield return null;
        var frame = Field("frame") as Texture2D;
        Check(frame && frame.width == Screen.width && frame.height == Screen.height && Mode() == "Preview",
            "Whole game view must finish in preview");
        yield return press("capture");
        Check(Mode() == "Preview" && ReferenceEquals(Field("frame"), frame), "Preview reopens the existing image");
        yield return escape();
        Check(Restored(), "Leaving preview restores the thread without submitting");
    }
}
#endif
