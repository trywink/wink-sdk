import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { client } from "./client.mjs";
import { panel } from "./events.mjs";

async function until(check) {
  for (let n = 0; n < 200; n++) {
    const result = check();
    if (result) return result;
    await delay(3);
  }
  assert.fail("Timed out waiting for fixture");
}
function fixture() {
  let count = 0;
  const f = { calls: [], journal: null, cancels: [], attempts: [], responses: [], history: [] };
  f.paths = new Map();
  const media = {
    voice_cancel: () => f.cancels.push("voice"),
    video_cancel: () => f.cancels.push("video"),
    preview_close() {},
  };
  const deps = {
    media,
    newID: () => "task-" + ++count,
    setClockOffset() {},
    outcomeOf: r => (typeof r === "string" ? { is: r } : r),
    referenceChannel: ref => ref,
    channelStore: scope => ({
      get: async key => structuredClone(key === "lastPath" ? f.paths.get(scope) : f.journal),
      del: async key => {
        assert.equal(key, "lastPath");
        f.paths.delete(scope);
      },
      put: async (k, data) => {
        if (k === "lastPath") {
          if (f.full) throw Error();
          f.paths.set(scope, structuredClone(data));
          return;
        }
        f.entered = true;
        if (f.block) await f.block;
        if (f.failOnce) {
          f.failOnce = false;
          throw Error("Storage interrupted");
        }
        if (f.full) throw Error();
        f.journal = structuredClone(data);
      },
    }),
    unlinkedTransport: () => ({
      connect: send => send({ pairing: "unpaired" }),
      exchangeCode: async (code, approve, signal) => {
        assert.equal(code, "001234");
        await Promise.race([approve("11 22 33 44"), new Promise((_, reject) => signal.addEventListener("abort", reject))]);
        return "abcdef";
      },
    }),
    sealedTransport: () => ({
      connect(receive) {
        f.receive = receive;
        receive({ pairing: f.journal ? "paired" : "unpaired", deviceID: f.device || "dev" });
      },
      async pair() {
        f.early = await f.receive({ entries: [{ id: "uncommitted", kind: "note" }] });
        f.receive({ pairing: "paired", deviceID: "dev" });
        return true;
      },
      async send(manifest, files) {
        assert(f.journal.rows.some(r => r.manifest.id === manifest.id));
        f.calls.push({ manifest: structuredClone(manifest), files });
        return f.responses.shift() || "accepted";
      },
      async withdraw() {
        return f.withdrawal || "accepted";
      },
      async edit() {
        return "accepted";
      },
      async refresh() {
        return true;
      },
      stop() {},
    }),
  };
  f.api = client(deps);
  f.wait = (type, state) =>
    until(() => {
      for (let item; (item = f.api.poll()); ) {
        f.history.push(item);
        if (item.type === type && (state === undefined || item.state === state)) return item;
      }
    });
  f.open = () => f.api.open(crypto.randomUUID(), "https://relay.invalid");
  f.start = async () => {
    assert.equal(f.open(), 1);
    await f.wait("status", "unpaired");
    assert.equal(f.api.pair("1234567"), 0);
    assert.equal(f.api.pair("001234"), 1);
    const c = await f.wait("confirm");
    assert.equal(f.api.confirm("foreign", 1), 0);
    assert.equal(f.api.confirm(c.id, 1), 1);
    await f.wait("status", "paired");
    assert.equal(f.early, false);
    assert.equal(f.journal.entries.length, 0);
  };
  return f;
}
if (!globalThis.location) globalThis.location = { host: "game.invalid" };
if (!navigator.locks) Object.defineProperty(navigator, "locks", { value: { request: (_key, _opts, fn) => fn({}) } });

