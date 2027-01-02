// A conversation takes the room that the Inbox takes: all that there is for a panel, and no more than its words need.
// `node packages/web/test/conversation-room.mjs` in web/, with Chrome installed. The real overlay on a page of its own; no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { openConversation, say } from "./open-conversation.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

const lines = count => ({ text: "The agent explains what it saw and what it would do.\n".repeat(count).trim() });

/** The conversation of a new task in which the agent says `count` lines. */
const conversation = (viewport, count, safe) => openConversation(browser, viewport, lines(count), { step: "Looking at it", safe });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 1000 },
]) {
  const size = `${viewport.width}×${viewport.height}`;
  test(`a long one fills the page, at ${size}`, async () => {
    const page = await conversation(viewport, 90);
    const seen = await page.evaluate(() => {
      const root = document.activeElement.shadowRoot;
      const card = root.querySelector(".replycard").getBoundingClientRect();
      const talk = root.querySelector(".talk");
      const words = getComputedStyle(root.querySelector(".msg.q .bub"));
      const step = getComputedStyle(root.querySelector(".stp"));
      return {
        height: card.height,
        bottom: card.bottom,
        scrolls: talk.scrollHeight > talk.clientHeight,
        words: words.fontSize,
        step: step.fontSize,
      };
    });
    assert.ok(seen.scrolls && seen.height > viewport.height * 0.85 && seen.bottom <= viewport.height, JSON.stringify(seen));
    assert.deepEqual([seen.words, seen.step], ["14px", "12px"], "what it says is larger than what it is doing");
    await page.close();
  });
  test(`a short one is as tall as its words, at ${size}`, async () => {
    const page = await conversation(viewport, 1);
    const card = await page.locator(".replycard").boundingBox();
    assert.ok(card.height < 450, JSON.stringify(card));
    await page.close();
  });
}

test("a long one stays inside the safe area of a phone", async () => {
  const page = await conversation({ width: 393, height: 852 }, 90, { top: 59, bottom: 34 });
  const card = await page.locator(".replycard").boundingBox();
  assert.ok(card.height > 700 && card.y >= 59 && card.y + card.height <= 852 - 34, JSON.stringify(card));
  await page.close();
});

test("a short one that comes after a long one goes straight to its place", async () => {
  const page = await conversation({ width: 1280, height: 1000 }, 90);
  await say(page, lines(1));
  const [arrival, place] = await page.evaluate(async () => {
    const root = document.activeElement.shadowRoot;
    const card = root.querySelector(".replycard");
    const nextPicture = () => new Promise(requestAnimationFrame);
    root.querySelector('[data-option="previous-reply"]').click();
    while (!card.classList.contains("resizing")) await nextPicture();
    const arrival = card.style.top;
    while (card.classList.contains("resizing")) await nextPicture();
    dispatchEvent(new Event("resize")); // places it again
    return [arrival, card.style.top];
  });
  assert.equal(arrival, place);
  await page.close();
});

test("the screen's keyboard waits for a tap on the field, and a keyboard of keys does not", async () => {
  const viewport = { width: 390, height: 844 };
  for (const hasTouch of [true, false]) {
    const page = await openConversation(browser, viewport, lines(3), { hasTouch });
    const isWriting = () => page.evaluate(() => document.activeElement.shadowRoot?.activeElement?.localName === "textarea");
    assert.equal(await isWriting(), !hasTouch);
    if (hasTouch) await page.locator("textarea.say").tap();
    assert.equal(await isWriting(), true);
    await page.close();
  }
});

for (const [width, height, safe, expected, hasTouch = false] of [
  [320, 568, { top: 24, bottom: 16 }, { x: 16, y: 32, width: 288 }],
  [390, 844, { top: 59, left: 40, right: 8, bottom: 34 }, { x: 40, y: 67, width: 334 }],
  [390, 844, { top: 0, left: 8, right: 40 }, { x: 16, y: 8, width: 334 }],
  [844, 390, { bottom: 21, left: 47, right: 47 }, { x: 202, y: 8, width: 440 }, true],
  [473, 340, { top: 24, bottom: 34, left: 40, right: 8 }, { x: 40, y: 32, width: 417 }, true],
]) {
  test(`the free conversation and Inbox clear the safe area at ${width} with left inset ${safe.left ?? 0}`, async () => {
    const page = await openConversation(browser, { width, height }, lines(3), { safe, hasTouch });
    try {
      if (hasTouch) {
        await page.evaluate(() => {
          const meta = document.createElement("meta");
          meta.name = "viewport";
          meta.content = "width=device-width, initial-scale=1, viewport-fit=cover";
          document.head.append(meta);
        });
        await page.waitForFunction(w => document.documentElement.clientWidth === w, width);
      }
      const conversation = page.locator(".replycard.shown");
      await conversation.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      const frame = await conversation.boundingBox();
      assert.deepEqual({ x: frame.x, y: frame.y, width: frame.width }, expected);
      assert.ok(frame.y + frame.height <= height - (safe.bottom ?? 0) - 12);
      await page.locator('[data-option="back-reply"]').click();
      await page.locator(".replycard.shown").waitFor({ state: "hidden" });
      const sheet = page.locator(".sheet.shown");
      await sheet.waitFor();
      await sheet.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      const rect = await sheet.boundingBox();
      assert.deepEqual({ x: rect.x, y: rect.y, width: rect.width }, expected);
      assert.ok(rect.y + rect.height <= height - (safe.bottom ?? 0) - 12);
    } finally {
      await page.close();
    }
  });
}

