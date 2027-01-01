// Capture: the page as seen and the strokes; the host draws the picture.
import { onScreen, strings } from "./api.js";
import { answering, cardSession, compose, composing, editing, inThread, parked, pending, saveDraft } from "./card.js";
import { c } from "./config.js";
import { text } from "./dom.js";
import { stopDrawing, strokes, strokesSVG } from "./draw.js";
import { pageCopy } from "./page-copy.js";
import { nearThings } from "./page-files.js";
import { pagePicture } from "./page-picture.js";
import { cardVoice } from "./panels.js";
import { cancelScreenRequest, recording } from "./record.js";
import { draftOf, sayDrafts } from "./talk.js";
import { keepPicture } from "./thumbnail.js";
import { noteOf, withVoice } from "./voice-note.js";
import { stopVoice } from "./voice.js";
import { capturing, closePicker } from "./zone.js";

// How long what the page has nearby has to be read, in milliseconds.
const READING_TIME = 5000;

// A card can outlive a channel or SPA navigation. The media describes
// the page at acquisition, even if Send is tapped later on another page.
export const captureContext = () => ({
  app: { bundleId: "web:" + location.host, name: document.title, version: "web" },
  metadata: { ...strings(c.front.metadata), ...onScreen },
});

export const viewNow = () => ({
  url: location.href,
  width: innerWidth,
  height: innerHeight,
  scrollX: Math.round(scrollX),
  scrollY: Math.round(scrollY),
  scale: Math.min(3, devicePixelRatio || 1),
  colorScheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
});

// The files of a capture still being read, by their entry, which every copy of the attachment shares.
export const arriving = new Map();

export const arrived = attachment => Promise.all((attachment?.files || []).map(file => arriving.get(file)));
export const stillArriving = attachment => (attachment?.files || []).some(file => arriving.has(file));

// Takes an area, or the whole page with null, for what asked for it.
export function captureArea(area, into = capturing.into) {
  if (capturing) closePicker();
  cancelScreenRequest();
  const view = viewNow();
  if (area) view.zone = wholePixels(area, view);
  const near = nearThings();
  const page = pageCopy(near, view.zone);
  const writePage = () => new Blob(near.fill([page]), { type: "text/html" });
  const file = ["page.html", writePage()];
  const ink = new Blob([strokesSVG(view.width, view.height)], { type: "image/svg+xml" });
  const annotated = !!strokes.length && !recording;
  if (annotated) stopDrawing();
  const shot = {
    annotated,
    kind: "capture",
    files: [file, ["strokes.svg", ink]],
    context: captureContext(),
    view,
    thumb: keepPicture(pagePicture(view)),
  };
  placeCapture(shot, into);
  // What the page has nearby is read with the card already open, and «Send» waits for it.
  const reading = near.read(READING_TIME).then(() => {
    file[1] = writePage();
    arriving.delete(file);
    if (pending?.files?.includes(file)) saveDraft(true);
  });
  arriving.set(file, reading);
}

function wholePixels(area, view) {
  const x = Math.max(0, Math.floor(area.x));
  const y = Math.max(0, Math.floor(area.y));
  const right = Math.min(view.width, Math.ceil(area.x + area.width));
  const bottom = Math.min(view.height, Math.ceil(area.y + area.height));
  return { x, y, width: right - x, height: bottom - y };
}

// What was being written (on the bar, or set aside) stays, the capture replacing what it had attached; the bar
// folds and the card opens as it was.
function placeCapture(shot, into) {
  if (composing && cardVoice()) {
    // Finish reviewing a voice note before replacing its attachment.
    stopVoice(true, true);
  } else if (composing && editing) {
    // One being edited: it replaces what it had.
    compose(shot, { item: editing, words: text.value });
  } else if (into) {
    const draft = draftOf(into);
    const sameCard = composing && inThread === into;
    const words = sameCard ? text.value : sayDrafts[draft] || "";
    const note = sameCard && noteOf(pending);
    sayDrafts[draft] = "";
    compose(note ? withVoice(shot, note) : shot, { thread: into, words, from: shot.annotated ? "chat" : null });
  } else {
    const isCarried = (composing || parked) && !editing && !inThread && cardSession.channel === c.channel();
    const note = isCarried && noteOf(pending);
    const options = isCarried ? { words: text.value, answer: answering } : {};
    compose(note ? withVoice(shot, note) : shot, { ...options, from: shot.annotated ? "chat" : null });
  }
}