test("paired journal, answer and retry preserve thread and clear on close", async t => {
  const f = fixture(),
    a = f.api;
  t.after(() => a.close());
  await f.start();
  a.screen('{"game":"one","level":"A"}', '{"level":"B"}');
  a.send("hello", null);
  const root = (await f.wait("queued")).id;
  await until(() => f.calls.length === 1);
  assert.deepEqual(f.calls[0].manifest.metadata, { game: "one", level: "B" });
  const question = { id: "q", kind: "question", thread: root, options: ["Blue", "Rose", "Green"], text: "Choose" };
  assert.equal(await f.receive({ receipts: [{ state: "received", id: root }], entries: [question] }), true);
  assert.equal((await f.wait("entry")).option1, "Rose");
  a.action("reply", root, "Green", "q", 1);
  await f.wait("error", "reply");
  a.action("reply", root, "Rose", "q", 1);
  const reply = (await f.wait("queued", "reply")).id;
  await until(() => f.calls.length === 2);
  assert.equal(f.calls[1].manifest.kind, "message");
  assert.equal(f.calls[1].manifest.option, 1);
  await f.receive({ receipts: [{ state: "failed", id: reply }] });
  a.action("retry", reply, "", "", -1);
  const retry = (await f.wait("queued", "retry")).id;
  await until(() => f.calls.length === 3);
  assert.equal(f.calls[2].manifest.thread, root);
  assert.equal(f.calls[2].manifest.answers, "q");
  assert.equal(f.calls[2].manifest.retryOf, reply);
  a.action("retry", reply, "", "", -1);
  await f.wait("error", "retry");
  await f.receive({ receipts: [{ id: retry, state: "done", reply: "ACK Rose" }] });
  assert.equal((await f.wait("reply", "done")).text, "ACK Rose");
  await f.receive({ receipts: [{ id: retry, state: "working" }] });
  assert.equal(f.journal.rows.at(-1).receipt.state, "done");
  const stale = f.receive;
  a.close();
  assert.deepEqual(f.cancels, ["voice", "video"]);
  assert.equal(stale({ pairing: "paired" }), false);
  f.open();
  assert.equal((await f.wait("reply", "done")).text, "ACK Rose");
  await f.wait("entry", "question");
  await f.wait("status", "paired");
  await delay(20);
  assert.equal(f.calls.length, 3);
  f.receive({ pairing: "revoked" });
  assert.equal(a.send("blocked", null), 0);
});

test("ACK waits for disk and failed writes cannot confirm a send", async t => {
  const f = fixture(),
    a = f.api;
  t.after(() => a.close());
  await f.start();
  f.full = true;
  a.send("not saved", null);
  await f.wait("error", "send");
  assert.equal(f.calls.length, 0);
  assert.equal(await f.receive({ entries: [{ kind: "note", id: "n" }] }), false);
  f.full = false;
  let release,
    done = false;
  f.block = new Promise(r => (release = r));
  const saved = f.receive({ entries: [{ kind: "note", id: "n" }] }).then(value => {
    done = value;
  });
  await delay(10);
  assert.equal(done, false);
  release();
  await saved;
  assert.equal(done, true);
  assert.equal(f.journal.entries.length, 1);
});

test("joint emoji, Hangul, byte and count boundaries apply to sends and rewrites", async t => {
  const f = fixture(),
    a = f.api;
  t.after(() => a.close());
  await f.start();
  const text = "👩‍💻가";
  f.receive({ policy: { textBytes: new TextEncoder().encode(text).length, textCharacters: 2 } });
  a.send(text, null);
  const id = (await f.wait("queued")).id;
  await until(() => f.calls.length === 1);
  for (const value of ["abc", "👩‍💻👩‍💻"]) {
    a.send(value, null);
    await f.wait("error", "send");
    a.action("rewrite", id, value, "", -1);
    await f.wait("error", "rewrite");
  }
  a.action("rewrite", id, "ok", "", -1);
  await f.wait("action", "rewrite");
  a.action("cancel", id, "", "", -1);
  await f.wait("task", "removed");
  assert.equal(f.journal.rows.length, 0);
});

