#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;
using System.Collections.Generic;

namespace TryWink
{
    public sealed partial class Wink
    {
        private readonly Dictionary<string, Texture2D> retained = new Dictionary<string, Texture2D>();
        private string imageThread, imageRequest;
        private int imageSize;
        private double nextImage;
        private bool retiredRequest;

        private void ForgetImages()
        {
            foreach (var texture in retained.Values) if (texture) Destroy(texture);
            retained.Clear();
            imageThread = null;
            retiredRequest = imageRequest != null;
            if (!client.Active) imageRequest = null;
        }

        private bool PaintCapture(Rect frame, NativeClient.Item item, float top, Rect viewport)
        {
            if (Event.current.type != EventType.Repaint || top + frame.height <= sheetScroll.y ||
                top >= sheetScroll.y + viewport.height || inactive || suspended || !Paired) return false;
            if (imageThread != thread) { ForgetImages(); imageThread = thread; }
            int size = Mathf.Clamp(Mathf.CeilToInt(56 * GUI.matrix.m00), 56, 224);
            if (retained.TryGetValue(item.id, out var texture))
            {
                if (!texture) return false;
                if (texture.width == size) { Picture(frame, texture); return true; }
                Destroy(texture);
                retained.Remove(item.id);
            }
            if (imageRequest != null || Time.realtimeSinceStartupAsDouble < nextImage) return false;
            if (!client.RequestThumbnail(item.id, size))
            {
                nextImage = Time.realtimeSinceStartupAsDouble + 1;
                return false;
            }
            imageSize = size;
            imageRequest = item.id;
            retiredRequest = false;
            return false;
        }

        private void ReceiveThumbnail(NativeClient.Item item)
        {
            if (imageRequest == null || item.id != imageRequest || !client.CurrentThumbnail(item))
            {
                if (item.state == "image" && int.TryParse(item.size, out int staleSize))
                {
                    var stale = client.ReadThumbnail(staleSize);
                    if (stale != null) System.Array.Clear(stale, 0, stale.Length);
                }
                return;
            }
            imageRequest = null;
            byte[] rgba = item.state == "image" ? client.ReadThumbnail(imageSize) : null;
            try
            {
                if (retiredRequest || sheet != Sheet.Inbox || imageThread != thread || !Paired || inactive || suspended ||
                    !entries.Exists(e => Conversation.MatchesThumbnail(e, item.id, thread))) return;
                if (retained.Count >= 32)
                {
                    string oldest = null;
                    foreach (var key in retained.Keys) { oldest = key; break; }
                    if (retained[oldest]) Destroy(retained[oldest]);
                    retained.Remove(oldest);
                }
                retained[item.id] = null;
                if (rgba == null || item.size != imageSize.ToString(System.Globalization.CultureInfo.InvariantCulture)) return;
                float radius = imageSize * 10f / 56, half = imageSize * .5f;
                for (int y = 0; y < imageSize; ++y)
                for (int x = 0; x < imageSize; ++x)
                {
                    float dx = Mathf.Max(0, Mathf.Abs(x + .5f - half) - half + radius);
                    float dy = Mathf.Max(0, Mathf.Abs(y + .5f - half) - half + radius);
                    int alpha = 4 * (y * imageSize + x) + 3;
                    rgba[alpha] = (byte)Mathf.RoundToInt(rgba[alpha] * Mathf.Clamp01(radius + .5f - Mathf.Sqrt(dx * dx + dy * dy)));
                }
                var texture = new Texture2D(imageSize, imageSize, TextureFormat.RGBA32, false);
                texture.LoadRawTextureData(rgba);
                texture.Apply(false, true);
                retained[item.id] = texture;
            }
            finally { if (rgba != null) System.Array.Clear(rgba, 0, rgba.Length); }
        }
    }
}
#endif
