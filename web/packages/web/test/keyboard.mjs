// The overlay with nothing but a keyboard, and what a screen reader is told: `node packages/web/test/keyboard.mjs` in
// web/, with Chrome installed. The real overlay on a page of its own; no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { source } from "./source.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

async function open(viewport, locale = "en-US", clock = false) {
  const page = await browser.newPage({ viewport, locale });
  page.setDefaultTimeout(20_000);
  await page.route("https://wink.test/", route =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>App</title><button id=before>Before</button><p style='height:3000px'>App</p><button id=after>After</button>",
    }),
  );
  await page.goto("https://wink.test/");
  if (clock) await page.clock.install();
  await page.evaluate(() => {
    window.sent = [];
    window.rounds = 0;
    window.edits = [];
    window.reach = true;
    window.__testTransport = () => ({
      connect(receive) {
        window.receive = receive;
      },
      async refresh() {
        rounds++;
        return reach;
      },
      get reachable() {
        return reach;
      },
      async send(m) {
        if (!reach) return "unreachable";
        sent.push({ id: m.id, text: m.text });
        return "accepted";
      },
      async edit(m) {
        edits.push(m.text);
        return "accepted";
      },
    });
  });
  await page.addScriptTag({ content: source });
  await page.evaluate(async () => {
    Wink.fonts = false;
    Wink.channel = () => "demo";
    await Wink.start({ channels: { demo: {} } });
  });
  const key = async (...keys) => {
    for (const k of keys) await page.keyboard.press(k);
  };
  // Where the focus is: the page's own, or the overlay's by its option, its class or its text.
  const at = () =>
    page.evaluate(() => {
      const e = document.activeElement,
        i = e?.shadowRoot?.activeElement;
      return !i
        ? "page:" + (e?.id || "")
        : i.matches(".row b")
          ? "row:" + i.textContent
          : i.dataset.option || i.classList[0] || i.localName;
    });
  const until = async want => {
    for (let i = 0; i < 100 && (await at()) !== want; i++) await page.waitForTimeout(20);
    assert.equal(await at(), want);
  };
  const tabTo = async (want, back) => {
    for (let i = 0; i < 40 && (await at()) !== want; i++) await key(back ? "Shift+Tab" : "Tab");
    assert.equal(await at(), want, "Tab reaches it");
  };
  const says = text => page.evaluate(t => Wink.task(t), text);
  return { page, key, at, until, tabTo, says };
}

const sizes = { computer: { width: 1280, height: 800 }, narrow: { width: 420, height: 800 } };

for (const [name, viewport] of Object.entries(sizes))
  test(`from the mark to a task and back, on a ${name} page`, async () => {
    const w = await open(viewport),
      { page, key, at, until, tabTo } = w;
    const taken = await w.says("With the agent");
    await page.evaluate(id => receive({ receipts: [{ id, state: "working", at: new Date().toISOString() }] }), taken);
    await page.evaluate(() => {
      reach = false;
    });
    await w.says("Waiting here");
    await tabTo("mark");
    await key("Enter");
    await until("capture");
    await tabTo("queue");
    await key("Enter");
    await until("sheet");
    // Tab goes round without leaving for the page, and stops at both tasks.
    const seen = new Set();
    for (let i = 0; i < 40; i++) {
      await key("Tab");
      seen.add(await at());
    }
    assert.ok(![...seen].some(s => s.startsWith("page:")), "the focus stays in: " + [...seen].join());
    assert.ok(seen.has("row:Waiting here") && seen.has("row:With the agent") && seen.has("close-queue"), [...seen].join());
    assert.equal(await page.locator(".sheet.shown").count(), 1);
    // Closed, the focus is on what opened it: the bar's button while the bar is there, or else the mark.
    const closed = async () => {
      for (let i = 0; i < 100 && !["mark", "queue"].includes(await at()); i++) await page.waitForTimeout(20);
      assert.ok(["mark", "queue"].includes(await at()), await at());
    };
    const inbox = async () => {
      if ((await at()) === "mark") {
        if (!(await page.locator(".dock.open").count())) await key("Enter");
        await tabTo("queue");
      }
      await key("Enter");
      await until("sheet");
    };
    // One to send: Enter edits it.
    await tabTo("row:Waiting here");
    await key("Enter");
    const words = page.locator(".compose textarea");
    await words.waitFor();
    assert.equal(await words.inputValue(), "Waiting here");
    await key("Escape");
    await closed();
    // One the agent has: Enter opens its conversation, and ‹ goes back to it in the Inbox.
    await inbox();
    await tabTo("row:With the agent");
    await key("Enter");
    await until("say");
    await tabTo("back-reply", true);
    await key("Enter");
    await until("row:With the agent");
    // Its menu is there for the keyboard too.
    await tabTo("row:With the agent");
    await tabTo("more");
    await key("Enter");
    await until("edit");
    await key("ArrowDown");
    assert.equal(await at(), "cancel");
    await key("Escape");
    await until("more");
    // What is redrawn meanwhile does not take the focus away.
    await tabTo("row:With the agent", true);
    await page.evaluate(
      id => receive({ receipts: [{ id, state: "working", at: new Date().toISOString(), step: "Reading", progress: 0.5 }] }),
      taken,
    );
    await page.waitForTimeout(100);
    assert.equal(await at(), "row:With the agent");
    await key("Escape");
    await closed();
    await page.close();
  });

