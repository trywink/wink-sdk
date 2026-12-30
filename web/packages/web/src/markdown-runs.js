// The words of a line of Markdown with their styles: bold, italic, struck, code and links.
import { linksIn, opens } from "./links.js";

const WORD = /[\p{Alphabetic}\p{N}]/u;
const SPACE = /\s/;
const ESCAPED = /[!-/:-@[-`{-~]/;
// After a mark that opens there are words, and not this: `*.swift` and `**/` are names of files.
const NOT_OPENED = /[\s.,;:/|)\]}=]/;
// The styles of a mark, by its letter and how many times it goes.
const MARKS = {
  "*": [
    [3, { bold: true, italic: true }],
    [2, { bold: true }],
    [1, { italic: true }],
  ],
  _: [
    [3, { bold: true, italic: true }],
    [2, { bold: true }],
    [1, { italic: true }],
  ],
  "~": [[2, { strike: true }]],
};
// How many marks may be one inside another, and brackets in an address.
const DEEPEST = 6;

// Its pieces in order: { text, bold, italic, strike, code, link }, with only what each one has.
export function stylesOf(text, style = {}, depth = 0) {
  // `plain`: the piece of words without marks that goes on.
  const links = new Map(style.link ? [] : linksIn(text));
  const reader = { text, style, depth, links, runs: [], plain: null, unclosed: new Set() };
  let index = 0;
  while (index < text.length) {
    const end = readAddress(reader, index) || readStyled(reader, index);
    if (end) index = end;
    else index = addWords(reader, index);
  }
  return reader.runs;
}

const readStyled = (reader, index) => {
  const letter = reader.text[index];
  if (letter === "`") return readCode(reader, index);
  if (letter === "[" || letter === "!") return readLink(reader, index);
  return MARKS[letter] ? readMark(reader, index) : 0;
};

// What is not a mark goes as it is: a whole run of the same mark, or the letter after a «\».
function addWords(reader, index) {
  const { text } = reader;
  if (text[index] === "\\" && ESCAPED.test(text[index + 1] ?? "")) {
    addPlain(reader, text[index + 1]);
    return index + 2;
  }
  const end = MARKS[text[index]] || text[index] === "`" ? index + countAt(text, index) : index + 1;
  addPlain(reader, text.slice(index, end));
  return end;
}

function addPlain(reader, text) {
  if (!reader.plain) reader.runs.push((reader.plain = { text: "", ...reader.style }));
  reader.plain.text += text;
}

function add(reader, ...runs) {
  reader.runs.push(...runs);
  reader.plain = null;
}

function countAt(text, index) {
  let end = index + 1;
  while (text[end] === text[index]) end++;
  return end - index;
}

// An address goes whole, whatever marks it has inside.
function readAddress(reader, index) {
  const link = reader.links.get(index);
  if (!link) return 0;
  add(reader, { text: link, ...reader.style, link });
  return index + link.length;
}

// What is between two runs of as many «`»: nothing in it is a mark.
function readCode(reader, index) {
  const { text } = reader;
  const size = countAt(text, index);
  const end = endOfCode(reader, index, size);
  if (end < 0) return 0;
  const words = text.slice(index + size, end);
  const isPadded = words.startsWith(" ") && words.endsWith(" ") && words.trim();
  add(reader, { text: isPadded ? words.slice(1, -1) : words, ...reader.style, code: true });
  return end + size;
}

function endOfCode({ text, unclosed }, index, size) {
  const mark = "`".repeat(size);
  if (unclosed.has(mark)) return -1;
  for (let at = text.indexOf("`", index + size); at >= 0; ) {
    const count = countAt(text, at);
    if (count === size) return at;
    at = text.indexOf("`", at + count);
  }
  unclosed.add(mark);
  return -1;
}

// [words](address), and a picture too. An address that does not open leaves its words.
function readLink(reader, index) {
  const { text, style, depth } = reader;
  const start = text[index] === "!" ? index + 1 : index;
  if (text[start] !== "[" || style.link) return 0;
  const middle = endOfLabel(text, start + 1);
  const end = middle < 0 ? -1 : endOfAddress(text, middle + 2);
  const words = text.slice(start + 1, middle);
  if (end < 0 || !words) return 0;
  const address = text
    .slice(middle + 2, end)
    .trim()
    .replace(/^<(.*)>$/, "$1");
  add(reader, ...stylesOf(words, opens(address) ? { ...style, link: address } : style, depth + 1));
  return end + 1;
}

// Where the «](» of some words is, with no other «[» in them.
function endOfLabel(text, from) {
  for (let at = from; at < text.length && text[at] !== "["; at++) if (text.startsWith("](", at)) return at;
  return -1;
}

function endOfAddress(text, from) {
  let open = 0;
  for (let at = from; at < text.length && open <= DEEPEST; at++) {
    if (text[at] === "(") open++;
    else if (text[at] === ")" && open-- === 0) return at;
  }
  return -1;
}

// **bold**, *italic*, ~~struck~~: what is between two marks, when both are beside its words.
function readMark(reader, index) {
  const { text, style, depth } = reader;
  const letter = text[index];
  const count = countAt(text, index);
  const isOpening = !NOT_OPENED.test(text[index + count] ?? " ") && !(letter === "_" && WORD.test(text[index - 1] ?? ""));
  if (!isOpening || depth >= DEEPEST) return 0;
  for (const [size, added] of MARKS[letter]) {
    // Three can be of two marks that end apart.
    if (size !== count && !(count === 3 && letter !== "~")) continue;
    const end = endOfMark(reader, index + count, letter, size);
    if (end < 0) continue;
    add(reader, ...stylesOf(text.slice(index + size, end), { ...style, ...added }, depth + 1));
    return end + size;
  }
  return 0;
}

function endOfMark({ text, unclosed }, from, letter, size) {
  const mark = letter.repeat(size);
  if (unclosed.has(mark)) return -1;
  for (let at = from; at < text.length; at++) {
    if (text[at] === "\\") at++;
    else if (text[at] === letter) {
      const count = countAt(text, at);
      const isBesideWords = !SPACE.test(text[at - 1]) && !(letter === "_" && WORD.test(text[at + count] ?? ""));
      if (isBesideWords && count >= size && !(size === 1 && count === 2)) return at + count - size;
      at += count - 1;
    }
  }
  unclosed.add(mark);
  return -1;
}
