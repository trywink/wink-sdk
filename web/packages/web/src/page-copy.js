// The page as its own code, copied to be drawn elsewhere.
import { emptyOutside } from "./page-copy-area.js";

const LEFT_OUT = [
  'script, #wink-root, #wink-fonts, [data-wink], meta[http-equiv="refresh" i]',
  // The page's own policy would stop what now goes inside its copy, and the address its links start from.
  'meta[http-equiv="content-security-policy" i]',
  // Never drawn, so never needed: a token can be in any of them.
  'template, meta:not([charset], [http-equiv], [name="viewport" i], [name="color-scheme" i])',
].join(", ");
// What is typed is not in the document, unless the page writes it there, as React does.
const SECRET = 'input:is([type="password" i], [type="hidden" i])';

// The page's code, of an area of it or whole. Copied into a document of its own, which asks for none of its images again.
export function pageCopy(near, area = null) {
  const copy = document.implementation.createHTMLDocument("").importNode(document.documentElement, true);
  const mark = near.pair(copy);
  mark(area && emptyOutside(copy, area));
  for (const element of copy.querySelectorAll(LEFT_OUT)) element.remove();
  removeComments(copy);
  for (const field of copy.querySelectorAll(SECRET)) field.removeAttribute("value");
  const head = copy.querySelector("head") || copy.insertBefore(document.createElement("head"), copy.firstChild);
  const base = document.createElement("base");
  base.href = location.href.split("#")[0];
  head.insertBefore(base, head.firstChild);
  return "<!doctype html>\n" + copy.outerHTML;
}

function removeComments(copy) {
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  for (const comment of comments) comment.remove();
}
