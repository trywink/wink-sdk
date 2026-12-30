// Two real tabs of one page, in Chrome, with one queue between them: a task goes once, and neither tab loses what the
// other keeps. The relay is a stand-in that both tabs share.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { shipped, source } from "./source.mjs";

let browser;
before(async () => {
  browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
});
after(() => browser?.close());

const until = async (fn, what) => {
  for (let i = 0; i < 400; i++) {
    const value = await fn();
    if (value) return value;
    await new Promise(r => setTimeout(r, 25));
  }
  assert.fail("timeout: " + what);
};

// `relay.answer(message, page)` is what the relay says to a tab's send: "accepted", { newID: true }… or nothing, for no
// connection.
async function tabs(t) {
  const context = await browser.newContext();
  t.after(() => context.close());
  const relay = { answer: () => "accepted", held: [], changes: [] },
    errors = [];
  await context.exposeBinding("toRelay", async ({ page }, message) => {
    const said = await relay.answer(message, page);
    if (said === "accepted" && !relay.held.some(m => m.id === message.id)) relay.held.push(message);
    return said ?? null;
  });
  await context.exposeBinding("changeAtRelay", (_, message) => {
    relay.changes.push(message);
    return "accepted";
  });
  await context.route("https://wink.test/", route =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>App</title><p>App</p>" }),
  );
  const open = async page => {
    await page.goto("https://wink.test/");
    await page.evaluate(() => {
      addEventListener("storage", event => {
        if (window.away) event.stopImmediatePropagation();
      }); // before Wink's own
      window.__testTransport = () => ({
        connect(receive) {
          window.receive = receive;
        },
        async refresh() {
          return true;
        },
        async release() {},
        async send(m, files) {
          const said = await toRelay({
            id: m.id,
            thread: m.thread ?? null,
            text: m.text,
            files: await Promise.all(files.map(f => f[1].text())),
          });
          if (!said) throw new Error("no connection");
          return said;
        },
        edit(m) {
          return changeAtRelay({ id: m.id, text: m.text });
        },
      });
    });
    await page.addScriptTag({ content: source });
    await page.evaluate(async () => {
      Wink.fonts = false;
      Wink.loadSealed = async () => ({ sealedTransport: window.__testTransport });
      await Wink.start({ channels: { demo: { channel: "11".repeat(16), relay: "https://relay.test" } } });
    });
    await until(() => page.evaluate(() => !!window.receive), "the transport");
    await page.evaluate(() => receive({ pairing: "paired", deviceID: "one", presence: { handles: { captures: true } } }));
    await page.evaluate(() => document.getElementById("wink-root").shadowRoot.querySelector('[data-option="queue"]').click());
  };
  const both = [await context.newPage(), await context.newPage()];
  for (const page of both) {
    page.on("pageerror", e => errors.push(e.message));
    await open(page);
  }
  // The texts of the rows a tab shows, and a round of its queue, as when the connection comes back.
  const rows = page =>
    page.evaluate(() =>
      [...document.getElementById("wink-root").shadowRoot.querySelectorAll(".row[data-id]")].map(row => row.textContent).sort(),
    );
  const round = () =>
    Promise.all(
      both.map(page =>
        page.evaluate(() => {
          dispatchEvent(new Event("online"));
        }),
      ),
    );
  return { both, relay, errors, rows, round, open };
}

const task = (page, text, file) =>
  page.evaluate(
    ([words, data]) => Wink.task(words, data ? { files: [new File([data], "a.gif", { type: "image/gif" })] } : {}),
    [text, file],
  );
