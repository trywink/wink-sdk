// Stopping a voice note gives the editor back with the words, the capture and the note: the same walk as
// ios/Tests/WinkTests/VoiceNoteTests.swift on iOS. `node packages/web/test/voice-note.mjs` in web/, with Chrome installed.
// The real overlay on a page of its own; no microphone and no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { source } from "./source.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

async function open() {
  const page = await browser.newPage();
  page.setDefaultTimeout(20_000);
  await page.route("https://wink.test/", route =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>App</title><p>App</p>" }),
  );
  await page.goto("https://wink.test/");
  await page.evaluate(() => {
    window.sent = [];
    window.__testTransport = () => ({
      connect(receive) {
        window.receive = receive;
      },
      async refresh() {
        return true;
      },
      async send(manifest, files) {
        sent.push({ id: manifest.id, thread: manifest.thread ?? null, text: manifest.text, files: files.map(f => f[0]) });
        return "accepted";
      },
    });
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        async getUserMedia() {
          const track = {
            kind: "audio",
            readyState: "live",
            stop() {
              this.readyState = "ended";
            },
            addEventListener() {},
            removeEventListener() {},
          };
          return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
        },
      },
    });
    window.AudioContext = window.webkitAudioContext = null;
    window.MediaRecorder = class {
      static isTypeSupported(type) {
        return type.startsWith("audio/webm");
      }
      constructor(stream, options) {
        this.stream = stream;
        this.mimeType = options.mimeType;
        this.state = "inactive";
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        setTimeout(() => {
          this.ondataavailable({ data: new Blob(["voice"]) });
          this.onstop?.();
        });
      }
    };
  });
  await page.addScriptTag({ content: source });
  await page.evaluate(async () => {
    Wink.fonts = false;
    Wink.channel = () => "demo";
    await Wink.start({ channels: { demo: {} } });
  });
  const opt = id => page.locator(`[data-option="${id}"]`);
  // The overlay's own handlers, without its animations.
  const press = id => opt(id).dispatchEvent("click");
  return { page, opt, press, words: page.locator(".compose textarea"), sent: () => page.evaluate(() => sent) };
}

// Words, a capture and a voice note, stopped: the editor is back with the three and nothing has gone.
async function stopped({ page, opt, press, words, sent }) {
  const before = (await sent()).length;
  await press("capture");
  await press("zone-whole");
  await words.fill("Before");
  await press("voice");
  await opt("voice-stop").waitFor();
  assert.equal(await words.isVisible(), false, "the note takes the field's place while it records");
  await press("voice-stop");
  await words.waitFor();
  assert.equal(await words.inputValue(), "Before");
  assert.equal(await page.locator(".compose h2").textContent(), "Capture ready");
  for (const name of ["View · Capture", "View · Voice note"])
    assert.ok(await page.getByRole("button", { name, exact: true }).isVisible(), name);
  assert.equal(await opt("voice").isVisible(), false, "one note at a time");
  assert.equal((await sent()).length, before, "stopping sends nothing");
}

test("words, capture, voice, stop, more words, send", async () => {
  const w = await open();
  await stopped(w);
  await w.words.press("End");
  await w.page.keyboard.type(" and after");
  await w.press("send");
  await w.page.waitForFunction(() => sent.length === 1);
  const [one] = await w.sent();
  assert.equal(one.text, "Before and after");
  assert.deepEqual(one.files, ["page.html", "strokes.svg", "voice.webm"]);
  await w.page.close();
});

test("words, capture, voice, stop, discard", async () => {
  const w = await open();
  await stopped(w);
  await w.press("discard");
  await w.words.waitFor({ state: "hidden" });
  await w.press("chat");
  await w.words.waitFor();
  assert.equal(await w.words.inputValue(), "");
  assert.equal(await w.page.locator(".compose h2").textContent(), "New instruction");
  assert.deepEqual(await w.sent(), []);
  await w.page.close();
});

