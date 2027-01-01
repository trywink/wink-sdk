// Voice note. Send is explicit. At the deadline the note stays in its composer.
import { captureContext } from "./capture.js";
import {
  answering,
  attachToCard,
  cardBlocked,
  cardSession,
  composing,
  editing,
  finishComposing,
  inThread,
  keepHidden,
  park,
  pending,
  saveDraft,
  sending,
  stopLeaving,
  typeHere,
} from "./card.js";
import { submit } from "./card-submit.js";
import { c } from "./config.js";
import { $, opt, root, sayBox, text, wave } from "./dom.js";
import { policy, textLeft } from "./limits.js";
import { StreamRecording, recordableType, resumeCapture, speechOf } from "./media-recorder.js";
import { recordingError } from "./notice.js";
import { recording, requestingScreen } from "./record.js";
import { handles, render, update } from "./render.js";
import { releaseTracks } from "./share.js";
import { cannotReply, unavailable } from "./signals.js";
import { draftOf, replying, say, sayDrafts, readyToWrite, sayNotes, sayingTo } from "./talk.js";
import { L, clock } from "./text.js";
import { elapsedSeconds, remaining } from "./time.js";
import { hiddenNow } from "./visibility.js";
import { voiceFile, withVoice } from "./voice-note.js";
import { drawWave } from "./voice-wave.js";

const VOICE_TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];
// How many samples a level is read from.
const SAMPLES = 512;

// Browsers only give the microphone to https pages and localhost (not to a page over the LAN's plain http).
export let micOK;
export let voice = null;
export let voiceRequest = null;
export function cancelVoiceRequest() {
  const request = voiceRequest;
  voiceRequest = null;
  releaseTracks(request?.mic);
  request?.audio?.close().catch(() => {});
}

// Starts one, for the card or for the conversation that is open ("talk").
export async function startVoice(target = "card") {
  const isTalk = target === "talk";
  const session = cardSession;
  const thread = isTalk ? replying : inThread;
  const channel = thread?.ch ?? session.channel;
  const isElsewhere = () => hiddenNow || recording || requestingScreen || voice;
  const canStart = isTalk
    ? replying && !sayingTo(replying) && !sayNotes.has(draftOf(replying))
    : composing && !editing && !sending && !cardBlocked();
  if (isElsewhere() || voiceRequest || !handles("voice", channel) || !canStart) return;

  const audio = newAudioContext();
  const ticket = (voiceRequest = { audio, context: captureContext(), thread });
  let mic, stream;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (voiceRequest !== ticket) {
      releaseTracks(mic);
      return;
    }
    ticket.mic = mic;
    stream = await speechOf(mic);
  } catch {
    if (voiceRequest === ticket) {
      cancelVoiceRequest();
      recordingError(true);
    }
    return;
  }
  const isPlaceOpen = isTalk ? replying === ticket.thread : composing;
  const isStillWanted = voiceRequest === ticket && session === cardSession && c.channel() === channel;
  if (!isStillWanted || isElsewhere() || !isPlaceOpen) {
    if (voiceRequest === ticket) cancelVoiceRequest();
    releaseTracks(stream);
    return;
  }
  voiceRequest = null;
  const take = takeFor({ session, channel, target, thread: ticket.thread, audio, context: ticket.context });
  take.analyser = analyserOf(audio, stream);
  if (!capture(take, stream)) return;
  voice = take;
  // Either the microphone or its resampled output can end without a recorder stop event.
  const tracks = new Set([...mic.getAudioTracks(), ...stream.getAudioTracks()]);
  for (const track of tracks) track.addEventListener("ended", () => take.capture.stop(), { once: true });
  take.timer = setInterval(listener(take), 120);
  take.time.textContent = clock(0);
  update();
  focusStop(isTalk);
  requestAnimationFrame(() => drawWave(take));
}

// The levels are optional.
function newAudioContext() {
  const Context = window.AudioContext || window.webkitAudioContext;
  try {
    return Context ? new Context() : null;
  } catch {
    return null;
  }
}

function analyserOf(audio, stream) {
  if (!audio) return null;
  try {
    const analyser = audio.createAnalyser();
    analyser.fftSize = SAMPLES;
    audio.createMediaStreamSource(stream).connect(analyser);
    resumeCapture(audio).catch(() => {});
    return analyser;
  } catch {
    return null;
  }
}

// One voice note being said: where it goes, what is heard and drawn of it, and how it ended.
function takeFor({ session, channel, target, thread, audio, context }) {
  const isTalk = target === "talk";
  return {
    session,
    channel,
    maxDuration: policy(channel).audioSeconds * 1000,
    context,
    audio,
    analyser: null,
    bars: [],
    peak: 0,
    ended: null,
    keep: true,
    timer: 0,
    target,
    thread,
    wave: isTalk ? $(".tvoice .wave") : wave,
    time: isTalk ? $(".tvoice .time") : $(".time"),
  };
}

// Records it. False when this browser cannot, once it is said.
function capture(take, stream) {
  const { channel, maxDuration } = take;
  try {
    if (!stream.getAudioTracks().some(track => track.readyState === "live")) throw Error("Microphone unavailable");
    take.time.parentElement.querySelector(".maximum").textContent = L("Maximum %@", clock(maxDuration / 1000));
    take.capture = new StreamRecording(stream, {
      type: recordableType(VOICE_TYPES),
      span: maxDuration,
      slice: 500,
      maxBytes: policy(channel).audio,
      complete: (blob, duration) => voiceStopped(take, blob, duration),
    });
  } catch {
    releaseTracks(stream);
    take.audio?.close().catch(() => {});
    recordingError(true);
    return false;
  }
  take.started = take.capture.started;
  take.capture.closing = () => {
    if (voice !== take) return;
    if (take.ended == null) {
      take.draft = voiceDraft(take);
      take.ended = performance.now();
      take.review = true;
    }
    clearInterval(take.timer);
    showTime(take);
    render();
  };
  return true;
}