// Two tabs can be in two processes, where what one writes in localStorage takes a moment to be seen by the other: for
// `ms`, this one sees the queue as it is now.
const behind = (page, ms) =>
  page.evaluate(time => {
    const get = Storage.prototype.getItem,
      mine = key => /^wink-sent/.test(key),
      heard = [];
    const seen = new Map(
      Object.keys(localStorage)
        .filter(mine)
        .map(key => [key, get.call(localStorage, key)]),
    );
    const set = Storage.prototype.setItem;
    Storage.prototype.getItem = function (key) {
      return mine(key) ? (seen.get(key) ?? null) : get.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (mine(key)) seen.set(key, value);
      set.call(this, key, value);
    };
    const hold = event => {
      if (mine(event.key ?? "")) {
        event.stopImmediatePropagation();
        heard.push(event.key);
      }
    };
    addEventListener("storage", hold, true);
    setTimeout(() => {
      Object.assign(Storage.prototype, { getItem: get, setItem: set });
      removeEventListener("storage", hold, true);
      for (const key of heard) dispatchEvent(new StorageEvent("storage", { key, newValue: localStorage.getItem(key) }));
    }, time);
  }, ms);
// A relay that asks for another id for `id` when both tabs have sent it: the first is told, and then the other, which
// has not seen what the first did about it.
function askBoth(relay, id, [, b]) {
  const asked = new Set();
  let all;
  const together = new Promise(go => {
    all = go;
  });
  relay.answer = async (m, page) => {
    if (id() !== m.id) return "accepted";
    asked.add(page);
    if (asked.size === 2) {
      await behind(b, 800);
      all();
    }
    await together;
    if (page === b) await new Promise(go => setTimeout(go, 400));
    return { newID: true, clockOffset: 0 };
  };
  return () => asked.size === 2;
}

const counted = (list, text) => list.filter(row => row.includes(text)).length;

test("asked for another id in both tabs at once, a task goes once, with its file and what was said after it", async t => {
  const {
    both: [a, b],
    relay,
    errors,
    rows,
    round,
  } = await tabs(t);
  relay.answer = () => null;
  const root = await task(a, "the task", "GIF89a-picture");
  await until(async () => counted(await rows(b), "the task") === 1, "the other tab's row");
  await b.evaluate(id => Wink.reply(id, "one thing more"), root);
  // Both tabs hand it before either has an answer, and both are asked for another id.
  const asked = askBoth(relay, () => root, [a, b]);
  await round();
  await until(asked, "both tabs' sends");
  // The first tab sends it again under its new id before the other has its answer.
  await until(async () => {
    await a.evaluate(() => {
      dispatchEvent(new Event("online"));
    });
    return relay.held.length;
  }, "the task");
  await new Promise(r => setTimeout(r, 1000));
  await until(async () => {
    await round();
    return relay.held.length >= 2;
  }, "the task and its reply");
  for (let i = 0; i < 4; i++) {
    await round();
    await new Promise(r => setTimeout(r, 100));
  }
  const sent = relay.held.filter(m => m.text === "the task"),
    reply = relay.held.filter(m => m.text === "one thing more");
  assert.equal(sent.length, 1, "one task: " + JSON.stringify(relay.held));
  assert.notEqual(sent[0].id, root);
  assert.deepEqual(sent[0].files, ["GIF89a-picture"]);
  assert.deepEqual(
    reply.map(m => m.thread),
    [sent[0].id],
    "its reply follows it",
  );
  for (const page of [a, b]) assert.equal(counted(await rows(page), "the task"), 1);
  assert.deepEqual(errors, []);
});

test("asked for another id as it is made, a task goes once though the other tab sends it too", async t => {
  const {
    both: [a, b],
    relay,
    errors,
    rows,
    round,
  } = await tabs(t);
  for (let n = 0; n < 2; n++) {
    let first = null;
    const asked = askBoth(relay, () => first, [a, b]),
      answer = relay.answer;
    relay.answer = (m, page) => {
      first ??= m.id;
      return answer(m, page);
    };
    const made = task(a, "made " + n);
    await until(async () => counted(await rows(b), "made " + n) === 1, "the other tab's row");
    await until(async () => {
      await b.evaluate(() => {
        dispatchEvent(new Event("online"));
      });
      return asked();
    }, "both tabs' sends");
    assert.ok(await made);
    await new Promise(r => setTimeout(r, 800));
    await until(() => relay.held.some(m => m.text === "made " + n), "the task");
    for (let i = 0; i < 3; i++) {
      await round();
      await new Promise(r => setTimeout(r, 60));
    }
    assert.equal(relay.held.filter(m => m.text === "made " + n).length, 1, JSON.stringify(relay.held));
    for (const page of [a, b]) assert.equal(counted(await rows(page), "made " + n), 1);
  }
  assert.deepEqual(errors, []);
});