// A task the computer is working on, and its conversation open.
async function conversation() {
  const w = await open(),
    { page, opt, press, words } = w,
    say = page.locator("textarea.say");
  const task = async name => {
    const before = (await w.sent()).length;
    await press("chat");
    await words.fill(name);
    await press("send");
    await page.waitForFunction(n => sent.length === n, before + 1);
    const id = (await w.sent()).at(-1).id;
    await page.evaluate(id => receive({ receipts: [{ id, state: "working", at: new Date().toISOString() }] }), id);
    return id;
  };
  const id = await task("A task");
  const talk = async (to = id) => {
    await press("queue");
    await page.locator(`.row[data-id="${to}"]`).dispatchEvent("click");
    await say.waitFor();
  };
  const note = async () => {
    await say.fill("Reply");
    await press("talk-voice");
    await opt("talk-voice-stop").waitFor();
  };
  // The words, the note to hear, «Discard» and «Send»; no tool and no card.
  const waiting = async () => {
    await opt("talk-voice-preview").waitFor();
    assert.equal(await say.inputValue(), "Reply");
    await words.waitFor({ state: "hidden" }); // no card opens
    for (const shown of ["talk-discard", "talk-send"]) assert.ok(await opt(shown).isVisible(), shown);
    for (const hidden of ["talk-voice", "talk-capture", "talk-record", "talk-draw"])
      assert.equal(await opt(hidden).isVisible(), false, hidden);
  };
  await talk();
  return { ...w, say, id, task, talk, note, waiting };
}

test("a conversation keeps its words and note, and sends both once", async () => {
  const w = await conversation(),
    { page, press, say, note, waiting } = w;
  await note();
  await press("talk-voice-stop");
  await waiting();
  assert.equal((await w.sent()).length, 1, "stopping sends nothing");
  await press("talk-voice-preview");
  await page.locator(".viewer audio").waitFor({ state: "attached" });
  await press("close-attachment");
  await say.focus();
  await page.keyboard.press("End");
  await page.keyboard.type(" and more");
  await press("talk-send");
  await page.waitForFunction(() => sent.length === 2);
  const answer = (await w.sent())[1];
  assert.deepEqual([answer.thread, answer.text, answer.files], [w.id, "Reply and more", ["voice.webm"]]);
  await w.opt("talk-voice").waitFor();
  assert.equal(await say.inputValue(), "");
  await page.close();
});

test("a note goes without words", async () => {
  const w = await conversation(),
    { page, press, say, note, waiting } = w;
  await note();
  await press("talk-voice-stop");
  await waiting();
  await say.fill("");
  await press("talk-send");
  await page.waitForFunction(() => sent.length === 2);
  assert.deepEqual((await w.sent())[1].files, ["voice.webm"]);
  await page.close();
});

test("«Send» while speaking sends the words and the note once", async () => {
  const w = await conversation(),
    { page, opt, press, note } = w;
  await note();
  await press("talk-voice-send");
  await page.waitForFunction(() => sent.length === 2);
  await opt("talk-voice").waitFor();
  assert.deepEqual([(await w.sent())[1].text, (await w.sent())[1].files], ["Reply", ["voice.webm"]]);
  assert.equal(await opt("talk-voice-preview").isVisible(), false);
  await page.close();
});

test("discard in a conversation erases words and note", async () => {
  const w = await conversation(),
    { page, opt, press, say, note, waiting } = w;
  await note();
  await press("talk-voice-stop");
  await waiting();
  await press("talk-discard");
  await opt("talk-voice").waitFor();
  assert.equal(await say.inputValue(), "");
  assert.equal(await opt("talk-voice-preview").isVisible(), false);
  assert.equal((await w.sent()).length, 1);
  await page.close();
});

test("a note in a conversation with nothing but the keyboard", async () => {
  const w = await conversation(),
    { page, say, waiting } = w,
    key = k => page.keyboard.press(k);
  const at = () =>
    page.evaluate(() => {
      const e = document.activeElement?.shadowRoot?.activeElement;
      return e?.dataset.option ?? e?.localName;
    });
  const until = async want => {
    for (let i = 0; i < 100 && (await at()) !== want; i++) await page.waitForTimeout(20);
    assert.equal(await at(), want);
  };
  const tabTo = async want => {
    for (let i = 0; i < 20 && (await at()) !== want; i++) await key("Tab");
    assert.equal(await at(), want, "Tab reaches it");
  };
  await say.fill("Reply");
  await say.focus();
  await tabTo("talk-voice");
  await key("Enter");
  await until("talk-voice-stop");
  await key("Enter");
  await waiting();
  await until("textarea");
  await tabTo("talk-voice-preview");
  await key("Enter");
  await until("close-attachment");
  await key("Escape");
  await until("talk-voice-preview");
  await tabTo("talk-discard");
  await tabTo("talk-send");
  await key("Enter");
  await page.waitForFunction(() => sent.length === 2);
  assert.deepEqual((await w.sent())[1].files, ["voice.webm"]);
  await page.close();
});

