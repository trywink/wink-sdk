// The viewer: a capture, a recording or a voice note, whole.
import { arrived } from "./capture.js";
import { editing, pending } from "./card.js";
import { $, opt, root } from "./dom.js";
import { panelBox } from "./focus.js";
import { previewPage } from "./page-preview.js";
import { kindOf } from "./row-words.js";
import { store } from "./store.js";
import { draftOf, replying, sayNotes } from "./talk.js";
import { L, esc } from "./text.js";
import { messagesOf } from "./threads.js";
import { resetLook, setUpGestures, takeSwept } from "./viewer-gestures.js";
import { noteOf, withVoice } from "./voice-note.js";

export let viewer;
// What is being shown, to end it.
export let viewing = null;
// What opened it, to go back to.
let viewedFrom = null;

export function canPreview(item) {
  return !item.outside && ["capture", "video", "voice"].includes(item.media);
}

export function previewButton(item, content) {
  if (!canPreview(item)) return content;
  const label = esc(L("View") + " · " + kindOf(item));
  return `<button class="thumbbtn" data-option="view-attachment" data-preview="${esc(item.id)}" aria-label="${label}"
    title="${esc(L("View"))}">${content}</button>`;
}

// Shows what an instruction has, or what a card is about to send (`draft`).
export async function openViewer(item, draft = null) {
  closeViewer();
  viewedFrom = root.activeElement;
  viewing = new AbortController();
  const { signal } = viewing;
  const box = viewer.querySelector(".vmedia");
  try {
    const kept = draft || (await store.get(item.id));
    await arrived(kept);
    if (signal.aborted) return;
    await showFiles(box, item, { files: kept?.files || [], source: draft || kept?.manifest, signal });
    if (signal.aborted) return;
    if (!box.childElementCount) throw Error("nothing to show");
  } catch {
    if (signal.aborted) return;
    // Sent from here long ago, or cleared by the browser.
    const words = document.createElement("p");
    words.textContent = L("File unavailable");
    box.replaceChildren(words);
  }
  viewer.setAttribute("aria-label", kindOf(item));
  viewer.hidden = false;
  opt("close-attachment").focus({ preventScroll: true });
}

async function showFiles(box, item, { files, source, signal }) {
  const isPage = files.some(([name]) => name === "page.html" || name === "timeline.json");
  let playedName;
  if (isPage) {
    const view = source?.view;
    playedName = await previewPage(box, files, { view, signal, zone: source?.recording?.zone || view?.zone });
    if (signal.aborted) return;
  }
  for (const [name, blob] of files) {
    const tag = tagOf(name, blob);
    const isShown = name !== playedName && tag && (tag === "audio" || !isPage);
    if (isShown) box.appendChild(mediaElement(tag, blob, kindOf(item), signal));
  }
}

function tagOf(name, { type }) {
  if (type.startsWith("audio/") || /^voice\.|\.(m4a|ogg|mp3|wav)$/i.test(name)) return "audio";
  if (type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(name)) return "video";
  if (type.startsWith("image/") || /\.(png|jpe?g|heic|gif|webp)$/i.test(name)) return "img";
  return null;
}

function mediaElement(tag, blob, name, signal) {
  const element = document.createElement(tag);
  const isPicture = tag === "img";
  const url = URL.createObjectURL(blob);
  function release() {
    if (!isPicture) element.pause();
    element.removeAttribute("src");
    if (!isPicture) element.load();
    URL.revokeObjectURL(url);
  }
  signal.addEventListener("abort", release, { once: true });
  if (isPicture) element.alt = name;
  else {
    element.controls = true;
    element.playsInline = true;
  }
  element.src = url;
  return element;
}

export function closeViewer() {
  if (!viewing) return;
  viewing.abort();
  viewing = null;
  resetLook();
  const back = viewer.contains(root.activeElement) && viewedFrom;
  viewer.hidden = true;
  viewer.querySelector(".vmedia").replaceChildren();
  if (!back) return;
  if (back.isConnected) back.focus({ preventScroll: true });
  else panelBox()?.focus({ preventScroll: true });
}

// What opens it.

function viewNote(note) {
  if (note) openViewer({ media: "voice", dur: note.seconds }, withVoice(null, note));
}

function viewCard() {
  if (!pending) {
    if (editing) openViewer(editing);
    return;
  }
  // The note has a button of its own.
  const note = pending.kind !== "voice" && noteOf(pending);
  const shown = note ? { ...pending, files: pending.files.filter(file => file !== note.file) } : pending;
  openViewer({ media: pending.kind, dur: pending.dur }, shown);
}

function viewMessage(event) {
  const button = event.target.closest('[data-option="view-attachment"]');
  if (!button || !replying) return;
  event.stopPropagation();
  const item = [replying, ...messagesOf(replying)].find(message => message.id === button.dataset.preview);
  if (item) openViewer(item);
}

export function setUpViewer() {
  viewer = $(".viewer");
  setUpGestures();
  $(".compose .hthumb").addEventListener("click", viewCard);
  $(".compose .hthumb.note").addEventListener("click", () => viewNote(noteOf(pending)));
  opt("talk-voice-preview").addEventListener("click", () => {
    if (replying) viewNote(sayNotes.get(draftOf(replying)));
  });
  $(".tl").addEventListener("click", viewMessage);
  opt("close-attachment").addEventListener("click", event => {
    event.stopPropagation();
    closeViewer();
  });
  viewer.addEventListener("click", event => {
    event.stopPropagation();
    if (takeSwept()) return;
    const isBehind = event.target === viewer || event.target === viewer.querySelector(".vmedia");
    if (isBehind) closeViewer();
  });
}