test("a tab that still has the old row of one that took another id does not bring it back", async t => {
  const {
    both: [a, b],
    relay,
    errors,
    rows,
    round,
  } = await tabs(t);
  relay.answer = () => null;
  const root = await task(a, "the task");
  await until(async () => counted(await rows(b), "the task") === 1, "the other tab's row");
  const [old] = await b.evaluate(() => JSON.parse(localStorage.getItem("wink-sent")));
  relay.answer = m => (m.id === root ? { newID: true, clockOffset: 0 } : null);
  await a.evaluate(() => {
    dispatchEvent(new Event("online"));
  });
  await until(() => a.evaluate(id => !JSON.parse(localStorage.getItem("wink-sent")).some(row => row.id === id), root), "the new id");
  // What a change made to the old row in the other tab writes, when it had not heard.
  await b.evaluate(row => {
    localStorage.setItem("wink-sent:" + row.id, JSON.stringify({ at: Date.now(), row }));
  }, old);
  relay.answer = m => (m.id === root ? { newID: true, clockOffset: 0 } : "accepted");
  for (const page of [a, b])
    await until(async () => {
      await round();
      return counted(await rows(page), "the task") === 1;
    }, "one row");
  await until(() => relay.held.length, "the task");
  await new Promise(r => setTimeout(r, 200));
  assert.equal(relay.held.length, 1);
  for (const page of [a, b]) assert.equal(counted(await rows(page), "the task"), 1);
  assert.deepEqual(errors, []);
});

test("a tab that writes the list before it has seen a new row does not take it away", async t => {
  const {
    both: [a, b],
    relay,
    errors,
    rows,
    open,
  } = await tabs(t);
  relay.answer = () => null;
  await task(a, "the first");
  await until(async () => counted(await rows(b), "the first") === 1, "the first row");
  const old = await b.evaluate(() => localStorage.getItem("wink-sent"));
  await task(a, "the second");
  await until(async () => counted(await rows(b), "the second") === 1, "the second row");
  await b.evaluate(list => {
    localStorage.setItem("wink-sent", list);
  }, old); // as a write that crossed with it
  await new Promise(r => setTimeout(r, 200));
  await task(b, "the third");
  await until(async () => counted(await rows(a), "the third") === 1, "the third row");
  for (const page of [a, b])
    for (const text of ["the first", "the second", "the third"]) assert.equal(counted(await rows(page), text), 1, text);
  for (const page of [a, b]) await open(page);
  for (const page of [a, b])
    for (const text of ["the first", "the second", "the third"]) assert.equal(counted(await rows(page), text), 1, text + ", opened again");
  assert.deepEqual(errors, []);
});

test("both tabs making tasks at once keep them all", async t => {
  const { both, relay, errors, rows } = await tabs(t);
  relay.answer = () => null;
  const names = [];
  for (let n = 0; n < 6; n++) {
    await Promise.all(
      both.map((page, tab) =>
        Promise.all(
          [0, 1, 2].map(k => {
            const name = `<${tab}-${n}-${k}>`;
            names.push(name);
            return task(page, name);
          }),
        ),
      ),
    );
  }
  for (const page of both)
    await until(async () => {
      const seen = await rows(page);
      return names.every(name => counted(seen, name) === 1);
    }, "all of them");
  assert.deepEqual(errors, []);
});

