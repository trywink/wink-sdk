// How the card looks: its header, what is attached, the note being said, and what can be done.
import { answering, cardBlocked, cardLimit, cardSession, composing, editing, inThread, leaving, pending, sending } from "./card.js";
import { c } from "./config.js";
import { $, card, opt, text } from "./dom.js";
import { icon } from "./icons.js";
import { countText } from "./limits.js";
import { receiptOf } from "./list.js";
import { cardVoice } from "./panels.js";
import { recording, requestingScreen } from "./record.js";
import { fileBudget, fileBudgetNotice, localDate } from "./refusals.js";
import { face, handles } from "./render.js";
import { headThumb } from "./row-thumb.js";
import { kindOf, titleOf } from "./row-words.js";
import { cannotReply, lost, unavailable } from "./signals.js";
import { L } from "./text.js";
import { pictureOf } from "./thumbnail.js";
import { micOK, renderVoiceAction, voice } from "./voice.js";
import { noteOf } from "./voice-note.js";

// Draws the card as it stands.
export function renderCard() {
  card.classList.toggle("shown", composing && !leaving);
  drawThread();
  if (!composing) return;
  drawHeader();
  drawAnswered();
  const media = shownMedia();
  drawMedia(media);
  const isSaying = cardVoice();
  drawVoice(isSaying);
  drawLimit();
  drawFoot(isSaying, !!media);
}

// For a task's thread: «In: <task>» where the question goes, under the header (beside the title a phone had no room left
// for it).
function drawThread() {
  const chip = $(".compose .chip");
  chip.hidden = !inThread || !composing;
  $(".compose .ask.what").hidden = !chip.hidden;
  if (!inThread) return;
  chip.textContent = L("In: %@", titleOf(inThread));
  chip.title = chip.textContent;
}

// The header's words and icon, as iOS: Draw's when editing, the arrow answering, the ring for a recording, the camera.
function drawHeader() {
  const kind = pending?.kind;
  let title = L("New instruction");
  if (editing) title = L("Edit instruction");
  else if (kind === "capture") title = L("Capture ready");
  else if (kind === "video") title = L("Recording ready");
  else if (kind === "voice") title = L("Voice note");
  $(".compose h2").textContent = title;

  let glyph = pending ? "capture" : "chat";
  if (editing) glyph = "draw";
  else if (answering) glyph = "reply";
  else if (kind === "video") glyph = "record";
  else if (kind === "voice") glyph = "voice";
  face($(".compose .hic"), glyph, icon(glyph));
}

function drawAnswered() {
  const box = $(".answering");
  box.hidden = !answering;
  if (!answering) return;
  const receipt = receiptOf(answering);
  box.querySelector(".ask").textContent = L("Answering %@", receipt?.by || c.agentName(cardSession.channel));
  box.querySelector("blockquote").textContent = receipt?.reply || answering.text;
}

// What goes with it: the capture or recording just made, or what the one being edited carries.
function shownMedia() {
  if (pending) return { media: pending.kind, dur: pending.dur, thumb: pending.thumb };
  return editing?.media && editing.media !== "text" ? editing : null;
}

// What goes with it and its voice note, beside the ✕.
function drawMedia(media) {
  const picture = $(".compose .hthumb");
  picture.hidden = !media;
  if (media) {
    const key = media.media + ":" + (media.thumb || "") + (pictureOf(media.thumb) ? "" : "-");
    drawThumb(picture, key, media, kindOf(media));
  }
  const hasNote = pending?.kind !== "voice" && noteOf(pending);
  const note = $(".compose .hthumb.note");
  note.hidden = !hasNote;
  if (hasNote) drawThumb(note, "voice", { media: "voice" }, L("Voice note"));
}

function drawThumb(button, key, media, name) {
  face(button, key, headThumb(media));
  button.title = L("View") + " · " + name;
  button.setAttribute("aria-label", button.title);
}

// The note takes the place of the field until sent, discarded or timed out.
function drawVoice(isSaying) {
  const mic = opt("voice");
  mic.hidden = !canAddVoice();
  face(mic, "mic", icon("voice", 20));
  mic.title = L("Record a voice note");
  mic.setAttribute("aria-label", mic.title);
  $(".voicebig .ask").textContent = isSaying && voice.capture.ending ? L("Saving recording…") : L("Voice note");
  $(".compose .words").hidden = isSaying;
  $(".voicebig").hidden = !isSaying;
}

// Keep at most one separate voice file, including the mic on a page recording.
function canAddVoice() {
  const isRecording = !!recording || !!requestingScreen || !!voice;
  const hasVoiceFile = (pending?.files || []).some(([name]) => /^voice\./.test(name));
  return micOK && handles("voice", cardSession.channel) && !isRecording && !editing && !cardBlocked() && !hasVoiceFile;
}

function drawLimit() {
  const limit = $(".compose .limit");
  limit.hidden = !cardBlocked();
  if (cardLimit?.error) limit.textContent = cardLimit.error;
  else if (!limit.hidden) limit.textContent = limitWords(cardLimit);
}

function limitWords({ cap, notBefore }) {
  const date = localDate(notBefore);
  if (fileBudget({ cap })) return fileBudgetNotice() + " · " + date;
  if (cap === "day") return L("Daily send limit · available %@", date);
  if (cap === "month") return L("Monthly send limit · available %@", date);
  if (cap === "recordings") return L("Recording limit · available %@", date);
  return L("Send limit · available %@", date);
}

// «Send» and «Discard», or the way to the connections when nothing can be sent.
function drawFoot(isSaying, hasMedia) {
  const sendButton = opt("send");
  const discard = opt("discard");
  const help = opt("send-help");
  const foot = card.querySelector(".foot");
  const isBlocked = inThread ? cannotReply(inThread.ch) : unavailable(cardSession.channel);
  const isLost = isBlocked && lost(cardSession.channel);
  const isTooLong = countText(text, isSaying);
  const isEmpty = !hasMedia && !text.value.trim(); // something attached goes even with no text
  sendButton.querySelector("span").textContent = L("Send"); // just «Send», whoever the agent
  opt("voice").disabled = isTooLong;
  sendButton.disabled = isTooLong || sending || !!cardBlocked() || isEmpty || isBlocked;
  sendButton.hidden = isSaying || isLost;
  discard.hidden = isSaying || !!editing;
  discard.disabled = sending;
  const picture = $(".compose .hthumb");
  if (editing && isLost) {
    if (help.nextElementSibling !== picture) picture.before(help);
  } else if (help.parentElement !== foot) sendButton.after(help);
  foot.hidden = !!editing && isLost;
  help.hidden = isSaying || !isLost;
  renderVoiceAction("voice-send", isSaying, isLost);
}
