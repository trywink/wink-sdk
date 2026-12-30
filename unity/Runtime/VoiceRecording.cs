#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;
using System.Runtime.InteropServices;
using UnityEngine;

namespace TryWink
{
    internal static class VoiceEncoder
    {
#if UNITY_EDITOR_OSX || ((UNITY_STANDALONE_OSX || UNITY_WEBGL) && !UNITY_EDITOR)
#if UNITY_WEBGL && !UNITY_EDITOR
        private const string Library = "__Internal";
#else
        private const string Library = "WinkClient";
#endif
        [DllImport(Library)] private static extern int wink_voice_available();
        [DllImport(Library)] private static extern int wink_voice_begin();
        [DllImport(Library)] private static extern int wink_voice_level();
        [DllImport(Library)] private static extern int wink_voice_next_level();
        [DllImport(Library)] private static extern int wink_voice_finish();
        [DllImport(Library)] private static extern int wink_voice_poll([Out] byte[] bytes, int capacity);
        [DllImport(Library)] private static extern void wink_voice_cancel();
        internal static bool Available()
        {
            try { return wink_voice_available() == 1; }
            catch (Exception) { return false; }
        }
        internal static bool Begin() => wink_voice_begin() == 1;
        internal static int NextLevel() => wink_voice_next_level();
        internal static bool Finish() => wink_voice_finish() == 1;
        internal static int Poll(byte[] bytes) => wink_voice_poll(bytes, bytes.Length);
        internal static void Cancel() => wink_voice_cancel();
#else
        internal static bool Available() => false;
        internal static bool Begin() => false;
        internal static int NextLevel() => -1;
        internal static bool Finish() => false;
        internal static int Poll(byte[] bytes) => -1;
        internal static void Cancel() { }
#endif
    }

    public sealed partial class Wink
    {
        private enum VoicePhase { Idle, Starting, Recording, Saving, Failed }
        private VoicePhase voice;
        private Texture2D activeMic;
        private GUIStyle voiceClock, voiceCaption;
        private static readonly Func<int> ReadVoiceLevel = VoiceEncoder.NextLevel;
        private readonly float[] levels = new float[VoiceMeter.Capacity];
        private int samples;
        private double voiceStart, voiceSaveDeadline, nextAvailability;
        private bool voiceEnabled, submitVoice;
        private byte[] audio;
        private double VoiceTime => Time.realtimeSinceStartupAsDouble - voiceStart;

        private bool VoiceAvailable()
        {
            double now = Time.realtimeSinceStartupAsDouble;
            if (client.Active && now >= nextAvailability)
            {
                voiceEnabled = VoiceEncoder.Available();
                nextAvailability = now + 1;
            }
            return client.Active && voiceEnabled;
        }

        private void VoiceButton(Rect hit)
        {
            if (draft.Narration != null || draft.MediaKind == 1) return;
            bool available = VoiceAvailable() && !balance.Over;
            Box(hit, Surface, 22);
            Picture(new Rect(hit.x + 12, hit.y + 12, 20, 20), available ? activeMic : mic);
            if (available)
            {
                var shown = draft;
                Accessible("startVoice", hit, "Record voice note", () =>
                {
                    if (draft == shown && draft.Mode == Draft.View.Writing && voice == VoicePhase.Idle && !submitting &&
                        sheet == Sheet.None && movie == MoviePhase.Idle && previewTask == null && draft.Narration == null &&
                        draft.MediaKind != 1 && VoiceAvailable() && !balance.Over) StartVoice();
                });
            }
            if (!available || !GUI.Button(hit, GUIContent.none, GUIStyle.none) || !Application.isFocused) return;
            StartVoice();
        }

        private void StartVoice()
        {
            if (!Application.isFocused) return;
            double now = Time.realtimeSinceStartupAsDouble;
            GUI.FocusControl(null);
            confirm = false;
            requestFocus = false;
            try
            {
                voice = VoiceEncoder.Begin() ? VoicePhase.Starting : VoicePhase.Failed;
                voiceStart = now;
            }
            catch (Exception) { CancelVoice(true); }
        }

        private void CancelVoice(bool error = false)
        {
            if (voice != VoicePhase.Idle && voice != VoicePhase.Failed)
            {
                try { VoiceEncoder.Cancel(); }
                catch (Exception) { error = true; }
            }
            if (audio != null) Array.Clear(audio, 0, audio.Length);
            audio = null;
            samples = 0;
            Array.Clear(levels, 0, levels.Length);
            submitVoice = false;
            voice = error ? VoicePhase.Failed : VoicePhase.Idle;
        }

        private void StopVoice(bool sendAfterSaving)
        {
            if (voice != VoicePhase.Recording) return;
            try
            {
                if (!VoiceEncoder.Finish()) { CancelVoice(true); return; }
                submitVoice = sendAfterSaving;
                voice = VoicePhase.Saving;
                voiceSaveDeadline = Time.realtimeSinceStartupAsDouble + 15;
                audio = new byte[1000000];
            }
            catch (Exception) { CancelVoice(true); }
        }