for (const [name, viewport] of Object.entries(sizes))
  test(`a list drawn again stays where it is, with the focus on a task above, on a ${name} page`, async () => {
    const { page, key, at, until, tabTo, says } = await open(viewport);
    await page.evaluate(() => {
      reach = false;
    });
    for (let i = 0; i < 25; i++) await says("Waiting " + i);
    await page.evaluate(() => {
      reach = true;
    });
    const taken = await says("With the agent");
    const working = step =>
      page.evaluate(([id, step]) => receive({ receipts: [{ id, state: "working", at: new Date().toISOString(), step }] }), [taken, step]);
    await working("Starting");
    await tabTo("mark");
    await key("Enter");
    await until("capture");
    await tabTo("queue");
    await key("Enter");
    await until("sheet");
    await page.locator(".row b", { hasText: "With the agent" }).focus();
    await key("Enter");
    await until("say");
    await tabTo("back-reply", true);
    await key("Enter");
    await until("row:With the agent");
    const scrolled = to =>
      page.evaluate(to => {
        let box = document.getElementById("wink-root").shadowRoot.querySelector(".row");
        while (box.scrollHeight <= box.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
        if (to != null) box.scrollTop = to < 0 ? box.scrollHeight : box.scrollTop > 200 ? 0 : box.scrollHeight;
        return Math.round(box.scrollTop);
      }, to);
    const away = await scrolled(1);
    await working("Reading");
    await page.waitForTimeout(150);
    assert.equal(await at(), "row:With the agent");
    assert.equal(await scrolled(), away);
    await page.close();
  });

test("a card beside its bar leaves the page to Tab; one over the page keeps it", async () => {
  for (const [name, viewport] of Object.entries(sizes)) {
    const { page, key, at, until, tabTo } = await open(viewport);
    await tabTo("mark");
    await key("Enter");
    await until("capture");
    await tabTo("chat");
    await key("Enter");
    await page.locator(".compose textarea").waitFor();
    assert.equal(await page.locator(".compose").getAttribute("aria-modal"), String(name === "narrow"));
    let out = false;
    for (let i = 0; i < 20; i++) {
      await key("Tab");
      out ||= (await at()).startsWith("page:");
    }
    assert.equal(out, name === "computer");
    assert.equal(await page.locator(".compose.shown").count(), 1, "and it stays open");
    await page.close();
  }
});

test("everything that is seen has a name", async () => {
  const { page, key, until, says } = await open(sizes.computer);
  await says("A task");
  const nameless = () =>
    page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(e => e.shadowRoot?.querySelector(".dock")).shadowRoot;
      return [...root.querySelectorAll("button,textarea,[role=dialog],[role=button]")]
        .filter(e => e.checkVisibility({ visibilityProperty: true }))
        .filter(
          e =>
            !(
              e.getAttribute("aria-label") ||
              root.getElementById(e.getAttribute("aria-labelledby") || "-")?.textContent ||
              (e.getAttribute("role") !== "dialog" && e.textContent)
            ).trim(),
        )
        .map(e => e.outerHTML.slice(0, 120));
    });
  const press = id => page.locator(`[data-option="${id}"]`).dispatchEvent("click");
  await press("mark");
  assert.deepEqual(await nameless(), []);
  await press("queue");
  assert.deepEqual(await nameless(), []);
  await page.locator(".row").first().dispatchEvent("click");
  assert.deepEqual(await nameless(), []);
  await key("Escape");
  await press("capture");
  await press("zone-whole");
  await page.locator(".compose.shown .hthumb:not(.note)").waitFor();
  assert.deepEqual(await nameless(), []);
  await page.locator(".hthumb:not(.note)").focus();
  await key("Enter");
  await until("close-attachment");
  assert.deepEqual(await nameless(), []);
  await key("Tab");
  await until("close-attachment");
  await key("Escape");
  await until("hthumb");
  await page.close();
});