// The user cancels it from its row.
const cancel = page =>
  page.evaluate(async () => {
    const root = document.getElementById("wink-root").shadowRoot,
      wait = () => new Promise(r => setTimeout(r, 200));
    root.querySelector(".row[data-id]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await wait();
    root.querySelector('.row[data-id] [data-option="row-cancel"]').click();
    await wait();
    root.querySelector('.asking:not([hidden]) [data-option="ask-yes"]')?.click();
  });

test("a page brought back whole learns what was cancelled meanwhile", async t => {
  const {
    both: [a, b],
    relay,
    errors,
    rows,
  } = await tabs(t);
  relay.answer = () => null;
  await task(a, "the task");
  await until(async () => counted(await rows(b), "the task") === 1, "the row");
  // While it was put away nothing was told to it.
  await a.evaluate(() => {
    window.away = true;
  });
  await cancel(b);
  await until(async () => counted(await rows(b), "the task") === 0, "cancelled");
  await new Promise(r => setTimeout(r, 200));
  await b.close();
  relay.answer = () => "accepted";
  await a.evaluate(() => {
    window.away = false;
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  for (let i = 0; i < 3; i++) {
    await a.evaluate(() => {
      dispatchEvent(new Event("online"));
    });
    await new Promise(r => setTimeout(r, 100));
  }
  assert.deepEqual(relay.held, []);
  assert.equal(counted(await rows(a), "the task"), 0);
  assert.deepEqual(errors, []);
});

test("with little room left the notes of each change give it to the list", async t => {
  const {
    both: [a, b],
    relay,
    errors,
  } = await tabs(t);
  await b.close();
  relay.answer = () => null;
  const free = 4000;
  await a.evaluate(room => {
    let size = 1_000_000,
      n = 0;
    localStorage.setItem("kept", "x".repeat(room));
    while (size >= 1) {
      try {
        localStorage.setItem("app" + n++, "x".repeat(size));
      } catch {
        size = Math.floor(size / 2);
      }
    }
    localStorage.removeItem("kept");
  }, free);
  for (let n = 0; n < 24; n++) await a.evaluate(n => Promise.race([Wink.task("task " + n), new Promise(r => setTimeout(r, 60))]), n);
  const list = await a.evaluate(() => localStorage.getItem("wink-sent"));
  assert.ok(list.length > free * 0.85, `${list.length} of ${free}: ${JSON.parse(list).length} tasks`);
  assert.deepEqual(errors, []);
});

// The card of a waiting task open in one tab, with its words changed, while the other tab has it on its way.
async function changedWhileTheOtherSends(t, said) {
  const {
    both: [a, b],
    relay,
    errors,
    rows,
    round,
  } = await tabs(t);
  relay.answer = () => null;
  const id = await task(a, "as it was");
  await until(async () => counted(await rows(b), "as it was") === 1, "the other tab's row");
  await until(
    () =>
      a.evaluate(id => {
        const row = document.getElementById("wink-root").shadowRoot.querySelector(`.row[data-id="${id}"]`);
        return row && !row.querySelector(".spin");
      }, id),
    "a row at rest",
  );
  await a.evaluate(id => {
    const root = document.getElementById("wink-root").shadowRoot;
    root.querySelector(`.row[data-id="${id}"]`).click();
    const box = root.querySelector("textarea");
    box.value = "as it was, and more";
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }, id);
  let answer;
  const again = []; // what the first tab hands, which the other has already sent
  relay.answer = (m, page) => {
    if (page === a) again.push(m.text);
    return page === b && !answer
      ? new Promise(go => {
          answer = () => go(said);
        })
      : "accepted";
  };
  await b.evaluate(() => {
    dispatchEvent(new Event("online"));
  });
  await until(() => answer, "the other tab's send");
  return {
    a,
    b,
    answer: () => answer(),
    again,
    press: () =>
      a.evaluate(() => {
        document.getElementById("wink-root").shadowRoot.querySelector('[data-option="send"]').click();
      }),
    async arrives(what) {
      const last = () => [...relay.held, ...relay.changes].at(-1)?.text;
      for (let i = 0; i < 40 && last() !== "as it was, and more"; i++) {
        await round();
        await new Promise(go => setTimeout(go, 50));
      }
      assert.equal(last(), "as it was, and more", what + ": " + JSON.stringify([relay.held, relay.changes]));
      // The rows kept, in each tab's own eyes: the card of the first has closed the queue.
      const kept = page =>
        page.evaluate(() => {
          const ids = new Map(JSON.parse(localStorage["wink-sent"]).map(x => [x.id, x]));
          for (const key of Object.keys(localStorage).filter(key => key.startsWith("wink-sent:"))) {
            const { row } = JSON.parse(localStorage[key]),
              id = key.slice(10);
            row ? ids.set(id, row) : ids.delete(id);
          }
          return [...ids.values()].map(x => x.text + (x.changed || x.unsent ? ", to go" : ""));
        });
      for (const page of [a, b]) {
        let list;
        await until(async () => (list = await kept(page)).join() === "as it was, and more", "one row, with the new words").catch(() =>
          assert.fail("the rows: " + JSON.stringify(list)),
        );
      }
      assert.deepEqual(errors, []);
    },
  };
}

test("a change in a card goes, though this tab does not see yet that the other sent it", async t => {
  const { a, b, answer, press, arrives, again } = await changedWhileTheOtherSends(t, "accepted");
  await behind(a, 1200);
  answer();
  await until(
    () =>
      b.evaluate(() => {
        const list = Object.keys(localStorage).filter(key => key.startsWith("wink-sent:"));
        return list.some(key => JSON.parse(localStorage[key]).row?.unsent === undefined);
      }),
    "the answer noted",
  );
  await press();
  await arrives("pressed after the answer");
  assert.deepEqual(again, [], "what the other tab sent does not go again from this one");
});

test("a change in a card goes, though the tab that sent it does not see it yet as the answer comes", async t => {
  const { b, answer, press, arrives } = await changedWhileTheOtherSends(t, "accepted");
  await behind(b, 1200);
  await press();
  await new Promise(go => setTimeout(go, 200));
  answer();
  await arrives("pressed before the answer");
});

test("a change in a card goes, though the other tab is asked for another id", async t => {
  const { answer, press, arrives } = await changedWhileTheOtherSends(t, { newID: true, clockOffset: 0 });
  answer();
  await press();
  await arrives("another id");
});

test("a sealed reply survives localStorage falling behind the durable cursor", async t => {
  const {
    both: [a, b],
    open,
    relay,
    errors,
  } = await tabs(t);
  await b.close();
  const first = await task(a, "first");
  const old = await a.evaluate(() => {
    const rows = JSON.parse(localStorage["wink-sent"]);
    rows[0].unsent = true;
    return {
      "wink-sent": JSON.stringify(rows),
      ["wink-sent:" + rows[0].id]: JSON.stringify({ at: Date.now() - 10, row: rows[0] }),
    };
  });
  const second = await task(a, "second");
  const accepted = await a.evaluate(
    id =>
      receive({
        receipts: [{ id, state: "done", reply: "finished" }],
        entries: [{ id: "note1", kind: "note", thread: id, text: "kept" }],
      }),
    first,
  );
  assert.equal(accepted, true);
  await a.evaluate(previous => {
    localStorage.clear();
    for (const [key, value] of Object.entries(previous)) localStorage.setItem(key, value);
  }, old);
  await open(a);
  const state = await a.evaluate(() => ({
    rows: window.__overlay.rows().map(({ id, unsent }) => [id, !!unsent]),
    receipt: Object.values(JSON.parse(localStorage["wink-receipts"] || "{}"))[0],
    notes: Object.values(JSON.parse(localStorage["wink-threads"] || "{}"))[0]?.entries,
  }));
  assert.deepEqual(state.rows, [
    [second, false],
    [first, false],
  ]);
  assert.equal(state.receipt.reply, "finished");
  assert.equal(state.notes[first][0].text, "kept");
  assert.equal(relay.held.length, 2);
  // A later removal recorded in this copy must not be undone by another load.
  await a.evaluate(() => {
    localStorage.setItem("wink-sent", "[]");
    for (const key of Object.keys(localStorage)) if (key.startsWith("wink-sent:")) localStorage.removeItem(key);
  });
  await open(a);
  assert.deepEqual(await a.evaluate(() => window.__overlay.rows()), []);
  await a.evaluate(() => localStorage.clear());
  await open(a);
  assert.equal(await a.evaluate(() => localStorage.getItem("wink-receipts")), null);
  const latest = await task(a, "after clearing the page");
  await open(a);
  assert.deepEqual(await a.evaluate(() => window.__overlay.rows().map(row => row.id)), [latest]);
  assert.deepEqual(errors, []);
});

test("a sealed reply cannot be acknowledged on a failed IndexedDB commit", async t => {
  const {
    both: [a, b],
    errors,
  } = await tabs(t);
  await b.close();
  const id = await task(a, "delivery");
  const accepted = await a.evaluate(async id => {
    const { store } = window.__overlay;
    const commit = store.commit;
    const reply = { receipts: [{ id, state: "done", reply: "finished" }] };
    store.commit = async () => {
      throw new Error("storage full");
    };
    const failed = await receive(reply);
    store.commit = commit;
    return [failed, await receive(reply)];
  }, id);
  assert.deepEqual(accepted, [false, true]);
  assert.deepEqual(errors, []);
});

test("full storage during delivery recovery only pauses the affected channel until reload", async t => {
  const {
    both: [a, b],
    open,
    relay,
    errors,
  } = await tabs(t);
  await b.close();
  const id = await task(a, "once");
  const blockWrite = prefix => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith(prefix)) throw new DOMException("full", "QuotaExceededError");
      return put.call(this, key, value);
    };
  };
  await a.evaluate(blockWrite, "wink-delivery:");
  assert.equal(await a.evaluate(id => receive({ receipts: [{ id, state: "done", reply: "stored" }] }), id), false);
  for (const prefix of ["wink-sent", "wink-delivery:"]) {
    await a.goto("https://wink.test/");
    await a.evaluate(() => {
      const row = JSON.parse(localStorage["wink-sent"])[0];
      row.unsent = true;
      localStorage.clear();
      localStorage.setItem("wink-sent", JSON.stringify([row]));
    });
    await a.evaluate(blockWrite, prefix);
    await a.addScriptTag({ content: shipped });
    await a.evaluate(async () => {
      Wink.fonts = false;
      window.connected = [];
      const relay = "https://relay.test";
      Wink.loadSealed = async () => ({
        sealedTransport: ({ channel }) => ({
          connect() {
            window.connected.push(channel);
          },
          refresh: async () => true,
          send: async m => toRelay({ id: m.id, text: m.text }),
        }),
      });
      const entry = channel => ({ channel: channel.repeat(16), relay });
      await Wink.start({ channels: { demo: entry("11"), other: entry("22") } });
      if (!document.getElementById("wink-root")) throw new Error("overlay did not mount");
      dispatchEvent(new Event("online"));
      Wink.channel = () => "other";
      dispatchEvent(new Event("online"));
    });
    await until(() => a.evaluate(() => window.connected.length), "the other channel");
    assert.deepEqual(await a.evaluate(() => window.connected), ["22".repeat(16)]);
  }
  await open(a);
  assert.deepEqual(await a.evaluate(() => window.__overlay.rows().map(row => [row.id, !!row.unsent])), [[id, false]]);
  assert.equal(await a.evaluate(() => Object.values(JSON.parse(localStorage["wink-receipts"]))[0].reply), "stored");
  assert.equal(relay.held.length, 1);
  assert.deepEqual(errors, []);
});
