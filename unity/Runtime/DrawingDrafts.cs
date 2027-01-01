#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace TryWink
{
    public sealed partial class Wink
    {
        private void DropPicture()
        {
            if (thumbnailTexture) Destroy(thumbnailTexture);
            if (frame) Destroy(frame);
            frame = thumbnailTexture = null;
        }

        private void WriteCard()
        {
            confirm = false;
            if (draft.NeedsPicture)
            {
                if (draft.BeginCapture()) StartCoroutine(TakeFrame(false, review: true));
                return;
            }
            if (!draft.Annotated && draft.Lines.Count > 0)
            {
                ReviewPicture(new Rect(0, 0, frame.width, frame.height));
                return;
            }
            requestFocus = true;
            draft.Write();
        }

        // Bake once, on a clean frame. Keep the samples separately only until
        // close, so the pencil can continue without capturing the overlay.
        private void ReviewPicture(Rect bounds)
        {
            try
            {
                var painted = PaintedFrame(bounds);
                DropPicture();
                frame = painted;
                draft.Review();
                requestFocus = true;
            }
            catch (Exception) { failed = true; }
        }

        private sealed class Drawing
        {
            internal string FileName, Text, Thread, Question;
            internal Texture2D Preview;

            internal void ShowThumbnail(Rect rect)
            {
                if (Event.current.type != EventType.Repaint) return;
                if (!Preview)
                {
                    try
                    {
                        using var reader = new BinaryReader(File.OpenRead(FileName));
                        if (reader.ReadInt32() != 1) return;
                        reader.ReadString();
                        reader.ReadString();
                        reader.ReadString();
                        int size = reader.ReadInt32();
                        if (size <= 0 || size > 65536) return;
                        Preview = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                        if (!Preview.LoadImage(reader.ReadBytes(size), true)) Destroy(Preview);
                    }
                    catch (IOException) { return; }
                }
                if (Preview) Picture(rect, Preview);
            }
        }

        private readonly List<Drawing> drawings = new List<Drawing>();
        private string drawingFolder;

        private void UnloadPictures()
        {
            foreach (var item in drawings) if (item.Preview) Destroy(item.Preview);
            drawings.Clear();
            drawingFolder = null;
        }

        private void LoadPictures()
        {
            if (!Paired || info.Channel.Length == 0) return;
            string scope = client.DrawingScope + "\n" + info.Channel;
            using var hash = System.Security.Cryptography.SHA256.Create();
            string folder = Path.Combine(Application.persistentDataPath, "Wink", "Drawings",
                BitConverter.ToString(hash.ComputeHash(System.Text.Encoding.UTF8.GetBytes(scope))).Replace("-", ""));
            if (folder == drawingFolder) return;
            UnloadPictures();
            drawingFolder = folder;
            if (!Directory.Exists(folder)) return;
            try
            {
                var paths = Directory.GetFiles(folder, "*.wink");
                Array.Sort(paths, StringComparer.Ordinal);
                foreach (string path in paths)
                {
                    if (pendingRemovals.Contains(path)) continue;
                    if (PlayerPrefs.HasKey(RemovalKey(path)))
                    {
                        pendingRemovals.Add(path);
                        continue;
                    }
                    try
                    {
                        using var reader = new BinaryReader(File.OpenRead(path));
                        if (reader.ReadInt32() != 1) continue;
                        drawings.Insert(0, new Drawing { FileName = path, Text = reader.ReadString(),
                            Thread = reader.ReadString(), Question = reader.ReadString() });
                    }
                    catch (IOException) { /* Skip incomplete files. */ }
                }
            }
            catch (Exception) { notice = "Could not read drafts"; drawingFolder = null; }
        }

        private void ForgetPictures()
        {
            var folder = drawingFolder;
            UnloadPictures();
            if (folder == null) return;
            try
            {
                if (Directory.Exists(folder)) Directory.Delete(folder, true);
                SyncPictures(ok => { if (!ok) notice = "Could not remove drafts"; });
            }
            catch (Exception) { notice = "Could not remove drafts"; }
            drawingFolder = null;
        }

        private Action<bool> pictureSync;
        private bool syncAgain;

        private void SyncPictures(Action<bool> finish)
        {
            if (pictureSync != null)
            {
                // A channel reset may arrive while the browser is saving.
                syncAgain = true;
                pictureSync = finish;
                return;
            }
            pictureSync = finish;
            PollPictures();
        }

        private void PollPictures()
        {
            if (pictureSync == null) return;
#if UNITY_WEBGL && !UNITY_EDITOR
            int result = NativeClient.SyncPictures();
            if (result == 2) return;
#else
            int result = 1;
#endif
            if (syncAgain) { syncAgain = false; return; }
            var finish = pictureSync;
            pictureSync = null;
            finish(result == 1);
        }

        // A queue acknowledgement is final. Retain only the opaque file
        // identity for cleanup, never the message or a callable send action.
        private readonly List<string> pendingRemovals = new List<string>();
        private double retryRemovalAt;
        private const string RemovalNotice = "Could not remove draft. Retrying…";
        private static string RemovalKey(string path) => "Wink.retire." + Path.GetFileName(path);

        private void RetirePicture()
        {
            string path = draft.DrawingPath;
            if (path == null) return;
            pendingRemovals.Insert(0, path);
            // The pencil can outlive this card. Only the cleanup queue owns
            // this path now, including while browser persistence is pending.
            draft.DrawingPath = null;
            MarkRemoval(path);
            RetryRemovals();
        }

        private static void MarkRemoval(string path)
        {
            try
            {
                // Keep the tombstone outside the drawings filesystem. A failed
                // IndexedDB sync must not bring a sent card back on relaunch.
                string key = RemovalKey(path);
                if (!PlayerPrefs.HasKey(key)) PlayerPrefs.SetInt(key, 1);
                PlayerPrefs.Save();
            }
            catch (Exception) { /* Still try to remove the source if preferences are full. */ }
        }

        private void RetryRemovals()
        {
            if (pendingRemovals.Count == 0 || pictureSync != null) return;
            retryRemovalAt = Time.realtimeSinceStartupAsDouble + 5;
            string path = pendingRemovals[0];
            // A permanently inaccessible file must not block later removals.
            pendingRemovals.RemoveAt(0);
            pendingRemovals.Add(path);
            string key = RemovalKey(path);
            if (!PlayerPrefs.HasKey(key)) MarkRemoval(path);
            try
            {
                File.Delete(path);
                if (Directory.Exists(path)) return;
                SyncPictures(ok =>
                {
                    if (!ok) return;
                    pendingRemovals.Remove(path);
                    try { PlayerPrefs.DeleteKey(key); PlayerPrefs.Save(); }
                    catch (Exception) { /* An unused marker cannot match another unique file. */ }
                });
            }
            catch (Exception) { /* Keep the retry and its independent notice. */ }
        }

        private void ParkPicture(Action then)
        {
            if (pictureSync != null) return;
            LoadPictures();
            if (!Paired || info.Channel.Length == 0 || drawingFolder == null)
            {
                draftError = "Connect to save a draft";
                return;
            }
            string temporary = null;
            Drawing item;
            try
            {
                Directory.CreateDirectory(drawingFolder);
                item = new Drawing { FileName = draft.DrawingPath ?? Path.Combine(drawingFolder, DateTime.UtcNow.Ticks + "-" + Guid.NewGuid().ToString("N") + ".wink"),
                    Thread = mediaThread ?? "", Question = mediaQuestion ?? "", Text = draft.Text };
                temporary = item.FileName + ".tmp";
                using (var writer = new BinaryWriter(File.Create(temporary)))
                {
                    writer.Write(1);
                    writer.Write(item.Text);
                    writer.Write(item.Thread);
                    writer.Write(item.Question);
                    var preview = draft.HasFrame ? Thumbnail().EncodeToPNG() : Array.Empty<byte>();
                    writer.Write(preview.Length);
                    writer.Write(preview);
                    writer.Write(draft.MediaKind);
                    var voice = draft.Narration ?? Array.Empty<byte>();
                    writer.Write(voice.Length);
                    writer.Write(voice);
                    writer.Write(draft.HasFrame ? Attachment() : draft.Media ?? Array.Empty<byte>());
                }
                if (File.Exists(item.FileName)) File.Replace(temporary, item.FileName, null);
                else File.Move(temporary, item.FileName);
                draft.DrawingPath = item.FileName;
            }
            catch (Exception)
            {
                try { if (temporary != null) File.Delete(temporary); } catch (Exception) { }
                draftError = notice = "Could not save draft";
                return;
            }
            var owner = draft;
            SyncPictures(ok =>
            {
                if (owner != draft || draft.DrawingPath != item.FileName) return;
                if (!ok) { draftError = notice = "Could not save draft"; return; }
                drawings.Insert(0, item);
                if (InReply) conversation.Discard(mediaThread, mediaKey);
                Clear();
                draft = new Draft();
                draft.Toggle();
                then();
            });
        }

        private void ResumePicture(Drawing item)
        {
            if (sheet != Sheet.Inbox || thread != null || tab != 0 || !CanAct || InReply ||
                !drawings.Contains(item) || previewTask != null || info.Channel.Length == 0) return;
            bool reply = item.Thread.Length != 0;
            if (reply && !entries.Exists(e => e.Main && e.id == item.Thread && Conversation.CanResume(e)))
            { notice = "Conversation unavailable"; return; }
            if (draft.NeedsPicture) { notice = "Finish your drawing first"; return; }
            if (!reply && draft.HasContent)
            {
                ParkPicture(() => ResumePicture(item));
                return;
            }
            var restored = new Draft { Text = item.Text, DrawingPath = item.FileName };
            Texture2D image = null;
            try
            {
                using (var reader = new BinaryReader(File.OpenRead(item.FileName)))
                {
                    if (reader.ReadInt32() != 1 || reader.ReadString() != item.Text || reader.ReadString() != item.Thread ||
                        reader.ReadString() != item.Question) throw new InvalidDataException();
                    int size = reader.ReadInt32();
                    if (size < 0 || size > 65536) throw new InvalidDataException();
                    reader.BaseStream.Position += size;
                    int kind = reader.ReadInt32(), length = reader.ReadInt32();
                    if (length < 0 || length > 1000000) throw new InvalidDataException();
                    var voice = reader.ReadBytes(length);
                    var data = reader.ReadBytes(checked((int)(reader.BaseStream.Length - reader.BaseStream.Position)));
                    if (voice.Length != length || (kind == 0 && (size > 0 || length > 0) && data.Length == 0))
                        throw new InvalidDataException();
                    if (kind != 0)
                    {
                        if (!restored.Attach(data, kind)) throw new InvalidDataException();
                    }
                    else if (data.Length > 0)
                    {
                        image = new Texture2D(2, 2, TextureFormat.RGB24, false);
                        if (!image.LoadImage(data)) throw new InvalidDataException();
                        restored.BeginCapture();
                        restored.FinishCapture(true, false);
                    }
                    if (length > 0 && !restored.Attach(voice, 1)) throw new InvalidDataException();
                    restored.Write();
                }
            }
            catch (Exception)
            {
                if (image) Destroy(image);
                restored.Clear();
                notice = "Could not restore draft";
                return;
            }
            if (item.Preview) Destroy(item.Preview);
            drawings.Remove(item);
            if (reply)
            {
                savedDraft = draft;
                savedFrame = frame;
                savedThumbnail = thumbnailTexture;
                mediaThread = item.Thread;
                mediaQuestion = item.Question;
                // Never remove newer text or voice from this thread on send.
                mediaKey = "drawing-" + Path.GetFileName(item.FileName);
            }
            draft = restored;
            frame = image;
            thumbnailTexture = null;
            scroll = default;
            draftError = notice = "";
            Show(Sheet.None);
        }
    }
}
#endif