test("why a task failed is said in Wink's own words, in a browser in Spanish too", async () => {
  const [row, thread, several] = [
    "The agent stopped before finishing. Its log: /tmp/a.log",
    "Cancelled. Its branch wink/a is kept.",
    "Its branches wink/a, wink/b are kept.",
  ];
  const { page, says } = await open(sizes.computer, "es-ES");
  const failed = async (text, code, detail) => {
    const id = await says(text);
    await page.evaluate(
      ([id, code, detail]) =>
        receive({ receipts: [{ id, state: "failed", at: new Date().toISOString(), reason: "as it came", code, detail }] }),
      [id, code, detail],
    );
  };
  await failed("One", "agent_stopped", "/tmp/a.log");
  await failed("Two", "cancelled", "wink/a");
  await failed("Three", "a_newer_one", "x");
  await failed("Four", "cancelled", "wink/a, wink/b");
  for (const id of ["mark", "queue"]) await page.locator(`[data-option="${id}"]`).dispatchEvent("click");
  const of = text => page.locator(".row", { hasText: text });
  await of("One").waitFor();
  assert.ok((await of("One").innerText()).includes(row), await of("One").innerText());
  assert.ok((await of("Three").innerText()).includes("as it came"), "a code it does not know: the words as they came");
  assert.ok((await of("Four").innerText()).includes(several), await of("Four").innerText());
  await of("Two").dispatchEvent("click");
  await page.locator(".replycard .stp.ko").waitFor();
  assert.equal(await page.locator(".replycard .stp.ko").innerText(), thread);
  await page.close();
});

for (const [name, viewport] of Object.entries(sizes))
  test(`a press on a row opens the thread and a secondary click reveals actions in that row on a ${name} page`, async t => {
    const { page, says } = await open(viewport);
    t.after(() => page.close());
    const active = await says("Being handled");
    await page.evaluate(id => receive({ receipts: [{ id, state: "working", at: new Date().toISOString() }] }), active);
    const press = id => page.locator(`[data-option="${id}"]`).click();
    await press("mark");
    await press("queue");
    const row = page.locator(`.row[data-id="${active}"]`);
    await row.locator("small").click();
    await page.locator(".replycard.shown").waitFor();
    await press("back-reply");
    await row.locator("b").click({ button: "right" });
    assert.deepEqual(await row.locator(".rowacts button").allTextContents(), ["Edit", "Cancel"]);
    assert.equal(await page.locator(".menu:visible").count(), 0);
    assert.equal(await page.getByRole("button", { name: /^(Conversation|Refresh)$/ }).count(), 0);
    await row.locator("b").click({ button: "right" });
    assert.equal(await row.locator(".rowacts").count(), 0);
    await row.locator("small").click({ delay: 550 });
    assert.deepEqual(await row.locator(".rowacts button").allTextContents(), ["Edit", "Cancel"]);
    assert.equal(await page.locator(".replycard.shown").count(), 0);
    await row.locator("[data-option=row-edit]").click();
    assert.equal(await page.locator(".compose.shown textarea").inputValue(), "Being handled");
  });

test("when the Inbox appears it refreshes, also when coming back from a thread", async t => {
  const { page, says } = await open(sizes.narrow);
  t.after(() => page.close());
  const id = await says("Being handled");
  await page.evaluate(id => receive({ receipts: [{ id, state: "received", at: new Date().toISOString() }] }), id);
  const roundsTaken = selector =>
    page.evaluate(async sel => {
      const before = rounds;
      document.querySelector("#wink-root").shadowRoot.querySelector(sel).click();
      await Promise.resolve();
      return rounds - before;
    }, selector);
  await roundsTaken("[data-option=mark]");
  assert.equal(await roundsTaken("[data-option=queue]"), 1);
  assert.equal(await roundsTaken("[data-option=tab-working]"), 0);
  await roundsTaken(".row b");
  assert.equal(await roundsTaken("[data-option=back-reply]"), 1);
  assert.equal(await roundsTaken("[data-option=close-queue]"), 0);
});

test("the timer never checks a channel with no work, even without an idle method", async t => {
  const { page } = await open(sizes.narrow, "en-US", true);
  t.after(() => page.close());
  const calls = () => page.evaluate(() => rounds);
  const baseline = await calls();
  await page.clock.runFor(11000);
  assert.equal(await calls(), baseline);
});
