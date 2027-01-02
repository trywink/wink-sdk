// A capture's thumbnail and its viewer, in a real Chrome with real fingers: what the thumbnail shows of the page, that it
// is still there after a reload, and the gestures the iPhone's viewer has.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { existsSync } from "node:fs";
import { chromium, firefox, webkit } from "playwright";
import { source } from "./source.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

// Red, with a blue bar that stays, a field with something typed in it, a picture from another site and 9,000 rows; the
// last ones are green.
const APP = `<!doctype html><title>App</title><style>body{margin:0;background:#f00}header{position:sticky;top:0;height:80px;background:#00f}
  input{display:block;margin:0;width:300px;height:100px;border:0;padding:0;background:#fff;color:#000;font:80px monospace}i{display:block;height:20px}</style>
  <header></header><input><img src="https://other.test/p.svg" width=390 height=40>${"<i></i>".repeat(9000)}<div style="height:900px;background:#0f0"></div>`;

async function load(page) {
  await page.evaluate(() => {
    window.__testTransport = () => ({
      connect(receive) {
        window.receive = receive;
      },
      async refresh() {
        return true;
      },
      reachable: true,
      async send(manifest, files) {
        window.delivered ??= {};
        window.delivered[manifest.text] = new Map(files);
        return "accepted";
      },
      async edit() {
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
}

async function open(t, body = APP, engine = browser) {
  const context = await engine.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, deviceScaleFactor: 2 }),
    page = await context.newPage();
  t.after(() => context.close());
  page.setDefaultTimeout(20_000);
  await page.route("https://wink.test/", route => route.fulfill({ contentType: "text/html", body }));
  await page.route("https://other.test/**", route =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>`,
    }),
  );
  await page.goto("https://wink.test/");
  await load(page);
  return page;
}

const opt = (page, name) => page.locator(`[data-option="${name}"]`).first();
async function capture(page) {
  await opt(page, "mark").click();
  await opt(page, "capture").click();
  await opt(page, "zone-whole").click();
  await page.locator(".compose.shown").waitFor();
}

async function send(page, words) {
  await page.locator(".compose textarea").fill(words);
  await opt(page, "send").click();
  await page
    .locator(".compose.shown")
    .waitFor({ state: "detached" })
    .catch(() => {});
}

async function inbox(page) {
  if (!(await opt(page, "queue").isVisible())) await opt(page, "mark").click();
  await opt(page, "queue").click();
  await page.locator(".row").first().waitFor();
}
/** What a point of the thumbnail (0 to 1 each way) has: red, green, blue. */
const shade = (page, selector, x, y) =>
  page
    .locator(selector)
    .first()
    .evaluate(
      async (img, [x, y]) => {
        await img.decode();
        const ctx = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext("2d");
        ctx.drawImage(img, 0, 0);
        return [...ctx.getImageData(Math.floor(x * img.naturalWidth), Math.floor(y * img.naturalHeight), 1, 1).data.slice(0, 3)]
          .map(v => (v > 200 ? "f" : v < 60 ? "0" : "8"))
          .join("");
      },
      [x, y],
    );
// In a 390 x 760 window the thumbnail is its middle: from 185 to 575.
const at = y => (y - 185) / 390;

test("folded drawing tools keep the four-point gap at the compact breakpoint", async t => {
  const page = await open(t, '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">');
  await opt(page, "mark").click();
  await opt(page, "draw").click();
  const bar = page.locator(".dock.writing .bar");
  for (const height of [248, 247, 320, 568]) {
    await page.setViewportSize({ width: 320, height });
    const flat = height < 248;
    const compact = !flat && height < 436;
    const mode = flat ? ".flat" : compact ? ".compact:not(.flat)" : ":not(.compact):not(.flat)";
    const visible = page.locator(`.dock.writing${mode} .bar`);
    await visible.waitFor();
    // A busy renderer can start the opening transition after a fixed delay has elapsed.
    await page.waitForFunction(
      el => getComputedStyle(el).transform === "none" && !el.getAnimations().length,
      await visible.elementHandle(),
      { timeout: 5000 },
    );
    const group = await bar.locator(".g2").boundingBox();
    const slot = await bar.locator(".slot").boundingBox();
    const faces = await bar.locator(".g2 .face").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    assert.equal(faces.length, 3);
    const start = flat ? "left" : "top";
    const end = flat ? "right" : "bottom";
    faces.sort((a, b) => a[start] - b[start]);
    for (const face of faces) {
      assert.equal(face.width, compact ? 44 : 48);
      assert.equal(face.height, face.width);
    }
    for (let i = 1; i < faces.length; i++) assert.equal(faces[i][start] - faces[i - 1][end], 4);
    if (compact) {
      assert.equal((await bar.boundingBox()).height, 232);
      assert.equal(faces[0].top - group.y, 6);
      assert.equal(faces[0].left - group.x, 6);
    }
    const axis = flat ? "x" : "y";
    const side = flat ? "width" : "height";
    assert.equal(Math.max(slot[axis] - group[axis] - group[side], group[axis] - slot[axis] - slot[side]), 8);
  }
});

test("a capture's thumbnail is the page, with the drawing and without what is typed", async t => {
  const page = await open(t, APP.replace("<header></header>", "<header></header><p style='margin:0;height:120px'></p>"));
  await page.locator("body > input").fill("SECRET");
  await page.evaluate(() =>
    __overlay.stroke([
      [20, 500],
      [370, 500],
    ]),
  );
  await capture(page);
  const img = ".compose .hthumb img";
  await page.locator(img).waitFor();
  const seen = async (x, y) => shade(page, img, x / 390, at(y));
  assert.equal(await seen(350, 250), "f00", "the page");
  for (let x = 10; x < 300; x += 20) assert.equal(await seen(x, 250), "fff", "nothing of the field's words at " + x);
  assert.equal(await seen(200, 400), "f00", "a picture from another site does not spoil it");
  assert.equal(await seen(200, 500), "f08", "the drawing");
});

test("a page scrolled far down shows what was on the screen, and the bar that stays", async t => {
  const page = await open(t, APP.replace("height:80px", "height:300px"));
  await page.evaluate(() => scrollTo(0, 1e7));
  await capture(page);
  await page.locator(".compose .hthumb img").waitFor();
  assert.equal(await shade(page, ".compose .hthumb img", 0.5, at(250)), "00f");
  assert.equal(await shade(page, ".compose .hthumb img", 0.5, at(500)), "0f0");
});

test("the row, the conversation and the page after a reload have it, and the list carries only its name", async t => {
  const page = await open(t);
  await capture(page);
  await send(page, "Look at this");
  await inbox(page);
  assert.equal(await shade(page, ".row .thumb img", 0.5, 0.9), "f00");
  assert.match(await page.evaluate(() => __overlay.rows()[0].thumb), /^pic:[a-z0-9-]{8,30}$/);
  await page.locator(".row b").first().click();
  assert.equal(await shade(page, ".replycard .thumb img", 0.5, 0.9), "f00");
  await page.reload();
  await load(page);
  await inbox(page);
  assert.equal(await shade(page, ".row .thumb img", 0.5, 0.9), "f00");
});

test("a picture nobody uses goes after an hour, and one that is not here leaves the two lines and the drawing", async t => {
  const page = await open(t);
  // Taken three hours ago: what keeps it is that a task has it.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() - 3 * 3600000;
    window.today = () => {
      Date.now = now;
    };
    __overlay.stroke([
      [20, 480],
      [370, 520],
    ]);
  });
  await capture(page);
  await page.evaluate(() => today());
  await send(page, "Look at this");
  const left = await page.evaluate(async () => {
    const name = hours => "pic:" + Math.round(Date.now() - hours * 3600000).toString(36) + "-abcdefgh";
    const old = name(2),
      fresh = name(0.5),
      card = name(4),
      mine = __overlay.rows()[0].thumb.split(" ")[0]; // `card`: of one left open in another channel
    for (const n of [old, fresh, card]) await __overlay.store.put(n, "data:image/jpeg;base64,");
    await __overlay.store.put("draft:other", { pending: { thumb: card + " M8 27 L48 48" } });
    await __overlay.prune();
    await new Promise(r => setTimeout(r, 100));
    const keys = await __overlay.store.keys(),
      had = [old, fresh, card, mine].map(n => keys.includes(n));
    await __overlay.store.del(mine);
    return had;
  });
  assert.deepEqual(left, [false, true, true, true]);
  await page.reload();
  await load(page);
  await inbox(page);
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".row .thumb img").count(), 0);
  assert.equal(await page.locator(".row .thumb svg rect").count(), 2);
  assert.equal(await page.locator(".row .thumb svg path").count(), 1);
});

test("where the page forbids the picture, the two lines and the drawing", async t => {
  const page = await open(t, APP.replace("<title>", `<meta http-equiv="Content-Security-Policy" content="img-src 'self'"><title>`));
  await page.evaluate(() =>
    __overlay.stroke([
      [20, 500],
      [370, 500],
    ]),
  );
  await capture(page);
  const lines = async within => {
    await page.locator(within + " svg path").waitFor({ state: "attached" });
    assert.equal(await page.locator(within + " img").count(), 0);
    assert.equal(await page.locator(within + " svg rect").count(), 2);
    assert.match(await page.locator(within + " svg path").getAttribute("d"), /^M[\d.]+ [\d.]+ L[\d. ]+$/);
  };
  await lines(".compose .hthumb");
  await send(page, "Look at this");
  await inbox(page);
  await lines(".row .thumb");
  await page.reload();
  await load(page);
  await inbox(page);
  await lines(".row .thumb");
});

/** Opens the capture of the only row, with what its picture measures and fingers to touch it with. */
async function viewing(t) {
  const page = await open(t);
  await capture(page);
  await send(page, "Look at this");
  await inbox(page);
  await page.locator('.row [data-option="view-attachment"]').click();
  await page.locator(".viewer .crop").waitFor();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const box = async () => {
    // once it has settled
    await page.waitForTimeout(100);
    await page.locator(".viewer .crop").evaluate(async el => {
      for (const a of [el, el.closest(".vmedia")].flatMap(e => e.getAnimations())) await a.finished.catch(() => {});
    });
    return page.locator(".viewer .crop").boundingBox();
  };
  const isOpen = () => page.locator(".viewer").isVisible();
  const drag = async (from, to, pause = 0) => {
    await touch("touchStart", from);
    for (let i = 1; i <= 10; i++) {
      await touch("touchMove", [from[0] + ((to[0] - from[0]) * i) / 10, from[1] + ((to[1] - from[1]) * i) / 10]);
      await page.waitForTimeout(16);
    }
    if (pause) {
      await page.waitForTimeout(pause);
      await touch("touchMove", [to[0], to[1] + 0.5]);
    }
    await touch("touchEnd");
  };
  return { page, cdp, touch, box, isOpen, drag };
}

const near = (a, b, by = 3) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test("a double tap enlarges a capture and puts it back; so does a double click", async t => {
  const { page, cdp, box, isOpen } = await viewing(t),
    was = await box();
  // Chrome receives real touch events. Their spacing must not depend on runner load
  // or on how long a round trip over the debugging connection takes.
  async function taps(gap) {
    const end = Date.now() / 1000;
    for (const time of [end - gap, end]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: 195, y: 380, id: 0 }],
        timestamp: time - 0.04,
      });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: time });
    }
  }
  await taps(0.15);
  let now = await box();
  near(now.width, was.width * 2.5);
  near(now.x + now.width / 2, 195);
  // Safari's rule, which Chrome does not have: over a frame that takes no touch, something of Wink's own must.
  assert.equal(await page.locator(".viewer").evaluate(e => e.getRootNode().elementFromPoint(195, 380).localName), "canvas");
  await taps(0.15);
  now = await box();
  near(now.width, was.width);
  near(now.x, was.x);
  near(now.y, was.y);
  await page.waitForTimeout(500);
  await taps(0.5);
  near((await box()).width, was.width); // two taps apart are not a double one
  await page.waitForTimeout(400);
  await page.mouse.dblclick(195, 380);
  near((await box()).width, was.width * 2.5);
  assert.ok(await isOpen());
});

test("two fingers enlarge it as far as they open, and one moves it without losing it", async t => {
  const { touch, box, drag, isOpen } = await viewing(t),
    was = await box();
  await touch("touchStart", [175, 380], [215, 380]);
  for (let i = 1; i <= 10; i++) await touch("touchMove", [175 - 4 * i, 380], [215 + 4 * i, 380]); // 40 apart, then 120
  await touch("touchEnd");
  let now = await box();
  near(now.width, was.width * 3, 6);
  await drag([195, 380], [255, 330]);
  const moved = await box();
  near(moved.x - now.x, 60);
  near(moved.y - now.y, -50);
  await drag([20, 100], [380, 740]);
  await drag([20, 100], [380, 740]);
  await drag([20, 100], [380, 740]);
  now = await box();
  near(now.x, was.x);
  near(now.y, was.y); // its corner, no further in
  assert.ok(await isOpen(), "enlarged, a finger going down does not close it");
  await touch("touchStart", [100, 380], [300, 380]);
  for (let i = 1; i <= 10; i++) await touch("touchMove", [100 + 9 * i, 380], [300 - 9 * i, 380]);
  await touch("touchEnd");
  now = await box();
  near(now.width, was.width);
  near(now.x, was.x); // never smaller than it was
});

test("pulled down far enough, or fast enough, it closes; otherwise it goes back", async t => {
  const { page, box, isOpen, drag, cdp } = await viewing(t),
    was = await box();
  await drag([195, 380], [195, 450], 200);
  assert.ok(await isOpen());
  near((await box()).y, was.y);
  await drag([195, 380], [195, 240], 200);
  await drag([80, 300], [330, 440], 200);
  assert.ok(await isOpen(), "up and across are not down");
  await drag([195, 380], [195, 515], 200);
  assert.ok(!(await isOpen()));
  assert.ok(await page.locator(".row b").first().isVisible(), "the Inbox is where it was");
  await page.locator('.row [data-option="view-attachment"]').click();
  await page.locator(".viewer .crop").waitFor();
  near((await box()).y, was.y);
  // Short of that distance, slow and then a flick: the same way, by the times the fingers say.
  for (const [pace, closes] of [
    [150, false],
    [12, true],
  ]) {
    let when = Date.now() / 1000;
    for (const [type, y] of [
      ["touchStart", 380],
      ["touchMove", 400],
      ["touchMove", 420],
      ["touchMove", 440],
      ["touchMove", 460],
      ["touchEnd"],
    ])
      await cdp.send("Input.dispatchTouchEvent", { type, timestamp: (when += pace / 1000), touchPoints: y ? [{ x: 195, y }] : [] });
    assert.equal(!(await isOpen()), closes, "at " + pace + " ms a step");
    if (!closes) near((await box()).y, was.y);
  }
});

test("a drag that ends outside the capture does not close it, and a tap there does", async t => {
  const { page, box, isOpen } = await viewing(t),
    was = await box();
  await page.mouse.move(195, 380);
  await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 5 });
  await page.mouse.move(195, was.y - 20, { steps: 5 });
  await page.mouse.up();
  assert.ok(await isOpen());
  await page.mouse.click(195, was.y - 20);
  assert.ok(!(await isOpen()));
});

test("a capture and its voice note are both in sight", async t => {
  const page = await open(t);
  await capture(page);
  await send(page, "Look at this");
  await page.evaluate(async () => {
    const { id } = __overlay.rows()[0],
      kept = await __overlay.store.get(id);
    await __overlay.store.put(id, { ...kept, files: [...kept.files, ["voice.webm", new Blob(["x"], { type: "audio/webm" })]] });
  });
  await inbox(page);
  await page.locator('.row [data-option="view-attachment"]').click();
  await page.locator(".viewer audio").waitFor();
  assert.ok(await page.locator(".viewer .vmedia").evaluate(el => el.scrollHeight <= el.clientHeight));
});

test("a finger reaches the voice note under a tall video, and closes it from the top", async t => {
  const { page, isOpen, drag } = await viewing(t);
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 300, height: 900 }),
      ctx = canvas.getContext("2d");
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm" }),
      video = new Promise(r => {
        recorder.ondataavailable = e => r(e.data);
      });
    recorder.start();
    for (let i = 0; i < 10; i++) {
      ctx.fillRect(i, 0, 300, 900);
      await new Promise(r => setTimeout(r, 50));
    }
    recorder.stop();
    const { id } = __overlay.rows()[0],
      kept = await __overlay.store.get(id);
    await __overlay.store.put(id, {
      ...kept,
      files: [
        ["video.webm", await video],
        ["voice.webm", new Blob(["x"], { type: "audio/webm" })],
      ],
    });
  });
  await page.locator('.row [data-option="view-attachment"]').click();
  const top = () => page.locator(".viewer .vmedia").evaluate(el => el.scrollTop),
    end = () => page.locator(".viewer .vmedia").evaluate(el => el.scrollHeight - el.clientHeight);
  await page.locator(".viewer video").evaluate(async el => {
    while (!el.videoHeight) await new Promise(r => setTimeout(r, 20));
  });
  assert.ok((await end()) > 30, "it does not fit");
  await drag([195, 500], [195, 300], 200);
  assert.equal(await top(), await end());
  await drag([195, 300], [195, 320], 200);
  assert.ok((await top()) < (await end()) && (await top()) > 0 && (await isOpen()), "back by as much as the finger");
  await drag([195, 300], [195, 500], 200);
  assert.ok((await top()) === 0 && (await isOpen()), "to the top, and no further");
  await drag([195, 300], [195, 440], 200);
  assert.ok(!(await isOpen()));
});

test("a capture whose files are gone says so", async t => {
  const page = await open(t);
  await capture(page);
  await send(page, "Look at this");
  await page.evaluate(async () => __overlay.store.del(__overlay.rows()[0].id));
  await inbox(page);
  await page.locator('.row [data-option="view-attachment"]').click();
  await page.locator(".viewer p").waitFor();
  assert.equal(await page.locator(".viewer p").innerText(), "File unavailable");
  await page.keyboard.press("Escape");
  assert.ok(!(await page.locator(".viewer").isVisible()));
});

test("a recording of the page plays, follows the slider and ends where it lasts", async t => {
  const page = await open(t);
  await page.evaluate(async () => {
    const frame = color => new Blob([`<html><body style="background:${color}"><p>${color}</p></body></html>`], { type: "text/html" });
    const timeline = {
      duration: 1,
      frames: [
        { t: 0, file: "page.html", height: 900 },
        { t: 0.5, file: "frame-0001.html", height: 900 },
      ],
      scroll: [
        { t: 0, x: 0, y: 0 },
        { t: 0.5, x: 0, y: 40 },
      ],
      strokes: [
        [
          [10, 10, 0.1],
          [90, 90, 0.2],
        ],
      ],
      taps: [{ x: 50, y: 50, t: 0.6 }],
    };
    const files = [
      ["timeline.json", new Blob([JSON.stringify(timeline)], { type: "application/json" })],
      ["page.html", frame("red")],
      ["frame-0001.html", frame("lime")],
    ];
    await __overlay.send({ text: "Look", attachment: { kind: "video", files, dur: 1, view: { width: 390, height: 700 } } });
  });
  await inbox(page);
  await page.locator('.row [data-option="view-attachment"]').click();
  const slider = page.locator(".viewer input[type=range]");
  const play = page.locator(".viewer .vmedia button");
  const shown = () =>
    page.locator(".viewer iframe").evaluate(frame => ({ isLast: frame.srcdoc.includes("lime"), moved: frame.style.transform }));
  await slider.waitFor();
  assert.deepEqual(await shown(), { isLast: false, moved: "translate(0px, 0px)" });
  assert.equal(await play.getAttribute("aria-label"), "Play");
  await slider.evaluate(input => {
    input.value = "0.7";
    input.dispatchEvent(new Event("input"));
  });
  assert.deepEqual(await shown(), { isLast: true, moved: "translate(0px, -40px)" });
  await play.click();
  for (let tries = 0; tries < 100 && (await play.getAttribute("aria-label")) !== "Play"; tries++) await page.waitForTimeout(50);
  assert.equal(await slider.inputValue(), "1");
  assert.equal(await play.getAttribute("aria-label"), "Play", "it stops at the end");
  await play.click();
  assert.equal(await play.getAttribute("aria-label"), "Pause", "and starts again");
  assert.equal((await shown()).isLast, false);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".viewer iframe").count(), 0);
});

for (const engine of [chromium, firefox, webkit]) {
  const skip = engine !== chromium && !existsSync(engine.executablePath()) && "not installed here";
  test(engine.name() + ": drawing Chat previews the ink, closes back to it, and saves each outside tap separately", { skip }, async t => {
    const instance = engine === chromium ? browser : await engine.launch();
    if (instance !== browser) t.after(() => instance.close());
    const page = await open(t, "<!doctype html><title>Canvas</title><p>App</p>", instance);
    const press = name => opt(page, name).click();
    const draw = async y => {
      await page.mouse.move(80, y);
      await page.mouse.down();
      await page.mouse.move(260, y);
      await page.mouse.up();
    };
    const write = async words => {
      await press("chat");
      assert.equal(await page.locator(".compose h2").textContent(), "Capture ready");
      await page.locator(".compose textarea").fill(words);
    };
    await press("mark");
    await press("draw");
    assert.equal(await opt(page, "chat").getAttribute("aria-label"), "Write a message");
    await draw(300);
    await write("discard me");
    await page.locator(".compose .hthumb").first().click();
    const preview = page.locator(".viewer .crop canvas");
    await preview.waitFor();
    assert.ok(await preview.evaluate(c => c.getContext("2d").getImageData(160, 300, 1, 1).data[3]));
    await press("close-attachment");
    await press("close-card");
    assert.equal(await opt(page, "draw").getAttribute("aria-pressed"), "true");
    await draw(400);
    await write("first");
    await page.mouse.click(10, 680);
    assert.ok(await opt(page, "erase").isDisabled());
    await press("mark");
    await press("draw");
    await draw(500);
    await press("draw");
    await press("mark");
    await write("second");
    await page.mouse.click(10, 680);
    assert.deepEqual(await page.evaluate(() => __overlay.rows()), []);
    await page.reload();
    await load(page);
    await inbox(page);
    const drafts = page.locator(".row.draft");
    assert.deepEqual(await drafts.locator("b").allTextContents(), ["second", "first"]);
    const saved = await page.evaluate(async () => {
      const keys = (await __overlay.store.keys()).filter(key => key.startsWith("draft:drawing:"));
      const records = await Promise.all(keys.map(key => __overlay.store.get(key)));
      return records
        .filter(item => item.archived)
        .map(item => item.words)
        .sort();
    });
    assert.deepEqual(saved, ["first", "second"]);
    await press("tab-to-send");
    assert.equal(await drafts.count(), 0);
    await press("tab-all");
    for (const [words, paths] of [
      ["first", [300, 400]],
      ["second", [500]],
    ]) {
      await drafts.filter({ hasText: words }).click();
      assert.equal(await page.locator(".compose textarea").inputValue(), words);
      await send(page, words);
      const svg = await page.evaluate(async words => {
        const files = window.delivered[words];
        if (!files.has("page.html")) throw Error("Missing page");
        return files.get("strokes.svg").text();
      }, words);
      assert.deepEqual(
        [...svg.matchAll(/M80.0 (\d+)/g)].map(match => Number(match[1])),
        paths,
      );
      assert.ok(await opt(page, "erase").isDisabled());
      await inbox(page);
    }
    assert.equal(await drafts.count(), 0);
  });
}

test("failed drawing storage warns before reload and keeps the complete draft in this tab", async t => {
  const page = await open(t, "<!doctype html><title>Local only</title>");
  await page.evaluate(() => {
    const { store } = __overlay;
    const commit = store.commit;
    store.commit = async (key, value) => {
      if (key.startsWith("draft:drawing:")) throw new DOMException("Full", "QuotaExceededError");
      return commit(key, value);
    };
  });
  const press = name => opt(page, name).click();
  await press("mark");
  await press("draw");
  await page.mouse.click(100, 300);
  await press("chat");
  await page.locator(".compose textarea").fill("Keep this");
  await page.mouse.click(10, 680);
  await page.locator(".record-error").filter({ hasText: "only in this tab" }).waitFor();
  await inbox(page);
  const draft = page.locator(".row.draft");
  await draft.locator("small").waitFor();
  assert.equal(await draft.locator("b").textContent(), "Keep this");
  assert.deepEqual(await page.evaluate(() => __overlay.rows()), []);
  await draft.click();
  assert.equal(await page.locator(".compose textarea").inputValue(), "Keep this");
  await send(page, "Keep this");
  assert.match(await page.evaluate(() => window.delivered["Keep this"].get("strokes.svg").text()), /M100.0 300.0L/);
});

for (const action of ["send", "discard"])
  test("a failed local delete after " + action + " retries without restoring or sending twice", async t => {
    const page = await open(t, "<!doctype html><title>Delete</title>");
    const press = name => opt(page, name).click();
    await press("mark");
    await press("draw");
    await page.mouse.click(100, 300);
    await press("chat");
    await page.locator(".compose textarea").fill("Once");
    await page.evaluate(() => {
      const remove = IDBObjectStore.prototype.delete;
      window.tries = 0;
      IDBObjectStore.prototype.delete = function (key) {
        if (String(key).startsWith("draft:drawing:")) {
          window.tries++;
          throw new DOMException("Blocked", "UnknownError");
        }
        return remove.call(this, key);
      };
    });
    await press(action);
    await page.locator(".record-error").filter({ hasText: "retry" }).waitFor();
    await page.waitForFunction(() => window.tries >= 2);
    assert.equal(await page.evaluate(() => __overlay.rows().length), action === "send" ? 1 : 0);
    await page.reload();
    await load(page);
    await page.waitForFunction(async () => !(await __overlay.store.keys()).some(key => key.startsWith("draft:drawing:")));
    await press("mark");
    await press("queue");
    await page.locator(".sheet.shown").waitFor();
    assert.equal(await page.locator(".row.draft").count(), 0);
    assert.equal(await page.locator(".compose.shown").count(), 0);
    assert.equal(await page.evaluate(() => __overlay.rows().length), action === "send" ? 1 : 0);
    assert.equal(await page.evaluate(() => window.delivered), undefined);
  });

test("Inbox marks a drawing as saving until the archive transaction commits", async t => {
  const page = await open(t, "<!doctype html><title>Delayed commit</title>");
  const press = name => opt(page, name).click();
  await press("mark");
  await press("draw");
  await page.mouse.click(100, 300);
  await press("chat");
  await page.locator(".compose textarea").fill("Wait for disk");
  await page.evaluate(() => {
    const { store } = __overlay;
    const commit = store.commit;
    const gate = new Promise(resolve => {
      window.releaseArchive = resolve;
    });
    store.commit = async (key, value, now) => {
      if (value.archived && key.startsWith("draft:drawing:")) await gate;
      return commit(key, value, now);
    };
  });
  await page.mouse.click(10, 680);
  await inbox(page);
  const label = page.locator(".row.draft small");
  assert.equal(await label.textContent(), "Saving draft…");
  await page.evaluate(() => window.releaseArchive());
  await label.waitFor({ state: "detached" });
  await page.reload();
  await load(page);
  await inbox(page);
  assert.deepEqual(await page.locator(".row.draft b").allTextContents(), ["Wait for disk"]);
});

test("a quarter turn erases active ink like Erase, while resizing and saved drawings survive", async t => {
  const page = await open(t, '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><p>App</p>');
  const session = await page.context().newCDPSession(page);
  const orient = async (width, height, angle, type) => {
    await session.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: true,
      deviceScaleFactor: 2,
      screenOrientation: { angle, type },
    });
    await page.waitForFunction(
      ([w, h, a]) => innerWidth === w && innerHeight === h && screen.orientation.angle === a,
      [width, height, angle],
    );
  };
  const press = name => opt(page, name).tap();
  const draw = async y => {
    await press("mark");
    await press("draw");
    for (const [type, x] of [
      ["touchStart", 80],
      ["touchMove", 200],
      ["touchEnd", null],
    ]) {
      await session.send("Input.dispatchTouchEvent", { type, touchPoints: x ? [{ x, y }] : [] });
    }
  };
  const ink = () =>
    page.locator("canvas.ink").evaluate(canvas =>
      canvas
        .getContext("2d")
        .getImageData(0, 0, canvas.width, canvas.height)
        .data.some((v, i) => i % 4 === 3 && v),
    );
  const state = async () => ({
    ink: await ink(),
    active: await opt(page, "draw").getAttribute("aria-pressed"),
    erased: await opt(page, "erase").isDisabled(),
    open: await page.evaluate(() => __state().open),
  });
  await orient(390, 760, 0, "portraitPrimary");
  await draw(260);
  await press("chat");
  await page.locator(".compose textarea").fill("Keep this");
  await page.touchscreen.tap(10, 680);
  await page.waitForFunction(async () => (await __overlay.store.keys()).some(key => key.startsWith("draft:drawing:")));
  await draw(200);
  await press("mark");
  await press("erase");
  const erased = await state();
  assert.deepEqual(erased, { ink: false, active: "false", erased: true, open: false });
  await draw(200);
  await orient(520, 360, 0, "portraitPrimary");
  assert.equal(await ink(), true, "an aspect ratio change alone keeps ink");
  await orient(390, 760, 180, "portraitSecondary");
  assert.equal(await ink(), true, "a half turn keeps the same layout");
  await orient(760, 390, 90, "landscapePrimary");
  await page.waitForFunction(() => !document.querySelector("#wink-root").shadowRoot.querySelector("canvas.ink.on"), null, {
    timeout: 3000,
  });
  assert.deepEqual(await state(), erased);
  await orient(390, 760, 0, "portraitPrimary");
  assert.deepEqual(await state(), erased);
  await press("mark");
  await press("queue");
  await page.locator(".row.draft").filter({ hasText: "Keep this" }).click();
  assert.equal(await page.locator(".compose textarea").inputValue(), "Keep this");
  await send(page, "Keep this");
  assert.match(await page.evaluate(() => window.delivered["Keep this"].get("strokes.svg").text()), /M80.0 260.0L/);
});