test("unknown conversation entries do not become notes or displace known entries from storage", async t => {
  const page = await openConversation(browser, { width: 390, height: 844 }, { text: "Original question" });
  t.after(() => page.close());
  const kept = await page.evaluate(async () => {
    const saved = () => JSON.parse(localStorage.getItem("wink-threads")).demo.entries;
    const [thread] = Object.keys(saved());
    const entry = (index, kind, text) => ({
      id: "29991231T000001Z-" + String(index).padStart(4, "0"),
      thread,
      at: new Date().toISOString(),
      by: "Agent",
      kind,
      text,
    });
    const future = Array.from({ length: 201 }, (_, i) => entry(i + 1, "future", "Not a note"));
    await receive({ entries: [entry(0, "note", "First note"), ...future, entry(202, "note", "Last note")] });
    return saved()[thread].map(e => e.text);
  });
  assert.deepEqual(kept, ["Original question", "First note", "Last note"]);
  // A tab running an earlier release may already have written an unknown entry.
  await page.evaluate(() => {
    const key = "wink-threads";
    const data = JSON.parse(localStorage.getItem(key));
    const [entries] = Object.values(data.demo.entries);
    entries.push({ ...entries.at(-1), id: "29991231T000002Z-0000", kind: "future", text: "Not a note" });
    const newValue = JSON.stringify(data);
    localStorage.setItem(key, newValue);
    dispatchEvent(new StorageEvent("storage", { key, newValue }));
  });
  const conversation = await page.locator(".talk").innerText();
  assert.match(conversation, /First note/);
  assert.match(conversation, /Last note/);
  assert.doesNotMatch(conversation, /Not a note/);
});

for (const [width, height, safe, expected] of [
  [390, 844, {}, { x: 16, y: 8, width: 358 }],
  [390, 844, { top: 59, left: 40, right: 8, bottom: 34 }, { x: 40, y: 67, width: 334 }],
  [320, 568, { top: 24, bottom: 16 }, { x: 16, y: 32, width: 288 }],
]) {
  test(`the free composer clears the safe area and reserves five lines at ${width} with top inset ${safe.top ?? 0}`, async t => {
    const page = await conversation({ width, height }, 1, safe);
    t.after(() => page.close());
    await page.emulateMedia({ reducedMotion: "reduce" });
    const press = id => page.locator(`[data-option="${id}"]`).click();
    await press("back-reply");
    await press("close-queue");
    if (!(await page.locator(".dock.open").count())) await press("mark");
    await press("chat");
    const card = page.locator(".compose.shown");
    const editor = card.locator("textarea");
    await editor.fill("Check title");
    const rect = await card.boundingBox();
    assert.deepEqual({ x: rect.x, y: rect.y, width: rect.width }, expected);
    const send = card.locator("[data-option=send]");
    const first = await send.boundingBox();
    // Five lines at Inter 16 take 97 logical pixels. The two 8 px insets include the border.
    assert.equal((await editor.boundingBox()).height, 113);
    assert.equal(first.height, 36);
    assert.ok(
      await send.evaluate(button => {
        const { x, y, width, bottom } = button.getBoundingClientRect();
        const target = py =>
          button
            .getRootNode()
            .elementFromPoint(x + width / 2, py)
            ?.closest("button");
        return target(y - 3) === button && target(bottom + 3) === button;
      }),
    );
    await editor.fill("1\n2\n3\n4\n5");
    assert.ok(await editor.evaluate(e => e.scrollHeight <= e.clientHeight));
    await editor.fill("1\n2\n3\n4\n5\n6");
    assert.ok(await editor.evaluate(e => e.scrollHeight > e.clientHeight));
    assert.deepEqual(await send.boundingBox(), first);
  });
}