test("synthetic capture and voice retained, uncertain outcomes do not duplicate", async t => {
  const f = fixture(),
    a = f.api;
  t.after(() => a.close());
  await f.start();
  f.responses.push({ is: "refused", reason: "uncertain" });
  a.capture_voice("media", Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), 0, Uint8Array.of(26, 69, 223, 163));
  const id = (await f.wait("task", "failed")).id;
  assert.deepEqual(
    f.calls[0].files.map(([, blob]) => blob.type),
    ["image/png", "audio/webm"],
  );
  a.action("retry", id, "", "", -1);
  await f.wait("error", "retry");
  assert.equal(f.calls.length, 1);
});

test("failed adoption never acknowledges a provisional delivery or replaces the old binding", async t => {
  const f = fixture(),
    a = f.api;
  t.after(() => a.close());
  f.full = true;
  f.open();
  await f.wait("status", "unpaired");
  a.pair("001234");
  const c = await f.wait("confirm");
  a.confirm(c.id, 1);
  await f.wait("error", "pair");
  assert.equal(f.early, false);
  assert.equal(f.journal, null);
  assert.equal(a.send("test", null), 0);
});

test("reopening retries with the original id and recorded bytes", async t => {
  const f = fixture(),
    a = f.api;
  t.after(() => a.close());
  await f.start();
  f.responses.push("unreachable");
  a.send("offline", null);
  const queued = await f.wait("queued");
  await until(() => f.journal.rows[0].retryAt);
  a.close();
  f.journal.rows[0].retryAt = Date.now() - 1;
  f.open();
  await f.wait("status", "paired");
  await until(() => f.calls.length === 2 && !f.journal.rows[0].pending);
  assert.equal(f.calls[1].manifest.id, queued.id);
  assert.deepEqual(f.calls[1], f.calls[0]);
});

test("signed Echo needs both an active host and the matching final receipt", async t => {
  const f = fixture(),
    a = f.api;
  t.after(() => a.close());
  await f.start();
  f.receive({
    host: { connected: true, attendance: { agent: "Echo", attended: false, heard: Date.now() } },
    link: { reached: true },
  });
  assert.equal(a.echo(), 1);
  await until(() => f.calls.length);
  const { id, text } = f.calls[0].manifest;
  await f.receive({ receipts: [{ state: "received", id }] });
  await f.wait("echo", "received");
  await f.receive({ receipts: [{ state: "done", id, reply: "Echo " + text }] });
  await f.wait("echo", "confirmed");
  f.receive({ host: { connected: false } });
  assert.equal(a.echo(), 0);
  f.receive({ blockedUntil: Infinity });
  assert.equal(a.send("test", null), 0);
});

test("active delivery opens the thread and a received edit follows the original without its files", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  await f.start();
  f.api.send("first", Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  const id = (await f.wait("queued")).id;
  for (const activity of ["", "sending", "awaitingHost"]) {
    assert.equal((await f.wait("task", "pending")).deliveryActivity, activity);
  }
  await f.receive({ receipts: [{ id, state: "received" }] });
  const active = await f.wait("task", "received");
  assert.equal(active.editable, "true");
  assert.equal(active.deliveryActivity, "");
  f.api.action("rewrite", id, "edición", "", -1);
  await f.wait("action", "rewrite");
  await until(() => f.calls.length === 2);
  const { manifest, files } = f.calls[1];
  assert.equal(manifest.kind, "correction");
  assert.equal(manifest.refersTo, id);
  assert.equal(manifest.text, "edición");
  assert.equal(files.length, 0);
  assert.equal(f.journal.rows[0].manifest.text, "first");
  await f.receive({ receipts: [{ id, state: "done" }] });
  f.api.action("rewrite", id, "late", "", -1);
  await f.wait("error", "rewrite");
  assert.equal(f.journal.rows.length, 2);
});

test("cancelling a task from another device keeps the original and sends a single cancellation", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  await f.start();
  const id = "from-computer";
  await f.receive({ entries: [{ id: "a", kind: "task", about: id, text: "Task" }] });
  assert.equal((await f.wait("task", "received")).cancelable, "true");
  f.api.action("cancel", id, "", "", -1);
  await f.wait("action", "cancel");
  assert.equal(f.journal.rows.length, 2);
  assert.equal(f.journal.rows[0].manifest.id, id);
  await until(() => f.calls.length === 1);
  const { manifest, files } = f.calls[0];
  assert.equal(manifest.kind, "cancellation");
  assert.equal(manifest.refersTo, id);
  assert.equal(files.length, 0);
  for (const target of [id, manifest.id]) {
    f.api.action("cancel", target, "", "", -1);
    await f.wait("error", "cancel");
  }
  assert.equal(f.journal.rows.length, 2);
});

