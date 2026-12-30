// What the agent says, drawn: each piece of its words is escaped on its own, and nothing else of it is markup.
import { linesOf } from "./markdown.js";
import { esc } from "./text.js";

// What each text of the open conversation is drawn as: the conversation is looked at every two seconds, and its texts are read once.
const drawn = new Map();

export function markdownHTML(text) {
  if (!drawn.has(text)) drawn.set(text, blocksOf(linesOf(text)).map(blockHTML).join(""));
  return drawn.get(text);
}

export const forgetMarkdown = () => drawn.clear();

// The lines of code that go together are one block.
function blocksOf(lines) {
  const blocks = [];
  for (const line of lines) {
    const last = blocks.at(-1);
    if (line.kind === "code" && last?.kind === "code" && !line.gap) last.code.push(line);
    else blocks.push(line.kind === "code" ? { ...line, code: [line] } : line);
  }
  return blocks;
}

function blockHTML(block) {
  const look = `md md-${block.kind}${block.gap ? " md-gap" : ""}`;
  if (block.kind === "code") return `<div class="${look}">${block.code.map(({ runs }) => esc(runs[0]?.text)).join("\n")}</div>`;
  if (block.kind === "rule") return `<div class="${look}" role="separator"></div>`;
  const words = block.runs.map(runHTML).join("");
  // Each line goes by its own letters, from the right in Arabic or in Hebrew.
  if (block.kind !== "item") return `<div class="${look}" dir="auto">${words}</div>`;
  const mark = `<span class="md-mark">${esc(block.marker)}</span>`;
  return `<div class="${look} md-in${block.depth}" dir="auto">${mark}<span class="md-words">${words}</span></div>`;
}

const TAGS = { bold: "b", italic: "i", strike: "s", code: "code" };

function runHTML(run) {
  let html = esc(run.text);
  for (const [style, tag] of Object.entries(TAGS)) if (run[style]) html = `<${tag}>${html}</${tag}>`;
  return run.link ? `<a href="${esc(run.link)}" target="_blank" rel="noopener noreferrer">${html}</a>` : html;
}
