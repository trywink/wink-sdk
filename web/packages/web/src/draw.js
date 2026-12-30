// Drawing: pink strokes stay on screen until erased; they only catch the pointer while drawing. «Draw»
// folds the bar into the mark, the page free to draw; opening the bar again ends it (the strokes stay, «Erase
// strokes» on); stopping from the open bar leaves it open. While a stroke is drawn the mark fades away, back when
// it ends.
import { layout } from "./dock-layout.js";
import { canvas, ctx, dock, opt } from "./dom.js";
import { foldBar } from "./mark.js";
import { closePanels } from "./panels.js";
import { recording } from "./record.js";
import { render, update } from "./render.js";
import { ACCENT, INK_WIDTH } from "./theme.js";

export let drawing = false;
// Each one, its points: [x, y] and, while a recording goes on, when.
export let strokes = [];
export let current = null;
// The conversation that Draw was tapped in.
export let drawFor = null;

// Draw for a conversation, which the mark then goes back to; null: for none.
export function drawFrom(thread) {
  drawFor = thread;
  if (thread) drawing = true;
}

export function clearDrawing() {
  strokes = [];
  endStroke();
  paint();
  drawFor = null;
  drawing = false;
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
  const paths = strokes.map(stroke => `<path d="${stroke.map(written).join("")}"/>`).join("");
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

// Strokes go only with a send (all of them) or «Erase strokes», and only then does Draw turn off by itself:
// opening Chat, Capture, Record or the queue, or the bar again, leaves both as they are.
function toggleDrawing() {
  drawing = !drawing;
  if (drawing) {
    foldBar();
    closePanels();
  }
  update();
}

// Clears them and folds the bar (and a panel on it) into the mark; drawing is over.
function erase() {
  clearDrawing();
  foldBar();
  closePanels();
  update();
}

export function setUpDraw() {
  canvas.addEventListener("pointerdown", startStroke);
  canvas.addEventListener("pointermove", continueStroke);
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
  opt("draw").addEventListener("click", toggleDrawing);
  opt("erase").addEventListener("click", erase);
  sizeCanvas();
  layout();
}
