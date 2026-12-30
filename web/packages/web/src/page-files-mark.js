// Names what a copy of the page has at a local address: images, styles and stylesheets.
import { maySayLocal, nearby } from "./local-address.js";
import { renamed } from "./page-styles.js";

const LINKS = 'link[rel~="stylesheet" i][href]';
const THEMES = 'link[rel~="stylesheet" i][title]:not([rel~="alternate" i]), style[title]';
const PAINTING = ["background-image", "mask-image", "-webkit-mask-image", "border-image-source", "list-style-image", "content"];
const OTHERS = [
  ["input[type=image i][src]", "src"],
  ["video[poster]", "poster"],
  ["image", "href", "xlink:href"],
];

// Pairs what the page has with what is still its copy; what it returns marks the copy, once emptied outside the area.
export function pair(near, copy) {
  const pairs = selector => {
    const copied = [...copy.querySelectorAll(selector)];
    return [...document.querySelectorAll(selector)].map((element, index) => [element, copied[index]]);
  };
  const images = pairs("img");
  const links = pairs(LINKS);
  return inArea => {
    if (inArea) near.painted = paintedBy(inArea);
    markImages(near, copy, images);
    markAttributes(near, copy);
    markStyles(near, copy);
    markSheets(near, copy, links);
  };
}

const sourcesOf = image => [...(image.closest("picture")?.querySelectorAll("source") || [])];

function markImages(near, copy, images) {
  for (const [image, copied] of images) {
    const address = nearby(image.currentSrc || image.src);
    const natural = [image.naturalWidth, image.naturalHeight];
    // Not one the page is still waiting for, nor one that was emptied.
    const isLoaded = image.complete || natural[0];
    const isKept = copy.contains(copied) && copied.getAttribute("src") === image.getAttribute("src");
    if (!address || !isLoaded || !isKept) continue;
    near.places.set(address, placeOf(image, natural, near.places.get(address)));
    copied.setAttribute("src", near.nameFor(address, "img", natural));
    for (const element of [copied, ...sourcesOf(copied)]) element.removeAttribute("srcset");
  }
}

// Where an image is and how wide it is seen, with where the same one was already.
function placeOf(image, natural, other) {
  const box = image.getBoundingClientRect();
  const isDrawn = box.width && box.height;
  const isUnscaled = getComputedStyle(image).objectFit === "none";
  const scale = isUnscaled ? 1 : Math.max(box.width / natural[0], box.height / natural[1]) || 1;
  const wide = natural[0] ? natural[0] * scale * Math.min(3, devicePixelRatio || 1) : Infinity;
  return {
    img: image,
    chosen: other?.chosen || [image, ...sourcesOf(image)].some(element => element.srcset),
    wide: Math.max(other?.wide || 0, wide),
    top: Math.min(other?.top ?? Infinity, isDrawn ? box.top + scrollY : Infinity),
    bottom: Math.max(other?.bottom ?? -Infinity, isDrawn ? box.bottom + scrollY : -Infinity),
  };
}

function markAttributes(near, copy) {
  const mark = (element, name) => {
    const value = element.getAttribute(name);
    const address = value !== null && nearby(value);
    if (address) element.setAttribute(name, near.nameFor(address, "img") + new URL(value, document.baseURI).hash);
  };
  for (const [selector, ...names] of OTHERS)
    for (const element of copy.querySelectorAll(selector)) for (const name of names) mark(element, name);
}

function markStyles(near, copy) {
  for (const element of copy.querySelectorAll("style"))
    if (maySayLocal(element.textContent)) element.textContent = renamed(element.textContent, near.nameFor);
  for (const element of copy.querySelectorAll("[style*='url(' i]")) {
    const style = element.getAttribute("style");
    if (maySayLocal(style)) element.setAttribute("style", renamed(style, near.nameFor));
  }
}

function markSheets(near, copy, links) {
  // Of those with a title, only the theme that is on: the first that is no alternative.
  const isOn = element => element.title && element.sheet && !element.sheet.disabled;
  const theme = [...document.querySelectorAll(THEMES)].find(isOn)?.title;
  for (const [link, copied] of links) {
    const address = nearby(link.href);
    if (!address || !link.sheet || !copy.contains(copied)) continue;
    const isOtherTheme = link.title && theme && link.title !== theme;
    if (link.sheet.disabled || isOtherTheme) {
      copied.remove();
      continue;
    }
    const style = document.createElement("style");
    style.textContent = near.nameFor(address, "sheet");
    if (link.media) style.media = link.media;
    copied.replaceWith(style);
  }
}

// The images that the styles of these elements paint.
function paintedBy(elements) {
  const found = new Set();
  for (const element of elements)
    for (const part of [null, "::before", "::after", "::marker"]) {
      const style = getComputedStyle(element, part);
      for (const name of PAINTING)
        for (const [, address] of style.getPropertyValue(name).matchAll(/url\("?([^")]*)/g)) found.add(nearby(address));
    }
  return found;
}