test("cancelling an attachment without a caption after the receiver took it", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  await f.start();
  f.api.send("", Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  const id = (await f.wait("queued")).id;
  await until(() => f.calls.length === 1);
  await f.receive({ receipts: [{ id, state: "received" }] });
  f.withdrawal = "taken";
  f.api.action("cancel", id, "", "", -1);
  await until(() => f.calls.length === 2);
  const { manifest, files } = f.calls[1];
  assert.equal(manifest.kind, "cancellation");
  assert.equal(manifest.refersTo, id);
  assert.notEqual(manifest.id, id);
  assert.equal(files.length, 0);
  assert.equal(f.journal.rows[0].cancelled, true);
  f.api.action("rewrite", id, "late", "", -1);
  await f.wait("error", "rewrite");
  assert.equal(f.journal.rows.length, 2);
});

for (const fail of [true, false]) {
  test("a concurrent host note preserves only committed sends, failure=" + fail, async t => {
    const f = fixture();
    t.after(() => f.api.close());
    await f.start();
    let release;
    f.block = new Promise(resolve => { release = resolve; });
    f.entered = false;
    f.failOnce = fail;
    f.api.send("pending write", null);
    await until(() => f.entered);
    const incoming = f.receive({ entries: [{ kind: "note", id: "parallel", thread: "thread" }] });
    release();
    assert.equal(await incoming, true);
    await f.wait(fail ? "error" : "queued");
    assert.equal(f.journal.entries[0].id, "parallel");
    assert.equal(f.journal.rows.length, fail ? 0 : 1);
    f.api.close();
    f.open();
    await f.wait("status", "paired");
    await delay(50);
    assert.equal(f.calls.length, fail ? 0 : 1);
  });
}

test("a confirmed cancellation resumes the original thread, never the cancellation request", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  await f.start();
  f.api.send("Start", null);
  const id = (await f.wait("queued")).id;
  await until(() => f.calls.length === 1);
  await f.receive({ receipts: [{ id, state: "working" }] });
  f.api.action("rewrite", id, "Correction", "", -1);
  await f.wait("action", "rewrite");
  await until(() => f.calls.length === 2);
  f.api.action("cancel", id, "", "", -1);
  await f.wait("action", "cancel");
  await until(() => f.calls.length === 3);
  assert.deepEqual(f.calls.slice(1).map(({ manifest: m }) => [m.kind, m.refersTo]), [["correction", id], ["cancellation", id]]);
  const request = f.calls[2].manifest.id;
  await f.receive({ receipts: [{ id: request, state: "done" }, { id, state: "failed", code: "cancelled" }] });
  assert.equal((await f.wait("task", "cancelled")).id, id);
  f.api.action("reply", request, "Wrong", "", -1);
  await f.wait("error", "reply");
  f.api.action("retry", id, "", "", -1);
  await f.wait("error", "retry");
  f.api.action("reply", id, "Continue", "", -1);
  await f.wait("queued", "reply");
  await until(() => f.calls.length === 4);
  const message = f.calls[3].manifest;
  assert.equal(message.thread, id);
  assert.equal(message.kind, "message");
  assert.equal(message.text, "Continue");
  const prompt = { id: "z1", thread: id, about: id, kind: "question", text: "Old?" };
  await f.receive({ receipts: [{ id: message.id, state: "working" }], entries: [prompt] });
  f.api.action("reply", id, "No", "z1", -1);
  await f.wait("error", "reply");
  await f.receive({ entries: [{ ...prompt, id: "0000", about: message.id, text: "New?" }] });
  f.api.action("reply", id, "Yes", "0000", -1);
  await f.wait("queued", "reply");
  await until(() => f.calls.length === 5);
  assert.equal(f.calls[4].manifest.answers, "0000");
  assert.equal(f.calls[4].manifest.thread, id);
});

