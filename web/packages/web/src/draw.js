// The pencil catches the pointer only while drawing. The mini bar fades while a stroke is in progress.
import { composing, editing, inThread, putAwayMedia, sending } from "./card.js";
import { c } from "./config.js";
import { layout } from "./dock-layout.js";
import { canvas, ctx, dock, opt } from "./dom.js";
import { foldBar } from "./mark.js";
import { closePanels } from "./panels.js";
import { recording } from "./record.js";
import { render, update } from "./render.js";
import { replying } from "./talk.js";
import { stopVoice, voice } from "./voice.js";
import { ACCENT, INK_WIDTH } from "./theme.js";

export let drawing = false;
// Each one, its points: [x, y] and, while a recording goes on, when.
export let strokes = [];
export let current = null;
// The conversation that Draw was tapped in.
export let drawFor = null;

// Draw for a conversation, which the mark then goes back to; null: for none.
let drawingChannel;
let previousThread = null;
export let returnsToThread = false;

export function ownsInk(thread) {
  return (
    !strokes.length || ((!drawingChannel || drawingChannel === c.channel()) && drawFor?.id === thread?.id && drawFor?.ch === thread?.ch)
  );
}

export function drawFrom(thread, returns = true) {
  drawFor = thread;
  drawingChannel = c.channel();
  previousThread = null;
  returnsToThread = returns && !!thread;
  drawing = true;
}

export function stopDrawing() {
  drawing = returnsToThread = false;
  endStroke();
  if (!strokes.length) drawFor = null;
}

export function rememberThread(thread) {
  previousThread = thread;
}

export function moveDrawing(task, replacement) {
  const same = owner => owner?.id === task.id && owner.ch === task.ch;
  if (same(drawFor)) drawFor = replacement;
  if (same(previousThread)) previousThread = replacement;
}

export function clearDrawing() {
  strokes = [];
  endStroke();
  paint();
  drawFor = null;
  previousThread = drawingChannel = null;
  drawing = returnsToThread = false;
}

// Painting.

export function sizeCanvas() {
  const scale = devicePixelRatio || 1;
  // On mobile, 100vh can include the address bar. Match the CSS box to the pointer and bitmap coordinates.
  canvas.style.width = innerWidth + "px";
  canvas.style.height = innerHeight + "px";
  canvas.width = Math.round(innerWidth * scale);
  canvas.height = Math.round(innerHeight * scale);
  paint();
}

function paint() {
  const scale = devicePixelRatio || 1;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = INK_WIDTH;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of strokes) paintStroke(stroke);
}

function paintStroke(stroke) {
  const [[firstX, firstY], ...others] = stroke;
  ctx.beginPath();
  ctx.moveTo(firstX, firstY);
  for (const [x, y] of others) ctx.lineTo(x, y);
  if (!others.length) ctx.lineTo(firstX + 0.1, firstY); // a dot
  ctx.stroke();
}

export function strokesSVG(width, height) {
  const written = ([x, y], index) => (index ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
  const paths = strokes
    .map(stroke => (stroke.length === 1 ? [stroke[0], [stroke[0][0] + 0.1, stroke[0][1]]] : stroke))
    .map(stroke => `<path d="${stroke.map(written).join("")}"/>`)
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<g fill="none" stroke="${ACCENT}" stroke-width="${INK_WIDTH}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`
  );
}

// Drawing.

const pointOf = ({ clientX, clientY }) => (recording?.at ? [clientX, clientY, recording.at()] : [clientX, clientY]);

function startStroke(event) {
  if (!drawing || recording?.expired?.()) return;
  canvas.setPointerCapture(event.pointerId);
  current = [pointOf(event)];
  strokes.push(current);
  paint();
  dock.classList.add("inking");
  if (strokes.length === 1) render(); // the eraser wakes up
}

function continueStroke(event) {
  if (!current || recording?.expired?.()) return;
  current.push(pointOf(event));
  paint();
}

function endStroke() {
  current = null;
  dock.classList.remove("inking");
}

// Turning off the pencil leaves the strokes and their destination available to Chat.
function toggleDrawing() {
  if (sending || editing) return;
  if (voice) return stopVoice(true, true);
  if (drawing) stopDrawing();
  else {
    const owner = composing ? inThread : (replying ?? drawFor ?? previousThread);
    if (!ownsInk(owner)) return;
    if (!recording) putAwayMedia(owner, false);
    const returns = !!replying;
    foldBar();
    closePanels();
    drawFrom(owner, returns);
  }
  update();
}

// Clears them and folds the bar (and a panel on it) into the mark; drawing is over.
function erase() {
  if ((replying || composing) && !ownsInk(replying ?? inThread)) return;
  clearDrawing();
  foldBar();
  closePanels();
  update();
}

// A quarter turn changes the screen layout. Resizing a window, showing the keyboard
// or turning the device upside down must leave the strokes in place.
function watchRotation() {
  const angle = () => screen.orientation?.angle ?? window.orientation;
  let previous = angle();
  const turned = () => {
    const next = angle();
    const quarterTurn = Math.abs(next - previous) % 180 === 90;
    previous = next;
    if (quarterTurn && strokes.length) erase();
  };
  if (screen.orientation?.addEventListener) screen.orientation.addEventListener("change", turned);
  else window.addEventListener("orientationchange", turned);
}

export function setUpDraw() {
  watchRotation();
  canvas.addEventListener("pointerdown", startStroke);
  canvas.addEventListener("pointermove", continueStroke);
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
  opt("draw").addEventListener("click", toggleDrawing);
  opt("erase").addEventListener("click", erase);
  sizeCanvas();
  layout();
}
