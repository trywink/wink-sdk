// A capture's thumbnail. The capture is the page's own code, not a picture, so one is drawn here: what fills each box, its
// images and icons, and its words, the small ones as lines. What is typed in a field is not in the capture, and not here
// either.
import { strokes } from "./draw.js";
import { ACCENT, INK_WIDTH } from "./theme.js";

// Twice the size it is shown at.
const SIDE = 112;
// A page as long as one likes takes no longer than this many pieces.
const PIECES = 5000;
// Words smaller than this in the picture are drawn as lines.
const READABLE = 5;
const IMAGES = /^(img|video|canvas)$/;
// What they hold is not drawn as the page's.
const CLOSED = /^(img|video|canvas|svg|iframe|object|embed|select|textarea|script|style|noscript|template)$/;

// The picture, as an address of its own, or null where it cannot be drawn. `view` is what the capture says of the page.
export function pagePicture(view) {
  try {
    return new PagePicture(view).draw();
  } catch {
    return null;
  }
}

function newContext(size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return canvas.getContext("2d", { willReadFrequently: true });
}

class PagePicture {
  #context = newContext(SIDE);
  // Where an image is tried first, not to spoil the picture.
  #probe = newContext(1);
  #left = PIECES;
  // What goes over the rest.
  #later = [];

  constructor(view) {
    this.view = view;
    const area = view.zone || { x: 0, y: 0, width: view.width, height: view.height };
    this.scale = SIDE / Math.min(area.width, area.height);
    // The square of the page that shows in it: the middle, as the iPhone's.
    this.side = SIDE / this.scale;
    this.x = area.x + (area.width - this.side) / 2;
    this.y = area.y + (area.height - this.side) / 2;
  }

  draw() {
    this.#drawBackground();
    this.#context.scale(this.scale, this.scale);
    this.#context.translate(-this.x, -this.y);
    this.#visit(document.documentElement, 1);
    this.#later.sort((a, b) => a.level - b.level);
    // What is over these is added as it goes.
    for (const { element, alpha } of this.#later) this.#visit(element, alpha, true);
    this.#drawStrokes();
    return this.#context.canvas.toDataURL("image/jpeg", 0.8);
  }

  #drawBackground() {
    const isDark = this.view.colorScheme === "dark" && /dark/.test(getComputedStyle(document.documentElement).colorScheme);
    this.#context.fillStyle = isDark ? "#121212" : "#fff";
    this.#context.fillRect(0, 0, SIDE, SIDE);
    if (!document.body) return;
    // The body's fills the window.
    this.#fillWith(getComputedStyle(document.body).backgroundColor);
    this.#context.fillRect(0, 0, SIDE, SIDE);
  }

