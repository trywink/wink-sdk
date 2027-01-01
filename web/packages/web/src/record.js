// Recording: first the zone (or the whole screen); the bar folds into the mark, that says
// «● Recording 0:12» and opens the bar to draw or to stop; stopping opens the card with the recording, to say what to do.
import { renderBar } from "./bar-view.js";
import { captureContext, viewNow } from "./capture.js";
import { attach } from "./card.js";
import { c } from "./config.js";
import { opt, overpill, pill } from "./dom.js";
import { policy } from "./limits.js";
import { foldBar } from "./mark.js";
import { speechOf } from "./media-recorder.js";
import { recordingError, showNotice } from "./notice.js";
import { PageRecording } from "./record-page.js";
import { recordShared } from "./record-screen.js";
import { handles, update } from "./render.js";
import { releaseTracks } from "./share.js";
import { L } from "./text.js";
import { remaining } from "./time.js";
import { hiddenNow } from "./visibility.js";
import { backFrom, cardFor, editFor, forgetTool, frame, offersVoice, pickZone, showZone, toolFor } from "./zone.js";

// Desktop browsers record the tab; phones' cannot record the screen, so they record the page (the `where` of
// ui/options.json's «record»).
let canRecordScreen;
// What records now, and what is being asked for before it does.
export let recording = null;
export let requestingScreen = null;
let ticking = null;
let deadline = null;

export function escapeScreenRequest() {
  const origin = requestingScreen?.origin;
  cancelScreenRequest();
  if (origin && !recording && c.channel() === origin.channel) backFrom(origin);
}

export function cancelScreenRequest() {
  const request = requestingScreen;
  requestingScreen = null;
  request?.dismissPicker?.();
  request?.cleanup?.();
  releaseTracks(request?.screen, request?.mic);
  if (request) update();
}

// One recording.

// Starts one, of an area of the page or of all of it.
export async function startRecording(area) {
  if (requestingScreen || recording || hiddenNow) return;
  const job = jobFor(area);
  const { ticket, origin } = job;
  requestingScreen = ticket;
  update();
  try {
    if (canRecordScreen) await recordShared(job);
    else await recordAsPage(job);
  } catch {
    ticket.cleanup?.();
    releaseTracks(ticket.screen, ticket.mic);
    if (requestingScreen === ticket) recordingError(true); // without a microphone it records all the same
  } finally {
    const isEnded = requestingScreen === ticket;
    if (isEnded) requestingScreen = null;
    update();
    if (isEnded && !recording && c.channel() === origin.channel) backFrom(origin);
  }
}

// One recording, from the permission to its end: `ticket`, what is asked for; `origin`, where it goes back to; `max`, how
// long it can be; `active`, what records, once it does.
function jobFor(area) {
  const origin = {
    context: captureContext(),
    thread: toolFor,
    edit: editFor,
    card: cardFor,
    channel: toolFor?.ch ?? editFor?.item.ch ?? c.channel(),
  };
  forgetTool();
  const allowed = policy(origin.channel);
  const job = {
    area,
    origin,
    allowed,
    ticket: { origin },
    withMic: offersVoice(origin.channel),
    view: viewNow(),
    max: allowed.videoSeconds * 1000,
    at: () => Math.min(job.max, Math.max(0, Math.round(performance.now() - job.started))) / 1000,
    recordingOf: (kind, duration = Math.max(0.001, job.at())) => ({
      kind,
      duration,
      zone: kind === "page" && area ? roundedZone(area) : undefined,
    }),
  };
  return job;
}

const roundedZone = ({ x, y, width, height }) => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.round(width),
  height: Math.round(height),
});

async function recordAsPage(job) {
  const { ticket, origin } = job;
  const mic = await requestMic(job);
  if (requestingScreen !== ticket || c.channel() !== origin.channel) {
    releaseTracks(mic);
    return;
  }
  job.started = performance.now();
  // A page recording uploads its voice separately. Both declarations must fit the channel policy; a muxed screen movie is
  // video only.
  if (mic) job.max = Math.min(job.max, job.allowed.audioSeconds * 1000);
  const { at, view, recordingOf, started, max } = job;
  const { channel } = origin;
  job.active = new PageRecording({
    at,
    view,
    recordingOf,
    started,
    channel,
    mic,
    max,
    complete: attachment => complete(job, attachment),
  });
  begin(job);
}

// The microphone for a recording, or null without one.
export async function requestMic({ ticket, withMic, origin }) {
  if (!withMic) return null;
  // Refused, the screen is recorded without it, as on iOS. Any other reason is said: nobody chose it.
  try {
    ticket.mic = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    if (requestingScreen === ticket && error?.name !== "NotAllowedError") showNotice(L("Microphone unavailable."));
    return null;
  }
  if (requestingScreen !== ticket || c.channel() !== origin.channel) {
    releaseTracks(ticket.mic);
    return null;
  }
  const mic = (ticket.mic = await speechOf(ticket.mic));
  const isLive = mic.getAudioTracks().some(track => track.readyState !== "ended");
  if (!isLive || !handles("voice", origin.channel)) throw Error("microphone unavailable");
  return mic;
}

// From here it is recording, and says so.
export function begin(job) {
  const { active } = job;
  recording = active;
  active.maxDuration = job.max;
  active.closing = renderBar;
  showZone(job.area, frame, true);
  foldBar();
  const tick = () => {
    if (recording !== active) return;
    renderBar();
    if (!remaining(job.started, job.max) || job.origin.channel !== c.channel()) active.stop();
  };
  ticking = setInterval(tick, 250);
  deadline = setTimeout(tick, Math.max(0, job.started + job.max - performance.now()));
}

// Opens the card with what was recorded, or says that there is nothing.
export function complete(job, attachment, hasShownEnd = false) {
  if (recording !== job.active) return;
  if (attachment && !hasShownEnd && !remaining(job.started, job.max)) {
    // Tracks are stopped. Keep zero visible before switching to review.
    renderBar();
    setTimeout(() => complete(job, attachment, true), 400);
    return;
  }
  recording = null;
  clearInterval(ticking);
  clearTimeout(deadline);
  showZone(null, frame);
  foldBar();
  update();
  if (attachment) attach({ ...attachment, context: job.origin.context }, job.origin);
  else recordingError();
}

export function setUpRecord() {
  canRecordScreen = typeof navigator.mediaDevices?.getDisplayMedia === "function" && typeof window.MediaRecorder === "function";
  opt("record").addEventListener("click", () => {
    if (recording) recording.stop();
    else pickZone(); // a voice note being said goes first (park)
  });
  // One tap stops it, the bar folded or under a panel.
  for (const element of [pill, overpill]) element.addEventListener("click", () => recording?.stop());
}