test("failure text alone cannot reopen a failed task", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  await f.start();
  f.api.send("Start", null);
  const id = (await f.wait("queued")).id;
  await until(() => f.calls.length === 1);
  await f.receive({ receipts: [{ id, state: "failed", reason: "cancelled" }] });
  await f.wait("task", "failed");
  f.api.action("reply", id, "Continue", "", -1);
  await f.wait("error", "reply");
  assert.equal(f.calls.length, 1);
});

test("resting shows only the same pairing’s last confirmed path and time", () => {
  const view = {};
  const emit = (kind, ...data) => (view[kind] = data);
  const f = { id: "channel" };
  const since = Date.now() - 15000;
  const stamp = new Date(since).toISOString();
  panel(emit, f, { pairing: "paired", deviceID: "one", resting: true });
  assert.deepEqual(view.light, ["checking", "", ""]);
  assert.deepEqual(view.inboxNotice, ["lastConnection", "", ""]);
  panel(emit, f, {
    resting: false,
    link: { reached: true, since },
    host: { connected: true, attendance: { agent: "Editor", attended: true, heard: Date.now() } },
  });
  panel(emit, f, { resting: true, link: { reached: false, trying: false }, presence: null });
  assert.deepEqual(view.activity, ["resting"]);
  assert.deepEqual(view.light, ["green", stamp, "Editor"]);
  assert.deepEqual(view.inboxNotice, ["lastConnection", stamp, ""]);
  panel(emit, f, { resting: false, link: { reached: true }, host: { connected: false } });
  panel(emit, f, { resting: true });
  assert.deepEqual(view.light, ["orange", "", ""]);
  panel(emit, f, { pairing: "paired", deviceID: "two", resting: true });
  assert.deepEqual(view.light, ["checking", "", ""]);
  panel(emit, f, { pairing: "revoked" });
  assert.equal(view.inboxNotice[0], "revoked");
  panel(emit, f, { pairing: "paired", deviceID: "one", resting: true });
  assert.deepEqual(view.light, ["checking", "", ""]);
});

test("idle WebGL reload restores only presentation for the same server, profile, channel and device", async t => {
  const f = fixture(), a = f.api;
  t.after(() => a.close());
  f.journal = { rows: [], entries: [], channel: "first" };
  const server = "https://relay.invalid";
  const checked = Date.now();
  const stamp = new Date(checked).toISOString();
  async function reopen(origin = server, directory = "game") {
    a.close();
    await delay(5);
    assert.equal(a.open(directory, origin), 1);
    await f.wait("status", "paired");
    f.receive({ resting: true });
    await f.wait("activity", "resting");
    return f.wait("light");
  }
  assert.equal((await reopen()).state, "checking");
  f.receive({
    resting: false,
    link: { reached: true, since: checked },
    host: { connected: true, attendance: { agent: "Private", attended: true, heard: checked } },
  });
  await until(() => f.paths.size === 1);
  assert.deepEqual([...f.paths.values()], [{ channel: "first", device: "dev", light: "green", checked: stamp }]);
  assert.deepEqual(await reopen(), { type: "light", state: "green", id: stamp, text: "" });
  assert.equal((await f.wait("inboxNotice", "lastConnection")).id, stamp);
  assert.equal((await reopen("https://other.invalid")).state, "checking");
  assert.equal((await reopen(server, "another")).state, "checking");
  f.journal.channel = "other";
  assert.equal((await reopen()).state, "checking");
  f.journal.channel = "first";
  f.device = "other";
  assert.equal((await reopen()).state, "checking");
  f.device = "dev";
  await reopen();
  for (const pairing of ["revoked", "unpaired"]) {
    f.receive({ resting: false, link: { reached: true, since: checked }, host: { connected: false } });
    await until(() => f.paths.size === 1);
    f.receive({ pairing });
    await until(() => f.paths.size === 0);
    assert.equal((await reopen()).state, "checking");
  }
  assert.equal(f.calls.length, 0);
});
