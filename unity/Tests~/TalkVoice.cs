#if (UNITY_EDITOR || DEVELOPMENT_BUILD) && !WINK_TEST_IMGUI
using System;
using System.Collections;
using System.Reflection;
using TryWink;

// Use two synthetic tasks 01 and 02 without questions. The fixture owns the recorder and checks that no sends occurred.
public static class TalkVoice
{
    private const BindingFlags Instance = BindingFlags.Instance | BindingFlags.NonPublic;

    private static void Check(bool ok, string description)
    {
        if (!ok) throw new InvalidOperationException(description);
    }

    public static IEnumerator Run(Wink wink, Func<string, IEnumerator> press)
    {
        object Field(string name) => typeof(Wink).GetField(name, Instance).GetValue(wink);
        var conversation = Field("conversation");
        string Body(string key) => (string)conversation.GetType().GetMethod("Body", Instance).Invoke(conversation, new object[] { key });
        byte[] Media() => (byte[])Field("draft").GetType().GetProperty("Media", Instance).GetValue(Field("draft"));
        string Text() => (string)Field("draft").GetType().GetField("Text", Instance).GetValue(Field("draft"));
        bool Active(string key)
        {
            object item = ((IDictionary)Field("elements"))[key];
            return item != null && (bool)item.GetType().GetField("Visible", Instance).GetValue(item)
                && item.GetType().GetField("Action", Instance).GetValue(item) != null;
        }
        yield return press("task-01");
        Check(Active("compose-3"), "First thread must offer recording");
        conversation.GetType().GetMethod("Edit", Instance).Invoke(conversation, new object[] { "01", "Here" });
        yield return null;
        yield return null;
        yield return press("compose-3");
        yield return press("stopVoice");
        Check(Media() != null && Media().Length > 0 && Text() == "Here", "Need a stopped note in the first thread");
        var copy = (byte[])Media().Clone();
        yield return press("closeDraft");
        yield return press("back");
        yield return press("task-02");
        Check(Body("02") == "" && Active("compose-3") && !Active("compose-review"), "Second thread cannot reuse the first note");
        yield return press("back");
        yield return press("task-01");
        Check(Body("01") == "Here" && Active("compose-review") && !Active("compose-3"), "Reopen the voice draft without another mic");
        yield return press("compose-review");
        Check(Text() == "Here" && Media()?.Length == copy.Length && Field("voice").ToString() == "Idle", "Review without recording");
        var restored = Media();
        for (int i = 0; i < copy.Length; i++) Check(copy[i] == restored[i], "Another note was restored");

        yield return press("discardDraft");
        yield return press("confirmDiscard");
        Check(Array.TrueForAll(restored, b => b == 0), "Discard wipes the review buffer");
        yield return press("back");
        yield return press("task-01");
        Check(Body("01") == "" && Active("compose-3") && !Active("compose-review"), "Discard restores an empty composer");

        // A stopped note can also be discarded directly in the conversation.
        byte[] Stored(string id) => (byte[])conversation.GetType().GetMethod("Voice", Instance)
            .Invoke(conversation, new object[] { id, id });
        IEnumerator Record(string id, string text)
        {
            conversation.GetType().GetMethod("Edit", Instance).Invoke(conversation, new object[] { id, text });
            yield return null;
            yield return null;
            yield return press("compose-3");
            yield return press("stopVoice");
            Check(Media()?.Length > 0 && Text() == text, "Need a stopped note with the right text");
            yield return press("closeDraft");
            Check(Active("compose-review") && Active("compose-discard"), "The thread must offer review and discard");
        }
        yield return Record("01", "Reply A");
        yield return press("compose-review");
        yield return press("closeDraft");
        var first = Stored("01");
        var control = ((IDictionary)Field("elements"))["compose-discard"];
        var delayed = (Action)control.GetType().GetField("Action", Instance).GetValue(control);
        yield return press("back");
        yield return press("task-02");
        yield return Record("02", "Keep B");
        var second = Stored("02");
        var expected = (byte[])second.Clone();
        delayed();
        Check(Stored("01") == first && Stored("02") == second, "An old discard cannot act from another thread");
        yield return press("back");
        yield return press("task-01");
        yield return press("compose-discard");
        Check((string)Field("thread") == "01" && Body("01") == "" && Stored("01") == null &&
            Array.TrueForAll(first, value => value == 0), "One tap clears only this thread and wipes its audio");
        yield return press("back");
        yield return press("task-01");
        Check(Active("compose-3") && !Active("compose-review") && !Active("compose-discard") && Body("01") == "",
            "An empty thread offers the microphone again");
        yield return press("back");
        yield return press("task-02");
        Check(Body("02") == "Keep B" && Stored("02") == second && Active("compose-review"), "The other draft survives");
        for (int i = 0; i < expected.Length; i++) Check(second[i] == expected[i], "The other note changed");
    }
}
#endif
