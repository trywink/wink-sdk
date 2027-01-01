// The voice note in what goes with a card: put in, and taken out again.
import { store } from "./store.js";

// A voice's file name from what the browser recorded.
export const voiceFile = mime => (/mp4|aac|m4a/.test(mime) ? "voice.m4a" : /ogg/.test(mime) ? "voice.ogg" : "voice.webm");
export function withVoice(attachment, note) {
  return attachment
    ? { ...attachment, files: attachment.files.concat([note.file]), voiceDur: note.seconds }
    : { kind: "voice", files: [note.file], dur: note.seconds, context: note.context };
}

export const voiceFileOf = attachment =>
  (attachment?.files || [])
    .slice()
    .reverse()
    .find(([name]) => /^voice\./.test(name));
// The note `withVoice` put in, on its own again.
export function noteOf(attachment) {
  const file = attachment && (attachment.kind === "voice" || attachment.voiceDur) && voiceFileOf(attachment);
  return file ? { file, seconds: attachment.kind === "voice" ? attachment.dur : attachment.voiceDur, context: attachment.context } : null;
}

// What takes the place of a waiting one's capture or recording leaves the voice note said with it. The sound of a
// recording is the recording's, and goes with it.
export async function keepingVoice(attachment, item) {
  const spoken = item.voiceDur ?? (item.media === "voice" ? item.dur : null);
  if (spoken == null || voiceFileOf(attachment)) return attachment;
  // Another tab can renew the task while this edit still has its previous ID.
  let kept = await store.get(item.id);
  const seen = new Set([item.id]);
  while (kept?.moved && !seen.has(kept.moved)) {
    seen.add(kept.moved);
    kept = await store.get(kept.moved);
  }
  const file = voiceFileOf(kept);
  return file ? withVoice(attachment, { file, seconds: spoken }) : null;
}
