// A captured page made safe to show: a snapshot with nothing in it that runs or loads.
import { drawIn, trusted } from "./page-policy.js";

// How a style in an attribute is written where the policy of this page forbids it.
const STYLED = ' data-wink-css="';
const MAX_DEPTH = 100;
// Characters: a page could say one name any number of times.
const MAX_ASSETS = 2e7;
const XHTML = "http://www.w3.org/1999/xhtml";
const TAGS = new Set(
  [
    "div span header main nav section article aside footer details summary h1 h2 h3 h4 h5 h6 p br hr ol ul li dl dt dd b",
    "strong em i s small code pre blockquote time label table thead tbody tfoot tr th td colgroup col caption figure",
    "figcaption sup sub mark button a picture img",
  ].flatMap(names => names.split(" ")),
);
const LEFT_OUT = ["script", "iframe", "frame", "object", "embed", "noscript", "title", "textarea", "template"];
const ATTRIBUTE = /^(class|style|id|dir|lang|open|hidden|width|height|alt|colspan|rowspan|data-[\w-]+)$/;
const PICTURE_SOURCES = {
  src: /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i,
  srcset: /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+ [\d.]+x$/i,
};

// Web captures are snapshots, not executable pages. Parse in an inert document and rebuild only passive elements before
// handing markup to an opaque frame.
export function cleaned(html, isStrict, view) {
  const markup = isStrict ? html.replace(/<base\b("[^"]*"|[^">])*>/i, "").replace(/ style="/g, STYLED) : html;
  const page = new DOMParser().parseFromString(trusted(markup), "text/html");
  // The page's own html and body too: its direction and its theme are often there.
  const root = passiveCopy(page.documentElement, page);
  const head = page.createElement("head");
  const body = passiveCopy(page.body, page);
  body.setAttribute("inert", "");
  copyChildren(page.documentElement, body, { page, isStrict, depth: 0 });

  const scheme = view?.colorScheme === "dark" ? "dark" : "light";
  const policy = "default-src 'none'; style-src 'unsafe-inline' data:; img-src data:; base-uri 'none'; form-action 'none'";
  const type = isStrict ? ' type="text/plain"' : "";
  const still = "*{animation:none!important;transition:none!important}";
  drawIn(
    head,
    `<meta http-equiv="Content-Security-Policy" content="${policy}">` +
      `<style${type}>:root{color-scheme:${scheme};overflow:hidden}${still}</style>`,
  );
  root.append(head, body);
  return "<!doctype html>" + root.outerHTML;
}

function passiveCopy(source, page) {
  const element = page.createElement(source.localName);
  for (const { name, value } of source.attributes) if (ATTRIBUTE.test(name)) element.setAttribute(name, value);
  return element;
}

function copyChildren(source, target, context) {
  const { page, isStrict, depth } = context;
  if (depth > MAX_DEPTH) return;
  const deeper = { ...context, depth: depth + 1 };
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      target.append(node.data.replaceAll(STYLED, ' style="'));
      continue;
    }
    const tag = node.localName;
    if (node.namespaceURI !== XHTML || LEFT_OUT.includes(tag)) continue;
    if (tag === "style") {
      copyStyle(node, target, isStrict);
      continue;
    }
    // One that is not known goes, and what is inside stays.
    if (!TAGS.has(tag)) {
      copyChildren(node, target, deeper);
      continue;
    }
    const element = passiveCopy(node, page);
    if (tag === "img") copyPicture(node, element);
    target.appendChild(element);
    copyChildren(node, element, deeper);
  }
}

function copyStyle({ textContent }, target, isStrict) {
  if (/<\/style/i.test(textContent)) return;
  const style = document.createElement("style");
  if (isStrict) style.type = "text/plain";
  style.textContent = textContent;
  target.appendChild(style);
}

function copyPicture(source, element) {
  for (const [name, isAllowed] of Object.entries(PICTURE_SOURCES)) {
    const value = source.getAttribute(name) || "";
    if (isAllowed.test(value)) element.setAttribute(name, value);
  }
}

// Each frame as it is shown; null once nobody waits for them.
export async function cleanPages({ frames, assets = {} }, byName, { isStrict, view, signal }) {
  const pages = [];
  for (const frame of frames) {
    if (signal.aborted) return null;
    if (!Number.isFinite(frame.t) || !/^(page|frame-\d+)\.html$/.test(frame.file)) throw Error("Invalid frame");
    const html = await byName.get(frame.file).text();
    pages.push(cleaned(withAssets(html, assets), isStrict, view));
  }
  return pages;
}

function withAssets(html, assets) {
  let room = MAX_ASSETS;
  return html.replace(/wink-asset-[\da-f]{16}-\d{4,}/g, name => {
    const data = Object.hasOwn(assets, name) && assets[name];
    const isAsset = typeof data === "string" && /^data:(image|font)\/[\w.+-]+;base64,[a-z0-9+/=]*$/i.test(data);
    if (!isAsset) return name;
    room -= data.length;
    return room > 0 ? data : name;
  });
}

// Sets from here the styles of a strict page, once it has loaded.
export function setStyles(iframe, sheetOf) {
  const page = iframe.contentDocument;
  const Sheet = iframe.contentWindow?.CSSStyleSheet;
  if (!page || !Sheet) return;
  page.adoptedStyleSheets = [...page.querySelectorAll("style")].map(style => sheetOf(style.textContent, Sheet));
  for (const element of page.querySelectorAll("[data-wink-css]")) element.style.cssText = element.getAttribute("data-wink-css");
  iframe.style.visibility = "";
}
