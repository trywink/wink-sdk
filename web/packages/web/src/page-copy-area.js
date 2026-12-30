// The copy of an area of the page.
//
// What is wholly outside it is emptied in the copy and keeps its size, so the rest stays in its place. A block that touches
// the area goes whole. The page's own notes go with nothing that is not whole inside: a framework can keep a whole
// screen's data in one attribute of its root, in a comment or in the head.
import { hangingFloats, joinedMargin } from "./page-boxes.js";

// Drawn as one thing, whole or not at all.
const REPLACED = /^(img|video|canvas|iframe|object|embed|svg|input|textarea|select|button)$/;
// Never emptied: they say how the rest is drawn.
const STAYS = /^(style|link|meta|base|script)$/;
const DEFINES = "symbol, defs, linearGradient, radialGradient, clipPath, mask, filter, pattern";
const NAMES = /^(id|class|type|dir|hidden|width|height|colspan|rowspan)$/;
const INLINE_NAMES = /^(id|class|style|type|dir|hidden|colspan|rowspan)$/;
const PAINTS = /^(id|class|style|src|srcset|href)$/;
const NO_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
// What a rule could have set by an attribute that no longer goes.
const PLACED = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "float",
  "clear",
  "box-sizing",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "grid-area",
  "order",
  "align-self",
  "justify-self",
  "vertical-align",
  "transform",
];

// Empties in the copy what is outside the area, and gives the elements of the page that touch it.
export function emptyOutside(copy, area) {
  if (!document.body) return [];
  const touching = new Set();
  noteTouching(document.body, area, touching);
  new AreaCopy(area, touching).keep(document.body, copy.querySelector("body"));
  removeData(copy);
  return [document.documentElement, ...touching];
}

// Notes those that touch the area, themselves or by what they hold.
function noteTouching(element, area, touching) {
  const { width, height, left, right, top, bottom } = element.getBoundingClientRect();
  const isBeside = right <= area.x || left >= area.x + area.width || bottom <= area.y || top >= area.y + area.height;
  let touches = width > 0 && height > 0 && !isBeside;
  for (const child of element.children) touches = noteTouching(child, area, touching) || touches;
  if (touches) touching.add(element);
  return touches;
}

// Of what only touches the area: what a rule can ask for is short and plain; the rest is the page's data.
function removeData(copied) {
  for (const { name, value } of [...copied.attributes]) {
    const isData = value.length > 40 || /[{[?=]/.test(value) || /action$/.test(name);
    if (!PAINTS.test(name) && isData) copied.removeAttribute(name);
  }
}

function keepOnly(names, copied) {
  for (const { name } of [...copied.attributes]) if (!names.test(name)) copied.removeAttribute(name);
}

class AreaCopy {
  constructor(area, touching) {
    Object.assign(this, { area, touching });
  }

  // An element that touches the area, with what it holds.
  keep(element, copied) {
    const isOneDrawing = REPLACED.test(element.localName) || (element.localName === "picture" && this.touching.has(element));
    if (isOneDrawing) return;
    if (!this.#isInside(element)) removeData(copied);
    const copies = [...copied.children];
    [...element.children].forEach((child, index) => {
      if (this.touching.has(child)) this.keep(child, copies[index]);
      else this.#empty(child, copies[index]);
    });
  }

  #isInside(element) {
    const { x, y, width, height } = this.area;
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return left >= x && right <= x + width && top >= y && bottom <= y + height;
  }

  #empty(element, copied) {
    const tag = element.localName;
    if (STAYS.test(tag)) return;
    const style = getComputedStyle(element);
    const isReplaced = REPLACED.test(tag);
    if (!isReplaced && flowsWithText(style.display)) {
      keepOnly(INLINE_NAMES, copied);
      this.keep(element, copied);
      return;
    }
    const isDrawn = style.display !== "none";
    const { width, height } = style;
    const place = PLACED.map(name => `${name}:${style.getPropertyValue(name)}`).join(";");
    const margins = ["top", "bottom"].map(edge => `;margin-${edge}:${joinedMargin(element, edge)}`).join("");
    keepOnly(NAMES, copied);
    copied.style.cssText = place + margins;
    // With no text left, an inline block would hang from its foot.
    const hangsFromText = style.display.startsWith("inline-") && style.verticalAlign === "baseline";
    if (!isReplaced && hangsFromText) copied.style.verticalAlign = "top";
    if (tag === "svg") keepDefinitions(copied);
    else keepDrawings(copied);
    if (tag === "img") copied.src = NO_IMAGE;
    if (!isReplaced && isDrawn) copied.append(...hangingFloats(element));
    if (isDrawn && width !== "auto")
      copied.style.cssText += `;width:${width}!important;height:${height}!important;min-height:0!important;flex:none!important`;
  }
}

// What takes no size of its own, which its content gives.
const flowsWithText = display => /^(inline|contents|ruby|table-(row|column|header|footer))/.test(display) && !/^inline-/.test(display);

// The icons and colours a drawing defines can be used by another one: of what is emptied, those stay.
const definesSomething = child => child.localName === "style" || child.matches?.(DEFINES) || child.querySelector?.(DEFINES);

function keepDefinitions(svg) {
  for (const child of [...svg.childNodes]) if (!definesSomething(child)) child.remove();
}

function keepDrawings(copied) {
  const drawings = [...copied.querySelectorAll("svg")].filter(svg => !svg.parentElement.closest("svg") && svg.querySelector(DEFINES));
  for (const child of [...copied.childNodes]) if (!STAYS.test(child.localName || "")) child.remove();
  for (const svg of drawings) {
    keepDefinitions(svg);
    keepOnly(NAMES, svg);
    svg.style.cssText = "position:absolute;width:0;height:0";
    copied.append(svg);
  }
}