        private void VoiceUpdate()
        {
            if (voice == VoicePhase.Idle || voice == VoicePhase.Failed) return;
            if (!Application.isFocused || !client.Active) { CancelVoice(); return; }
            double now = Time.realtimeSinceStartupAsDouble;
            try
            {
                if (voice == VoicePhase.Saving)
                {
                    int size = VoiceEncoder.Poll(audio);
                    if (size == 0 && now < voiceSaveDeadline) return;
                    if (size <= 0 || size > audio.Length) { CancelVoice(true); return; }
                    byte[] data = new byte[size];
                    Buffer.BlockCopy(audio, 0, data, 0, size);
                    bool attached = draft.Attach(data, 1);
                    Array.Clear(data, 0, size);
                    bool deliver = attached && submitVoice && Paired;
                    CancelVoice(!attached);
                    if (deliver) Submit();
                    else requestFocus = attached;
                    return;
                }
                var result = VoiceMeter.Drain(ReadVoiceLevel, levels, ref samples, VoiceTime);
                if (result == VoiceMeter.Result.Waiting) return;
                if (result == VoiceMeter.Result.Failed) { CancelVoice(true); return; }
                if (voice == VoicePhase.Starting) { voice = VoicePhase.Recording; voiceStart = now; }
                if (result == VoiceMeter.Result.Finished) StopVoice(false);
            }
            catch (Exception) { CancelVoice(true); }
        }

        private void VoicePanel(Rect panel, float x, float y, float width, float row, float gap, int shieldId)
        {
            bool taking = voice == VoicePhase.Recording;
            string state = voice == VoicePhase.Failed ? "Couldn’t record a voice note" :
                voice == VoicePhase.Starting ? "Starting…" : voice == VoicePhase.Saving ? "Saving recording…" : "Voice note";
            bool compact = row - y - gap < 130;
            bool shortCard = row - y - gap < 102;
            float topInset = shortCard ? 0 : 26;
            var body = new Rect(x, y + topInset, width, row - y - gap - topInset);
            if (voiceClock == null)
            {
                voiceClock = new GUIStyle(title) { alignment = TextAnchor.MiddleCenter };
                voiceClock.normal.textColor = TextInk(AccentText);
                voiceCaption = new GUIStyle(caption) { alignment = TextAnchor.MiddleCenter };
                voiceCaption.normal.textColor = TextInk(new Color32(92, 90, 87, 255));
            }
            if (!shortCard)
            {
                var old = caption.normal.textColor;
                caption.normal.textColor = voiceCaption.normal.textColor;
                CardLabel(new Rect(x, y, width, 18), state, caption);
                caption.normal.textColor = old;
            }
            Box(body, Pink, 14);
            Box(new Rect(body.x + 1, body.y + 1, body.width - 2, body.height - 2), Surface, 13);
            if (!taking && shortCard) CardLabel(body, state, label);
            else
            {
                const string maximum = "Maximum 1:00";
                float clockWidth = Mathf.Ceil(voiceCaption.CalcSize(new GUIContent(maximum)).x);
                float clockX = body.xMax - 15 - clockWidth;
                float end = clockX - 12;
                int count = Bar.WaveSlots(end - x - 15);
                int filled = Mathf.Min(count, samples, levels.Length);
                float peak = Mathf.Min(body.height - 8, compact ? 44 : 56);
                for (int i = 0; i < count; ++i)
                {
                    float level = i < filled ? levels[(samples - filled + i) % levels.Length] : 0;
                    float h = Bar.WaveHeight(level, peak);
                    float left = end - (2 * (count - i) - 1) * Bar.WaveBar;
                    Box(new Rect(left, body.center.y - h / 2, Bar.WaveBar, h),
                        i < filled ? Pink : new Color32(230, 224, 215, 255), Bar.WaveBar / 2);
                }
                int elapsed = Mathf.Clamp((int)VoiceTime, 0, 60);
                string clock = elapsed / 60 + ":" + (elapsed % 60).ToString("00");
                float line = compact ? 30 : 40;
                voiceClock.fontSize = compact ? 24 : 32;
                float top = body.center.y - (line + 20) / 2;
                CardLabel(new Rect(clockX, top, clockWidth, line), clock, voiceClock);
                CardLabel(new Rect(clockX, top + line + 2, clockWidth, 18), maximum, voiceCaption);
            }
            if (!taking) Accessible("voiceStatus", body, state, null);
            if (voice == VoicePhase.Failed)
            {
                var back = new Rect(x + width - 98, row, 98, 44);
                Accessible("voiceBack", back, "Back", () => { if (voice == VoicePhase.Failed) CancelVoice(); });
                if (SheetButton(back, "Back")) CancelVoice();
            }
            else
            {
                var stop = new Rect(x + width - (Paired ? 135 : 44), row, 44, 44);
                Color tint = taking ? Ink : Border;
                Box(new Rect(stop.x + 10, row + 10, 24, 24), tint, 12);
                Box(new Rect(stop.x + 12, row + 12, 20, 20), Color.white, 10);
                Box(new Rect(stop.x + 17, row + 17, 10, 10), tint, 2);
                var send = new Rect(x + width - 83, row, 83, 44);
                if (taking)
                {
                    int seconds = Mathf.Clamp((int)VoiceTime, 0, 60);
                    double started = voiceStart;
                    var shown = draft;
                    string words = shown.Text;
                    bool Current() => voice == VoicePhase.Recording && voiceStart == started && draft == shown && !submitting;
                    Accessible("stopVoice", stop, "Stop voice note. Elapsed " + seconds + (seconds == 1 ? " second" : " seconds"),
                        () => { if (Current()) StopVoice(false); });
                    if (Paired) Accessible("sendVoice", send, "Send voice note", () =>
                    {
                        if (Current() && Paired && draft.Text == words && sheet == Sheet.None) StopVoice(true);
                    });
                }
                if (taking && GUI.Button(stop, GUIContent.none, GUIStyle.none)) StopVoice(false);
                if (Paired && SendButton(send, taking)) StopVoice(true);
            }
            shield.Cover(Event.current, shieldId, panel);
        }
    }
}
#endif