test("the ✕ while speaking stops the note and keeps it", async () => {
  const w = await open(),
    { page, opt, press, words, sent } = w;
  await press("chat");
  await words.fill("Before");
  await press("voice");
  await opt("voice-stop").waitFor();
  await opt("close-card").click();
  await words.waitFor();
  assert.equal(await words.inputValue(), "Before");
  assert.ok(await page.getByRole("button", { name: /^View · Voice note/ }).isVisible());
  assert.deepEqual(await sent(), [], "stopping sends nothing");
  await opt("close-card").click();
  await words.waitFor({ state: "hidden" });
  await press("chat");
  await words.waitFor();
  assert.ok(await page.getByRole("button", { name: /^View · Voice note/ }).isVisible(), "set aside until Chat opens again");
  await page.close();
});

test("closing a conversation keeps its note for it", async () => {
  const w = await conversation(),
    { page, opt, press, say, talk, note, waiting } = w;
  const leave = {
    back: () => press("back-reply"),
    outside: () => page.locator(".scrim").dispatchEvent("click"),
    escape: () => page.keyboard.press("Escape"),
    cross: () => press("close-reply"),
  };
  for (const [how, go] of Object.entries(leave)) {
    await note();
    await go(); // while speaking: the note stops and the conversation stays
    await waiting();
    await go();
    await say.waitFor({ state: "hidden" });
    if (how === "back") await page.locator(".sheet").waitFor();
    await talk();
    await waiting();
    await press("talk-discard");
    await opt("talk-voice").waitFor();
  }
  await note();
  await press("talk-voice-stop");
  await waiting();
  await page.locator(".scrim").dispatchEvent("click");
  await say.waitFor({ state: "hidden" });
  const other = await w.task("Another");
  await talk(other);
  assert.equal(await opt("talk-voice-preview").isVisible(), false, "the note is not the other task's");
  await talk();
  await waiting();
  await page.close();
});

test("a conversation's card gives its words and note back to it", async () => {
  const w = await conversation(),
    { page, opt, press, words, say, waiting } = w;
  for (const saved of [true, false]) {
    await press("talk-capture");
    await press("zone-whole");
    await words.fill("Reply");
    await press("voice");
    await opt("voice-stop").waitFor();
    if (saved) {
      await press("voice-stop");
      await words.waitFor();
      await press("close-card");
    } else
      await page.evaluate(() => {
        // ✕ before the browser has handed the note over
        const find = (root, id) => {
          for (const e of root.querySelectorAll("*")) {
            if (e.dataset?.option === id) return e;
            const inner = e.shadowRoot && find(e.shadowRoot, id);
            if (inner) return inner;
          }
        };
        find(document, "voice-stop").click();
        find(document, "close-card").click();
      });
    await waiting();
    await press("talk-discard");
    await opt("talk-voice").waitFor();
  }
  // And «Discard» in that card leaves nothing in it.
  await press("talk-capture");
  await press("zone-whole");
  await words.fill("Again");
  await press("discard");
  await say.waitFor();
  assert.equal(await say.inputValue(), "");
  await page.close();
});

test("a drawing keeps its conversation and voice note, and the next drawing starts empty", async t => {
  const { page, press, words, say, id, opt, sent } = await conversation();
  t.after(() => page.close());
  await say.fill("In my thread");
  await press("talk-draw");
  await press("chat");
  assert.equal(await say.inputValue(), "In my thread");
  await press("talk-draw");
  await page.mouse.click(180, 400);
  await press("draw");
  await press("mark");
  await press("chat");
  assert.equal(await words.inputValue(), "In my thread");
  await press("voice");
  await opt("voice-stop").waitFor();
  await press("voice-stop");
  await words.waitFor();
  await page.mouse.click(5, 600);
  await press("mark");
  await press("draw");
  await page.mouse.click(180, 500);
  await press("chat");
  assert.equal(await words.inputValue(), "");
  assert.equal((await sent()).length, 1);
  await words.fill("Next");
  await press("send");
  await page.waitForFunction(() => sent.length === 2);
  assert.equal((await sent())[1].thread, id);
  await page.locator(".replycard.shown").waitFor();
  await press("close-reply");
  await press("queue");
  await page.locator(".row.draft").click();
  assert.equal(await words.inputValue(), "In my thread");
  await press("send");
  await page.waitForFunction(() => sent.length === 3);
  const reply = (await sent())[2];
  assert.deepEqual([reply.thread, reply.text, reply.files], [id, "In my thread", ["page.html", "strokes.svg", "voice.webm"]]);
});
