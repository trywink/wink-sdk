// The Markdown of what the agent says, line by line: each line of the text is one of what is drawn. HTML is text, and a
// picture is only a link. What it does not know stays as it was written. `ui/markdown.json` has the cases, for every SDK.
import { stylesOf } from "./markdown-runs.js";

const FENCE = /^(\s*)(`{3,}|~{3,}(?!~))([^`]*)$/;
// These are for a line without the spaces around it. None of them tries a letter again and again: a text of 16 KB is read at once.
const TITLE = /^#{1,6}\s+/;
const END_OF_TITLE = /(?:^|\s)#+$/;
const RULE = /^([-*_])(?:\s*\1){2,}$/;
const ITEM = /^(?:[-*+•]|(\d{1,9})[.)])\s+(.*)$/s;
const TASK = /^\[([ xX])\]\s+/;
const TABLE_EDGE = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const DEEPEST = 3;
const TAB = "    ";

// A line is { kind, runs } and what else it has: `gap`, some room over it; and an item its `marker` and its `depth`.
// Its kinds: text, heading, item, quote, row (of a table), code and rule.
export function linesOf(text) {
  // `indents`: how far in each item is that the next one may be under.
  const reader = { lines: [], hasGap: false, fence: null, isTable: false, indents: [] };
  const written = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  written.forEach((line, index) => {
    readLine(reader, line, written[index + 1] ?? "");
  });
  return reader.lines;
}

const wordsOf = ({ runs }) => runs.map(run => run.text).join("");

// Its words alone, without marks: where there is one line for them.
export const plainWords = text => linesOf(text).map(wordsOf).filter(Boolean).join(" ");
export const firstWords = text => linesOf(text).map(wordsOf).find(Boolean) ?? "";

function readLine(reader, line, next) {
  const [, indent, fence, rest] = FENCE.exec(line) ?? [];
  if (reader.fence) {
    if (fence?.startsWith(reader.fence.mark) && !rest.trim()) reader.fence = null;
    else add(reader, codeOf(line, reader.fence.indent));
  } else if (fence) {
    reader.fence = { mark: fence, indent: indent.length };
  } else if (!line.trim()) {
    reader.hasGap = reader.lines.length > 0;
    reader.isTable = false;
  } else if (!readRow(reader, line, next)) {
    add(reader, blockOf(line, reader.indents));
  }
}

function codeOf(line, indent) {
  const text = line.slice(Math.min(indent, line.search(/\S|$/)));
  return { kind: "code", runs: text ? [{ text }] : [] };
}

function add(reader, line) {
  const isTitle = line.kind === "heading" && reader.lines.length > 0;
  reader.lines.push(reader.hasGap || isTitle ? { ...line, gap: true } : line);
  reader.hasGap = false;
}

// A table's rows go one under the other, their cells in a line: on a phone there is no room for its columns.
function readRow(reader, line, next) {
  const isHeader = !reader.isTable && line.includes("|") && next.includes("|") && TABLE_EDGE.test(next.trim());
  if (!isHeader && !(reader.isTable && line.includes("|"))) {
    reader.isTable = false;
    return false;
  }
  if (!isHeader && TABLE_EDGE.test(line.trim())) return true;
  reader.isTable = true;
  const runs = cellsOf(line).flatMap((cell, index) => [
    ...(index ? [{ text: " · " }] : []),
    ...stylesOf(cell, isHeader ? { bold: true } : {}),
  ]);
  add(reader, { kind: "row", runs });
  return true;
}

const cellsOf = line =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map(cell => cell.replaceAll("\\|", "|").trim())
    .filter(Boolean);

function blockOf(line, indents) {
  const words = line.trim();
  const indent = line.replaceAll("\t", TAB).search(/\S/);
  const isRule = indent <= 3 && RULE.test(words);
  if (!isRule) {
    const item = ITEM.exec(words);
    if (item) return itemOf(item, indent, indents);
    // What goes on under an item, as far in as it is.
    if (indents.length && indent >= 2) return { kind: "item", marker: "", depth: depthOf(indents), runs: stylesOf(words) };
  }
  indents.length = 0;
  if (isRule) return { kind: "rule", runs: [] };
  const title = indent <= 3 && TITLE.test(words) && words.replace(TITLE, "").replace(END_OF_TITLE, "").trim();
  if (title) return { kind: "heading", runs: stylesOf(title) };
  const isQuote = indent <= 3 && words.startsWith(">");
  return isQuote ? { kind: "quote", runs: stylesOf(words.replace(/^[>\s]+/, "")) } : { kind: "text", runs: stylesOf(words) };
}

const depthOf = indents => Math.min(DEEPEST, indents.length - 1);

function itemOf([, number, words], indent, indents) {
  while (indents.length && indents.at(-1) >= indent) indents.pop();
  indents.push(indent);
  const task = number ? null : TASK.exec(words);
  const box = task && (task[1] === " " ? "☐" : "☑");
  const marker = number ? number + "." : box || "•";
  return { kind: "item", marker, depth: depthOf(indents), runs: stylesOf(task ? words.slice(task[0].length) : words) };
}
