#if (UNITY_EDITOR || DEVELOPMENT_BUILD) && !WINK_TEST_IMGUI
using System;
using System.Collections;
using System.Reflection;
using TryWink;

// The isolated consumer supplies pointer strokes and actual accessibility activations.
public static class DrawingChat
{
    private const BindingFlags Instance = BindingFlags.Instance | BindingFlags.NonPublic;

    public static IEnumerator Run(Wink wink, Func<string, IEnumerator> press, Func<IEnumerator> stroke,
        Func<IEnumerator> outside, Action<string> type, Func<int> sends)
    {
        object Field(string name) => typeof(Wink).GetField(name, Instance).GetValue(wink);
        object Draft() => Field("draft");
        object Read(string name) => Draft().GetType().GetProperty(name, Instance).GetValue(Draft());
        string Text() => (string)Draft().GetType().GetField("Text", Instance).GetValue(Draft());
        int Lines() => ((IList)Draft().GetType().GetField("Lines", Instance).GetValue(Draft())).Count;
        int Count() => ((IList)Field("drawings")).Count;
        void Check(string mode, int lines, bool image, int count, string text = "")
        {
            if (Read("Mode").ToString() != mode || (bool)Read("HasFrame") != image || Count() != count ||
                Lines() != lines || sends() != 0 || Text() != text || (bool)Field("submitting"))
                throw new InvalidOperationException("Unexpected drawing state at " + mode + " with " + count + " drafts");
        }
        yield return press("draw");
        Check("Drawing", 0, false, 0);
        yield return stroke();
        yield return press("erase");
        Check("Drawing", 0, false, 0);
        yield return stroke();
        yield return press("chat");
        Check("Writing", 1, true, 0);
        string PathOfCard() => (string)Draft().GetType().GetField("DrawingPath", Instance).GetValue(Draft());
        // A failed browser sync leaves the live card owning its file.
        // Fail deletion too, and reuse the pencil before the retry fires.
        var old = System.IO.Path.Combine(UnityEngine.Application.temporaryCachePath, Guid.NewGuid().ToString("N") + ".wink");
        System.IO.Directory.CreateDirectory(old);
        Draft().GetType().GetField("DrawingPath", Instance).SetValue(Draft(), old);
        type("Drop");
        yield return press("closeDraft");
        Check("Drawing", 1, false, 0);
        if (PathOfCard() != null) throw new InvalidOperationException("The pencil still owns a retired path");
        System.IO.Directory.Delete(old);
        System.IO.File.WriteAllBytes(old, new byte[] { 1 });
        yield return press("draw");
        yield return press("chat");
        Check("Writing", 1, true, 0);
        type("First");
        yield return outside();
        Check("Actions", 0, false, 1);
        var next = ((IList)Field("drawings"))[0];
        string nextFile = (string)next.GetType().GetField("FileName", Instance).GetValue(next);
        if (nextFile == old) throw new InvalidOperationException("A fresh card reused the retired path");
        typeof(Wink).GetMethod("RetryRemovals", Instance).Invoke(wink, null);
        for (int i = 0; i < 120 && ((IList)Field("pendingRemovals")).Count != 0; i++) yield return null;
        if (System.IO.File.Exists(old) || !System.IO.File.Exists(nextFile))
            throw new InvalidOperationException("Cleanup must retire only the original drawing");
        yield return press("draw");
        yield return stroke();
        yield return press("chat");
        Check("Writing", 1, true, 1);
        type("Second");
        yield return outside();
        Check("Actions", 0, false, 2);
        typeof(Wink).GetMethod("UnloadPictures", Instance).Invoke(wink, null);
        Check("Actions", 0, false, 0);
        typeof(Wink).GetMethod("LoadPictures", Instance).Invoke(wink, null);
        Check("Actions", 0, false, 2);
        yield return press("inbox");
        yield return press("newest");
        Check("Writing", 0, true, 1, "Second");
        string file = PathOfCard();
        if (!System.IO.File.Exists(file)) throw new InvalidOperationException("Reopening removed the recovery copy");
        type("Updated");
        yield return outside();
        Check("Actions", 0, false, 2);
        yield return press("inbox");
        yield return press("newest");
        Check("Writing", 0, true, 1, "Updated");
        if (file != PathOfCard()) throw new InvalidOperationException("Reparking duplicated the drawing");
        // Lose all live state while editing, exactly as on an abrupt restart.
        typeof(Wink).GetMethod("Clear", Instance).Invoke(wink, null);
        typeof(Wink).GetMethod("UnloadPictures", Instance).Invoke(wink, null);
        typeof(Wink).GetMethod("LoadPictures", Instance).Invoke(wink, null);
        Check("Folded", 0, false, 2);
        yield return press("mark");
        yield return press("inbox");
        yield return press("newest");
        Check("Writing", 0, true, 1, "Updated");
        // Force a real filesystem failure, then recover the original file
        // and rebuild the index with only the persistent deletion marker.
        System.IO.File.Move(file, file + ".held");
        System.IO.Directory.CreateDirectory(file);
        yield return press("closeDraft");
        var pending = (IList)Field("pendingRemovals");
        if (!pending.Contains(file)) throw new InvalidOperationException("Close forgot a failed deletion");
        System.IO.Directory.Delete(file);
        System.IO.File.Move(file + ".held", file);
        pending.Clear();
        typeof(Wink).GetMethod("UnloadPictures", Instance).Invoke(wink, null);
        typeof(Wink).GetMethod("LoadPictures", Instance).Invoke(wink, null);
        Check("Actions", 0, false, 1);
        if (!pending.Contains(file)) throw new InvalidOperationException("Restart forgot the pending deletion");
        typeof(Wink).GetMethod("RetryRemovals", Instance).Invoke(wink, null);
        for (int i = 0; i < 120 && pending.Count != 0; i++) yield return null;
        if (pending.Count != 0 || System.IO.File.Exists(file)) throw new InvalidOperationException("Retry kept a discarded card");
        yield return press("inbox");
        yield return press("newest");
        Check("Writing", 0, true, 0, "First");
        yield return press("closeDraft");
        yield return press("inbox");
        yield return press("task-01");
        yield return press("compose-2");
        yield return stroke();
        yield return press("chat");
        Check("Writing", 1, true, 0);
        type("Reply");
        yield return outside();
        yield return press("back");
        yield return press("newest");
        Check("Writing", 0, true, 0, "Reply");
        if ((string)Field("mediaThread") != "01") throw new InvalidOperationException("Lost reply destination");
    }
}
#endif