test("the working indicator never changes the scroll range as the keyboard opens", async t => {
  const page = await openConversation(browser, { width: 756, height: 469 }, { ...lines(40), kind: "note" });
  t.after(() => page.close());
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const sizes = await page.locator(".talk").evaluate(box => {
    const spin = box
      .querySelector(".stp .spin")
      .getAnimations({ subtree: true })
      .find(a => a.animationName === "wk-spin");
    spin.pause();
    const turn = spin.effect.getTiming().duration;
    const viewport = window.visualViewport;
    const resize = height => {
      Object.defineProperty(viewport, "height", { configurable: true, value: height });
      viewport.dispatchEvent(new Event("resize"));
    };
    spin.currentTime = 0;
    box.scrollTop = box.scrollHeight;
    resize(410);
    const before = box.scrollHeight;
    // One pixel of rounding still leaves us at the bottom.
    box.scrollTop = before - box.clientHeight - 1;
    spin.currentTime = turn / 8;
    resize(360);
    const after = box.scrollHeight;
    return { before, after, gap: after - box.clientHeight - box.scrollTop, top: box.scrollTop };
  });
  assert.ok(sizes.top > 0 && sizes.gap <= 2, JSON.stringify(sizes));
  assert.equal(sizes.before, sizes.after, JSON.stringify(sizes));
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await page.locator(".talk .stp .spin").evaluate(el => el.getAnimations({ subtree: true }).length), 0);
});

test("closing a conversation outside the pager folds the Inbox to the mark", async t => {
  const page = await conversation({ width: 844, height: 600 }, 1);
  t.after(() => page.close());
  const close = page.locator('[data-option="close-reply"]');
  assert.equal(await close.isVisible(), false);
  const draft = page.locator("textarea.say");
  await draft.fill("Later");
  // A second tab moves the open task to To send. The change to its row takes precedence over the shared list.
  const key = await page.evaluate(() => {
    const [row] = JSON.parse(localStorage.getItem("wink-sent"));
    const key = "wink-sent:" + row.id;
    const newValue = JSON.stringify({ at: Date.now(), row: { ...row, unsent: true } });
    localStorage.setItem(key, newValue);
    dispatchEvent(new StorageEvent("storage", { key, newValue, storageArea: localStorage }));
    return key;
  });
  await close.click();
  await page.locator(".replycard.shown").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".sheet.shown, .dock.open").count(), 0);
  assert.ok(await page.locator('[data-option="mark"]').isVisible());
  assert.equal(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).row.unsent, key), true);
  // When the task returns to the pager, its draft is still there.
  await page.evaluate(key => {
    localStorage.removeItem(key);
    dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  }, key);
  await page.locator('[data-option="mark"]').click();
  await page.locator('[data-option="queue"]').click();
  await page.locator(".row b").first().click();
  await draft.waitFor();
  assert.equal(await draft.inputValue(), "Later");
  assert.equal(await close.isVisible(), false);
});

test("the compact Inbox keeps the computer–agent link when the quota fits", async t => {
  const page = await conversation({ width: 320, height: 568 }, 1);
  t.after(() => page.close());
  await page.locator('[data-option="back-reply"]').click();
  const sheet = page.locator(".sheet.shown");
  await sheet.waitFor();
  const rows = await sheet.evaluate(el => {
    const header = el.querySelector(".head");
    const title = header.querySelector("h2");
    const link = header.querySelector(".host-pair .linkage");
    // Include wider fallback font metrics even on hosts with a narrow system font.
    return [0, 1].flatMap(spacing => {
      title.style.letterSpacing = spacing + "px";
      return [1, 1.25].flatMap(size => {
        el.closest(".stage").style.setProperty("--wk-size", size);
        return ["", "99%", "100%"].map(quota => {
          header.querySelector(".queueQuota").textContent = quota;
          return { spacing, size, quota, link: link.offsetWidth, clipped: title.scrollWidth > title.clientWidth };
        });
      });
    });
  });
  await page.setViewportSize({ width: 300, height: 568 });
  await page.waitForFunction(() => window.innerWidth === 300);
  const title = sheet.locator(".head h2");
  for (const size of [1, 1.25]) {
    await sheet.evaluate((el, scale) => {
      el.closest(".stage").style.setProperty("--wk-size", scale);
      el.querySelector(".head h2").style.letterSpacing = "";
      el.querySelector(".queueQuota").textContent = "100%";
    }, size);
    assert.ok(await title.evaluate(el => el.scrollWidth <= el.clientWidth), "the title fits at 300 and scale " + size);
  }
  for (const row of rows) {
    if (row.size === 1) assert.equal(row.link, 14, JSON.stringify(row));
    assert.equal(row.clipped, false, JSON.stringify(row));
  }
});
