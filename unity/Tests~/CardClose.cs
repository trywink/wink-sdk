#if (UNITY_EDITOR || DEVELOPMENT_BUILD) && !WINK_TEST_IMGUI
using System;
using System.Collections;
using System.Reflection;
using TryWink;

// Run from a disposable in-engine fixture with a synthetic recorder and an empty, open instruction card.
// The fixture dispatches the actual controls and Escape. Each callback yields until the next visible state.
public static class CardClose
{
    private const BindingFlags Instance = BindingFlags.Instance | BindingFlags.NonPublic;

    private static void Check(bool ok, string description)
    {
        if (!ok) throw new InvalidOperationException(description);
    }

    public static IEnumerator Run(Wink wink, Func<string, IEnumerator> press, Func<IEnumerator> escape)
    {
        object Field(string name) => typeof(Wink).GetField(name, Instance).GetValue(wink);
        var draft = Field("draft");
        object Read(string name) => draft.GetType().GetProperty(name, Instance).GetValue(draft);
        var text = draft.GetType().GetField("Text", Instance);
        string Mode() => Read("Mode").ToString();
        string Voice() => Field("voice").ToString();
        byte[] Note() => (byte[])Read("Media");
        bool Kept() => ReferenceEquals(Field("draft"), draft) && (string)text.GetValue(draft) == "Keep" && !(bool)Field("submitting");
        Check(Mode() == "Writing" && Voice() == "Idle" && !(bool)Read("HasContent") && Field("savedDraft") == null, "Need a fresh card");
        text.SetValue(draft, "Keep");
        yield return null;
        yield return press("closeDraft");
        Check(Kept() && Mode() == "Actions" && Note() == null, "Close an ordinary text draft");
        yield return press("chat");
        Check(Kept() && Mode() == "Writing" && Note() == null, "Reopen the text draft");

        yield return press("startVoice");
        Check(Voice() == "Recording", "Need synthetic audio before cancel");
        yield return escape();
        Check(Kept() && Mode() == "Writing" && Voice() == "Idle" && Note() == null, "Escape cancels the take and keeps the editor");

        yield return press("startVoice");
        Check(Voice() == "Recording", "Need synthetic audio before closing");
        yield return press("closeDraft");
        Check(Kept() && Mode() == "Writing" && Voice() == "Idle" && (int)Read("MediaKind") == 1, "First close stops for review");
        byte[] note = Note();
        Check(note != null && note.Length > 0, "Recording attached");
        var copy = (byte[])note.Clone();
        yield return press("closeDraft");
        Check(Kept() && Mode() == "Actions", "Second close parks the draft");
        yield return press("chat");
        Check(Kept() && Mode() == "Writing" && ReferenceEquals(note, Note()), "Reopen the same note with its text");
        for (int i = 0; i < note.Length; i++) Check(note[i] == copy[i], "Reopening changed audio");
    }
}
#endif
