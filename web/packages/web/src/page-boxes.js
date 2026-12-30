// The room that an element of the page takes from others, for when it is emptied: its margins and its floats.

const sizeOf = (style, name) => parseFloat(style.getPropertyValue(name)) || 0;

// An element with `display: contents` has no box: what it holds is laid out by the one above.
const isBoxless = element => getComputedStyle(element).display === "contents";

function holderOf(element) {
  let holder = element.parentElement;
  while (holder && isBoxless(holder)) holder = holder.parentElement;
  return holder;
}

const heldBy = element =>
  [...element.childNodes].flatMap(node => (node.nodeType === Node.ELEMENT_NODE && isBoxless(node) ? heldBy(node) : [node]));

// The margin of an edge, "top" or "bottom". A block's joins that of what it holds at that edge: emptied, it carries both.
export function joinedMargin(element, edge) {
  const margins = marginsOf(element, edge);
  return Math.max(0, ...margins) + Math.min(0, ...margins) + "px";
}

function marginsOf(element, edge) {
  const style = getComputedStyle(element);
  const own = sizeOf(style, "margin-" + edge);
  if (!joinsItsContent(element, style, edge)) return [own];
  const inner = firstBlock(edge === "top" ? heldBy(element) : heldBy(element).reverse());
  return inner ? [own, ...marginsOf(inner, edge)] : [own];
}

function joinsItsContent(element, style, edge) {
  const holder = holderOf(element);
  return (
    /^(block|list-item)$/.test(style.display) &&
    style.overflowY === "visible" &&
    style.float === "none" &&
    /^(static|relative|sticky)$/.test(style.position) &&
    !/flex|grid/.test(holder ? getComputedStyle(holder).display : "") &&
    !sizeOf(style, "padding-" + edge) &&
    !sizeOf(style, `border-${edge}-width`)
  );
}

// The block that these nodes start with, or none when text or another thing comes before.
function firstBlock(nodes) {
  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE && node.data.trim()) return null;
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const { display, float, position } = getComputedStyle(node);
    if (display === "none" || float !== "none" || /absolute|fixed/.test(position)) continue;
    return /^(block|list-item|flex|grid|table|flow-root)$/.test(display) ? node : null;
  }
  return null;
}

// A float that hangs below what is emptied narrows the lines under it: its room stays, one to a side.
export function hangingFloats(element) {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const edge = side => sizeOf(style, `border-${side}-width`) + sizeOf(style, `padding-${side}`);
  const inside = { left: box.left + edge("left"), right: box.right - edge("right"), top: box.top + edge("top") };
  const room = {};
  for (const child of element.querySelectorAll("*")) {
    const childBox = child.getBoundingClientRect();
    if (childBox.bottom <= box.bottom || !childBox.width) continue;
    const childStyle = getComputedStyle(child);
    const side = childStyle.float;
    if (side !== "left" && side !== "right") continue;
    const reach = side === "left" ? childBox.right - inside.left : inside.right - childBox.left;
    const width = reach + sizeOf(childStyle, side === "left" ? "margin-right" : "margin-left");
    const height = childBox.bottom + sizeOf(childStyle, "margin-bottom") - inside.top;
    const taken = room[side] || { width: 0, height: 0 };
    room[side] = { width: Math.max(taken.width, width), height: Math.max(taken.height, height) };
  }
  return Object.entries(room)
    .filter(([, { width }]) => width > 0)
    .map(([side, { width, height }]) => {
      const spacer = document.createElement("div");
      spacer.style.cssText = `all:initial!important;float:${side}!important;width:${width}px!important;height:${height}px!important`;
      return spacer;
    });
}
