// Recording what the browser shares: this tab, a window or a screen.
import { c } from "./config.js";
import { cropStream } from "./crop-stream.js";
import { StreamRecording, recordableType } from "./media-recorder.js";
import { recordingError } from "./notice.js";
import { begin, cancelScreenRequest, complete, escapeScreenRequest, recording, requestMic, requestingScreen } from "./record.js";
import {
  askToShare,
  forgetShared,
  isWholeScreen,
  keepSharing,
  releaseTracks,
  sayWhich,
  seenAt,
  shared,
  showsThisPage,
  stopSharing,
  windowAt,
} from "./share.js";
import { backFrom } from "./zone.js";

const VIDEO_TYPES = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
// The window can be resized later too, and H.264 in an MP4 keeps one size: what comes after breaks. VP9 follows it, and
// the host makes its MP4.
const RESIZABLE_TYPES = ["video/webm;codecs=vp9,opus", ...VIDEO_TYPES];

// Records what the browser shares, asked for unless it still is.
export async function recordShared(job) {
  const { ticket, origin, area } = job;
  const isWanted = () => requestingScreen === ticket;
  if (shared && seenAt !== windowAt()) {
    await checkStillShown(ticket);
    if (!isWanted()) return;
  }
  const wasAsked = !shared;
  const screen = (ticket.screen = shared ?? (await askToShare(ticket)));
  const track = screen.getVideoTracks()[0];
  const isUsable = () => isWanted() && c.channel() === origin.channel && !!track && track.readyState !== "ended";
  if (wasAsked && !acceptShared(ticket, track, isUsable)) return;

  const canKeep = wasAsked && !area && !ticket.either;
  if (canKeep && (await showsThisPage(ticket))) keepSharing(ticket);
  const selected = area ? await cropStream(ticket, track, area, () => halt(job)) : track;
  if (!isWanted() || !selected || track.readyState === "ended") {
    ticket.cleanup?.();
    releaseTracks(screen);
    return;
  }
  const mic = await requestMic(job);
  const isLive = !!window.CropTarget && selected === track;
  const settling = settleTime({ isLive, isChosen: wasAsked || !!area });
  if (settling && isWanted()) await new Promise(resolve => setTimeout(resolve, settling));
  if (!isUsable()) {
    ticket.cleanup?.();
    releaseTracks(screen, mic);
    return;
  }
  // The microphone can end while the sharing controls leave the picture.
  if (mic && !mic.getAudioTracks().some(track => track.readyState !== "ended")) throw Error("microphone unavailable");
  record(job, new MediaStream([selected, ...(mic ? mic.getAudioTracks() : [])]), { isLive, mic });
}

// What stays shared may be of where this tab was before.
async function checkStillShown(ticket) {
  ticket.screen = shared;
  const isShown = await showsThisPage(ticket);
  if (requestingScreen !== ticket) return;
  if (isShown) keepSharing(ticket);
  else stopSharing();
}

// Whether what was just chosen can be recorded. It is let go when it cannot.
function acceptShared(ticket, track, isUsable) {
  const { screen } = ticket;
  if (!isUsable()) {
    releaseTracks(screen);
    return false;
  }
  const isWhole = isWholeScreen(track);
  if (isWhole) {
    releaseTracks(screen);
    sayWhich();
    return false;
  }
  ticket.either = isWhole === null;
  const end = () => {
    forgetShared(screen);
    if (requestingScreen?.screen === screen) escapeScreenRequest();
    else if (!requestingScreen) recording?.stop();
  };
  track.addEventListener("ended", end, { once: true });
  return true;
}

// What is shared moved under the area. Before the recording has begun, with the browser still asking for the
// microphone, that is said: nobody ended it.
function halt({ active, origin }) {
  if (active) {
    active.stop();
    return;
  }
  cancelScreenRequest();
  recordingError(true);
  if (c.channel() === origin.channel) backFrom(origin);
}

// What Chrome shares changes size as it starts (its sharing bar comes in, a cropped tab is sharpened): recording starts
// with the picture as it stays. Elsewhere, with nothing asked, what to record was chosen this instant: its bar leaves the
// picture first.
function settleTime({ isLive, isChosen }) {
  // Reused window streams can still carry the selection overlay in delayed frames.
  return isLive || !isChosen ? 800 : 0;
}

function record(job, stream, { isLive, mic }) {
  const { ticket, view } = job;
  const release = () => {
    ticket.cleanup?.();
    releaseTracks(ticket.screen, mic);
  };
  job.active = new StreamRecording(stream, {
    type: recordableType(isLive ? RESIZABLE_TYPES : VIDEO_TYPES),
    span: job.max,
    slice: 1000,
    maxBytes: job.allowed.video,
    complete(blob, duration) {
      release();
      if (!blob) {
        complete(job, null);
        return;
      }
      const name = blob.type === "video/mp4" ? "video.mp4" : "video.webm";
      complete(job, { kind: "video", view, recording: job.recordingOf("screen", duration), dur: duration, files: [[name, blob]] });
    },
  });
  job.active.afterStop = release;
  for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => job.active.stop(), { once: true });
  job.started = job.active.started;
  begin(job);
}
