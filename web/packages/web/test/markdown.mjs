// The Markdown of what the agent says: read as ui/markdown.json has it, as in every SDK, and drawn with nothing else of it as markup.
// `node packages/web/test/markdown.mjs` in web/, with Chrome installed. No network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { firstWords, linesOf, plainWords } from "../src/markdown.js";
import { openConversation } from "./open-conversation.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

const { cases } = JSON.parse(readFileSync(new URL("../../../../ui/markdown.json", import.meta.url), "utf8"));
const inTable = ({ runs, ...line }) => ({
  ...line,
  runs: runs.map(({ text, link, ...styles }) => [text, ...Object.keys(styles), ...(link ? [link] : [])]),
});

test("the Markdown of the table is read as it says", () => {
  for (const { text, lines } of cases) assert.deepEqual(linesOf(text).map(inTable), lines, text);
});

test("a row of the Inbox has the words without their marks", () => {
  assert.equal(firstWords("\n## **What** to do?\nMore"), "What to do?");
  assert.equal(plainWords("Looking at `Card.swift`\n- **one**\n- two"), "Looking at Card.swift one two");
  assert.equal(firstWords("```\n```"), "");
});

// The longest texts that there can be, of what would be tried again and again.
const spaces = " ".repeat(8_000);
const SLOW = [
  ...["*a ", "[a](", "**a* ", "`a``", "_a __b ", "| a ", "[", "![", "\\"].map(piece => piece.repeat(16_000 / piece.length)),
  `# ${spaces}a${spaces}\u2028b`,
  `# a${" #".repeat(8_000)} b`,
  `|\n${spaces}${spaces}x|`,
  `~~~${"~".repeat(16_000)}\``,
  `${"[".repeat(16_000)}](https://example.com)`,
  `https://example.com/${")".repeat(16_000)}`,
  `https://example.com/${").".repeat(8_000)}a`,
  `https://example.com/${".".repeat(16_000)}a`,
];

test("no text takes long to read", () => {
  for (const text of SLOW) {
    const start = performance.now();
    linesOf(text);
    assert.ok(performance.now() - start < 1_000, text.slice(0, 20));
  }
});

test("a line goes by its own letters", async () => {
  const page = await openConversation(browser, { width: 390, height: 844 }, { text: "- one\n- عنصر **أول**\n> קישור" });
  const lines = await page.evaluate(() =>
    [...document.activeElement.shadowRoot.querySelectorAll(".msg.q .md")].map(line => {
      const [mark, words] = [...line.querySelectorAll("span")].map(part => part.getBoundingClientRect().left);
      return [getComputedStyle(line).direction, mark < words ? "mark, words" : mark > words ? "words, mark" : ""];
    }),
  );
  assert.deepEqual(lines, [
    ["ltr", "mark, words"],
    ["rtl", "words, mark"],
    ["rtl", ""],
  ]);
  await page.close();
});

test("a conversation draws it, and only it", async () => {
  const text = cases.map(({ text }) => text).join("\n\n");
  const page = await openConversation(browser, { width: 390, height: 844 }, { text }, { step: "Reading `Card.swift`" });
  const seen = await page.evaluate(() => {
    const bubble = document.activeElement.shadowRoot.querySelector(".msg.q .bub");
    const drawn = [...bubble.querySelectorAll(".md *, .md")];
    const look = selector => getComputedStyle(bubble.querySelector(selector));
    return {
      tags: [...new Set(drawn.map(e => e.localName))].sort(),
      attributes: [...new Set(drawn.flatMap(e => e.getAttributeNames()))].sort(),
      links: [...bubble.querySelectorAll("a")].map(a => [a.protocol, a.target, a.rel].join(" ")),
      bold: look(".md b").fontWeight,
      italic: look(".md i").fontStyle,
      code: look(".md code").fontFamily,
      isWide: bubble.scrollWidth > bubble.clientWidth,
      words: bubble.innerText,
    };
  });
  assert.deepEqual(seen.tags, ["a", "b", "code", "div", "i", "s", "span"]);
  assert.deepEqual(seen.attributes, ["class", "dir", "href", "rel", "role", "target"]);
  assert.ok(seen.links.length > 2 && seen.links.every(link => link === "https: _blank noopener noreferrer"), seen.links.join());
  assert.deepEqual([seen.bold, seen.italic], ["600", "italic"]);
  assert.match(seen.code, /monospace/);
  assert.ok(!seen.isWide, "nothing goes out of its bubble");
  assert.ok(seen.words.includes("<img src=x onerror=alert(1)>") && !seen.words.includes("**What"), seen.words);
  await page.close();
});
