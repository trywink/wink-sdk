// The stylesheets of a page: as they are written, and with the addresses that they name replaced.
import { nearby } from "./local-address.js";

// Written so that no step back is kept for each letter: a file inside a stylesheet can have millions.
const upTo = not => `[^${not}]*(?:\\\\[^][^${not}]*)*`;
const STRING = `"${upTo('"\\\\\\n')}"|'${upTo("'\\\\\\n")}'`;
const ADDRESS = `url\\(\\s*(${STRING}|${upTo("\\\\\"'()\\s")})\\s*\\)|(${STRING})`;
// What names an address in a stylesheet. Comments and strings are matched too, to step over them.
const NAMED = new RegExp(`/\\*[^]*?\\*/|@font-face\\s*\\{[^}]*\\}|(@import\\s*)?(?:${ADDRESS})`, "gi");
const IMPORT = new RegExp(`@import\\s*(?:${ADDRESS})[^;]*;?`, "gi");

const unescaped = css =>
  css.replace(/\\(?:([\da-f]{1,6})\s?|([^]))/gi, (_, hex, letter) =>
    hex ? String.fromCodePoint(parseInt(hex, 16) % 0x110000 || 0xfffd) : letter,
  );

// A stylesheet with its local addresses named by `nameFor(address, kind)`, and the rest written whole.
export function renamed(css, nameFor, base = document.baseURI, isFont = false) {
  const isOfPage = base === document.baseURI;
  return css.replace(NAMED, (all, imported, inside, string) => {
    if (all.startsWith("/*")) return isOfPage ? all : "/**/"; // never drawn, and it can have the source inside
    if (/^@font-face/i.test(all)) return all.replace(/\{[^]*/, block => renamed(block, nameFor, base, true));
    const named = inside ?? (imported && string);
    if (named === undefined) return all;
    const address = unescaped(/^["']/.test(named) ? named.slice(1, -1) : named);
    if (/^(#|data:|$)/i.test(address)) return all;
    const written = to => `${imported || ""}url("${to}")`;
    const local = nearby(address, base);
    if (local) {
      const kind = imported ? "sheet" : isFont ? "font" : "style";
      return written(nameFor(local, kind) + new URL(address, base).hash);
    }
    if (isOfPage) return all;
    try {
      return written(new URL(address, base).href);
    } catch {
      return all;
    }
  });
}

// The page's stylesheet of an address, also when another one imports it.
function sheetAt(address, sheets = [...document.styleSheets]) {
  for (const sheet of sheets) {
    if (sheet.href === address) return sheet;
    let imported = [];
    try {
      imported = [...sheet.cssRules].flatMap(rule => rule.styleSheet || []);
    } catch {
      // Another site's.
    }
    const found = imported.length && sheetAt(address, imported);
    if (found) return found;
  }
}

const textOf = rules => rules.map(rule => rule.cssText).join("\n");
const ownRules = sheet => textOf([...sheet.cssRules].filter(rule => !(rule instanceof CSSImportRule)));

// A stylesheet as it is written: said again by the browser, a shorthand with a variable loses what came with it. As
// the browser has it only where the two differ (a script changed it, or its file did) or it cannot be read.
export async function stylesAt(address, signal) {
  const sheet = sheetAt(address);
  let text = null;
  let base = address;
  try {
    const answer = await fetch(address, { signal, cache: "force-cache", headers: { accept: "text/css,*/*;q=0.1" } });
    if (answer.ok) {
      text = await answer.text();
      base = answer.url || address;
    }
  } catch {
    // Read from the browser below.
  }
  try {
    const written = new CSSStyleSheet({ baseURL: base });
    if (text !== null) written.replaceSync(text.replace(IMPORT, ""));
    if (text === null || ownRules(written) !== ownRules(sheet)) {
      text = textOf([...sheet.cssRules]);
      base = address;
    }
  } catch {
    // As it was written, or not at all.
  }
  return { text, base };
}