  #drawStrokes() {
    const context = this.#context;
    context.globalAlpha = 1;
    context.strokeStyle = ACCENT;
    context.lineCap = context.lineJoin = "round";
    context.lineWidth = Math.max(INK_WIDTH, 3 / this.scale);
    for (const stroke of strokes) {
      context.beginPath();
      for (const [x, y] of stroke) context.lineTo(x, y);
      if (stroke.length === 1) context.lineTo(stroke[0][0] + 0.1, stroke[0][1]);
      context.stroke();
    }
  }

  // Whether a box shows in the square.
  #shows({ left, right, top, bottom }) {
    return right > this.x && left < this.x + this.side && bottom > this.y && top < this.y + this.side;
  }

  // A colour that the canvas does not know draws nothing.
  #fillWith(colour) {
    this.#context.fillStyle = "transparent";
    this.#context.fillStyle = colour;
  }

  #outline({ left, top, width, height }, style) {
    const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, width / 2, height / 2);
    this.#context.beginPath();
    this.#context.roundRect(left, top, width, height, radius);
  }

  #visit(element, opacity, isLifted = false) {
    const box = element.getBoundingClientRect();
    const isWhole = element === document.documentElement || element === document.body;
    const hasBox = box.width > 0 && box.height > 0;
    // What is scrolled away, with nothing hanging out of it, is not gone into: it takes none of the pieces.
    if (!isWhole && hasBox && !this.#shows(box) && !overflows(element)) return;
    if (this.#left-- <= 0 || element.matches("#wink-root, [data-wink]")) return;
    const style = getComputedStyle(element);
    const alpha = opacity * Number(style.opacity);
    if (style.display === "none" || !alpha) return;
    // Over the rest, wherever it is written: a bar that stays, a menu, a window.
    const level = parseInt(style.zIndex, 10) || 0;
    const isOver = style.position !== "static" && (level > 0 || /^(fixed|sticky)$/.test(style.position));
    if (isOver && !isLifted) {
      this.#later.push({ element, alpha, level });
      return;
    }
    const isHere = hasBox && this.#shows(box);
    const isCut = !isWhole && style.overflowX !== "visible" && style.display !== "inline";
    if (isCut && !isHere) return;
    const context = this.#context;
    context.save();
    if (isHere && style.visibility === "visible") {
      context.globalAlpha = alpha;
      this.#drawElement(element, box, style);
    }
    if (isCut) {
      this.#outline(box, style);
      context.clip();
    }
    if (!CLOSED.test(element.localName)) this.#visitContent(element, style, alpha);
    context.restore();
  }

  #visitContent(element, style, alpha) {
    for (const node of element.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) this.#visit(node, alpha);
      else if (node.nodeType === Node.TEXT_NODE && style.visibility === "visible") this.#drawWords(node, style, alpha);
    }
  }

  #drawElement(element, box, style) {
    if (style.backgroundClip !== "text") this.#drawFill(box, style);
    this.#drawEdges(box, style);
    if (IMAGES.test(element.localName)) this.#drawImage(element, box, style);
    if (element.localName === "svg") this.#drawIcon(element);
  }

  // A box's colour, or its gradient from one corner to the other.
  #drawFill(box, style) {
    const context = this.#context;
    this.#outline(box, style);
    this.#fillWith(style.backgroundColor);
    context.fill();
    const image = style.backgroundImage;
    const colours = /gradient\(/.test(image) && image.match(/\b(?!url|var)[a-z]+\([^()]*\)/g);
    if (!colours) return;
    const gradient = context.createLinearGradient(box.left, box.top, box.right, box.bottom);
    try {
      gradient.addColorStop(0, colours[0]);
      gradient.addColorStop(1, colours.at(-1));
      context.fillStyle = gradient;
      context.fill();
    } catch {
      // A colour it does not know.
    }
  }

  #drawEdges({ left, right, top, bottom, width, height }, style) {
    const size = side => (style[`border${side}Style`] === "none" ? 0 : parseFloat(style[`border${side}Width`]) || 0);
    const draw = (side, ...edge) => {
      if (!edge[2] || !edge[3]) return;
      this.#fillWith(style[`border${side}Color`]);
      this.#context.fillRect(...edge);
    };
    draw("Top", left, top, width, size("Top"));
    draw("Bottom", left, bottom - size("Bottom"), width, size("Bottom"));
    draw("Left", left, top, size("Left"), height);
    draw("Right", right - size("Right"), top, size("Right"), height);
  }

  #drawImage(image, box, style) {
    const context = this.#context;
    const width = image.naturalWidth || image.videoWidth || image.width;
    const height = image.naturalHeight || image.videoHeight || image.height;
    if (!(width > 0 && height > 0)) return;
    if (!this.#canRead(image)) {
      this.#fillWith("#8888");
      context.fillRect(box.left, box.top, box.width, box.height);
      return;
    }
    let drawn = { width: box.width, height: box.height };
    if (style.objectFit !== "fill") {
      const choose = style.objectFit === "cover" ? Math.max : Math.min;
      const scale = choose(box.width / width, box.height / height);
      drawn = { width: width * scale, height: height * scale };
    }
    const x = box.left + (box.width - drawn.width) / 2;
    const y = box.top + (box.height - drawn.height) / 2;
    context.save();
    this.#outline(box, style);
    context.clip();
    context.drawImage(image, x, y, drawn.width, drawn.height);
    context.restore();
  }

  // One from another site would leave the whole picture unreadable: its place, in grey.
  #canRead(image) {
    try {
      this.#probe.drawImage(image, 0, 0, 1, 1);
      this.#probe.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      this.#probe = newContext(1);
      return false;
    }
  }

  #drawIcon(svg) {
    const context = this.#context;
    for (const element of svg.querySelectorAll("path, rect, circle")) {
      if (this.#left-- <= 0) return;
      const matrix = !element.closest("defs, symbol, clipPath, mask") && element.getScreenCTM();
      if (!matrix) continue;
      const style = getComputedStyle(element);
      const path = pathOf(element);
      context.save();
      context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
      if (style.fill !== "none") {
        this.#fillWith(style.fill);
        context.fill(path, style.fillRule);
      }
      if (style.stroke !== "none") {
        context.strokeStyle = "transparent";
        context.strokeStyle = style.stroke;
        context.lineWidth = parseFloat(style.strokeWidth) || 1;
        context.stroke(path);
      }
      context.restore();
    }
  }

  #drawWords(node, style, alpha) {
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!node.data.trim() || !this.#shows(range.getBoundingClientRect())) return;
    this.#fillWith(style.color);
    const size = parseFloat(style.fontSize);
    if (size * this.scale < READABLE) this.#drawLines(range, alpha);
    else this.#drawText(node, range, style, alpha);
  }

  #drawLines(range, alpha) {
    this.#context.globalAlpha = alpha * 0.5;
    for (const line of range.getClientRects()) {
      if (this.#left-- <= 0) return;
      if (this.#shows(line)) this.#context.fillRect(line.left, line.top + line.height * 0.3, line.width, line.height * 0.4);
    }
  }

  #drawText(node, range, style, alpha) {
    const context = this.#context;
    context.globalAlpha = alpha;
    context.textBaseline = "middle";
    context.textAlign = "left";
    context.font = `${style.fontStyle} ${style.fontWeight} ${parseFloat(style.fontSize)}px ${style.fontFamily}`;
    for (const { 0: word, index } of node.data.matchAll(/\S+/g)) {
      if (this.#left-- <= 0) return;
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      const box = range.getBoundingClientRect();
      if (!box.width || !this.#shows(box)) continue;
      const drawn = style.textTransform === "uppercase" ? word.toUpperCase() : word;
      context.fillText(drawn, box.left, box.top + box.height / 2, box.width);
    }
  }
}

const overflows = element => element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1;

function pathOf(element) {
  const size = name => element[name].baseVal.value;
  if (element.localName === "path") return new Path2D(element.getAttribute("d") || "");
  const path = new Path2D();
  if (element.localName === "rect") path.rect(size("x"), size("y"), size("width"), size("height"));
  else path.arc(size("cx"), size("cy"), size("r"), 0, 2 * Math.PI);
  return path;
}