function showTime({ time, started, maxDuration }) {
  time.textContent = clock(elapsedSeconds(started, maxDuration));
}

// Gives what hears the level, draws it and ends the note on its time.
function listener(take) {
  const samples = new Uint8Array(SAMPLES);
  return () => {
    // A bar stands for a quarter of a second: its loudest moment.
    take.peak = Math.max(take.peak, levelOf(take.analyser, samples));
    const dueBars = Math.floor(Math.min(take.maxDuration, performance.now() - take.started) / 250);
    while (take.bars.length < dueBars) {
      take.bars.push(take.peak);
      take.peak = 0;
    }
    drawWave(take);
    showTime(take);
    if (elapsedSeconds(take.started, take.maxDuration) >= take.maxDuration / 1000 && voice === take) stopVoice(true, true);
  };
}

function levelOf(analyser, samples) {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(samples);
  const power = samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length;
  return Math.min(1, Math.sqrt(power) * 5);
}

// Return stops it for review.
function focusStop(isTalk) {
  const focused = root.activeElement;
  const wasHere = focused === (isTalk ? sayBox : text) || focused === opt(isTalk ? "talk-voice" : "voice");
  if (!focused || wasHere) opt(isTalk ? "talk-voice-stop" : "voice-stop").focus({ preventScroll: true });
}

// Freeze the destination and the data before asking for the final chunk.
// The user can still discard while the browser is finalizing the note.
function voiceDraft(take) {
  return {
    words: take.target === "talk" ? (replying === take.thread ? sayBox.value : sayDrafts[draftOf(take.thread)] || "") : text.value,
    pending: take.target === "talk" ? null : pending,
    answering,
    thread: take.thread,
    context: take.context,
  };
}

export function stopVoice(keep, review = false) {
  const take = voice;
  if (!take) return;
  if (!keep) {
    take.keep = false;
    voice = null;
  }
  if (take.ended != null) return;
  take.draft = voiceDraft(take);
  take.ended = performance.now();
  take.review = review || take.ended - take.started >= take.maxDuration || take.capture.ending;
  if (take.review) showTime(take);
  clearInterval(take.timer);
  take.capture.stop();
  render();
}

export function leaveNote() {
  voice.target = "talk";
  voice = null;
}

// The browser has it, or lost it: it stays where it was being said, or goes.
function voiceStopped(take, blob, duration, hasShownEnd = false) {
  if (voice === take && blob && !hasShownEnd && take.review && !remaining(take.started, take.maxDuration)) {
    showTime(take);
    setTimeout(() => voiceStopped(take, blob, duration, true), 400);
    return;
  }
  clearInterval(take.timer);
  take.audio?.close().catch(() => {});
  if (voice === take) voice = null;
  const isTalk = take.target === "talk";
  if (!take.keep || (!isTalk && take.session !== cardSession)) {
    update();
    return;
  }
  if (!blob) {
    recordingError();
    if (!isTalk && stopLeaving()) park();
    update();
    return;
  }
  const note = { ...(take.draft || voiceDraft(take)), file: [voiceFile(blob.type), blob], seconds: duration };
  if (isTalk) leaveInTalk(take, note);
  else if (take.review || take.ended == null || !canGo(take, note)) leaveInCard(take, note);
  else submit(note);
}

const blocked = take => (take?.thread ? cannotReply(take.channel) : unavailable(take?.channel));
const canGo = (take, { words }) => !blocked(take) && textLeft(words) >= 0;

// In a conversation it stays there, open or closed; «Send» while speaking sends it with the words.
function leaveInTalk(take, note) {
  const { thread } = take;
  const key = draftOf(thread);
  sayNotes.set(key, { file: note.file, seconds: note.seconds, context: note.context });
  update();
  if (take.ended != null && !take.review && canGo(take, note)) say({ root: thread });
  else if (replying && draftOf(replying) === key && !hiddenNow) readyToWrite();
}

function leaveInCard(take, note) {
  const { thread, channel } = take;
  if (!remaining(take.started, take.maxDuration)) showTime(take);
  const attachment = withVoice(note.pending, note);
  const isLeaving = stopLeaving();
  if (isLeaving && thread && !take.session.drawingKey) {
    if (inThread === thread) finishComposing();
    sayDrafts[draftOf(thread)] = "";
    keepHidden(attachment, { thread, words: note.words, channel });
    update();
    return;
  }
  attachToCard(attachment);
  saveDraft(true);
  if (isLeaving) park();
  update();
  if (!isLeaving) typeHere(); // once the field is back: a hidden one takes no focus
}

export function renderVoiceAction(id, active, blocked) {
  const stop = opt(id.replace("-send", "-stop"));
  stop.hidden = !active;
  stop.disabled = !!voice?.capture.ending;
  opt(id).hidden = !active || !!blocked;
}

export function setUpVoice() {
  micOK = !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  for (const id of ["voice-stop", "talk-voice-stop"]) {
    opt(id).setAttribute("aria-label", L("Stop recording"));
    opt(id).title = L("Stop recording");
    opt(id).onclick = () => stopVoice(true, true);
  }
  opt("voice-send").querySelector("span").textContent = L("Send");
  opt("voice-send").addEventListener("click", () => stopVoice(true, blocked(voice)));
  root.addEventListener(
    "click",
    event => {
      if (voice?.ended == null && !recording?.ending) return;
      const option = event.target.closest?.("[data-option]")?.dataset.option;
      if (voice && ["discard", "close-card", "close-reply"].includes(option)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}
