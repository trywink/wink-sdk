import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { client } from "./client.mjs";
import { panel, task } from "./events.mjs";

async function until(check) {
  for (let n = 0; n < 200; n++) {
    const result = check();
    if (result) return result;
    await delay(3);
  }
  assert.fail("Timed out waiting for fixture");
}
function fixture({ fillAfterCorrection = false, editResult = "accepted" } = {}) {
  let count = 0;
  const f = { calls: [], cancels: [], attempts: [], responses: [], history: [] };
  f.scopes = [];
  f.targets = [];
  const directory = crypto.randomUUID();
  const origin = "https://relay.invalid";
  const journals = new Map();
  f.scope = JSON.stringify(["unity", origin, directory]);
  Object.defineProperty(f, "journal", { get: () => journals.get(f.scopes.at(-1)) ?? null });
  f.seed = (server, profile) => {
    const journal = { rows: [], entries: [], channel: "first" };
    journals.set(JSON.stringify(["unity", server, profile]), journal);
    return journal;
  };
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
    channelStore: scope => {
      f.scopes.push(scope);
      return {
        get: async key => structuredClone(key === "lastPath" ? f.paths.get(scope) : journals.get(scope)),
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
          if (f.remaining > 0) {
            f.remaining--;
            throw Error("Storage interrupted");
          }
          if (f.failOnce) {
            f.failOnce = false;
            throw Error("Storage interrupted");
          }
          if (f.full) throw Error();
          journals.set(scope, structuredClone(data));
          if (f.fillAfterCancel && data.rows.some(r => r.manifest.kind === "cancellation")) f.full = true;
          if (fillAfterCorrection && data.rows.at(-1)?.manifest.kind === "correction") f.full = true;
        },
      };
    },
    unlinkedTransport: () => ({
      connect: send => send({ pairing: "unpaired" }),
      exchangeCode: async (code, approve, signal) => {
        assert.equal(code, "001234");
        await Promise.race([approve("11 22 33 44"), new Promise((_, reject) => signal.addEventListener("abort", reject))]);
        return "abcdef";
      },
    }),
    sealedTransport: ({ relay, channel }) => ({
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
        f.targets.push({ relay, channel });
        f.calls.push({ manifest: structuredClone(manifest), files });
        return f.responses.shift() || "accepted";
      },
      async withdraw() {
        f.withdrawals = (f.withdrawals || 0) + 1;
        return f.withdrawal || "accepted";
      },
      async edit() {
        return editResult;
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
  f.open = () => f.api.open(directory, origin);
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

  const server = "https://relay.invalid";
  const primary = f.seed(server, "game");
  f.seed("https://other.invalid", "game");
  f.seed(server, "another");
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
  primary.channel = "other";
  assert.equal((await reopen()).state, "checking");
  primary.channel = "first";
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

for (const missing of [false, true]) {
  test("flow.retry-with-files after reopen, capture " + (missing ? "missing" : "intact"), async t => {
    const f = fixture(), a = f.api;
    t.after(() => a.close());
    await f.start();
    const png = Uint8Array.from(Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
    assert.equal(a.send("Keep the capture", png), 1);
    const { id } = await f.wait("queued");
    await until(() => f.calls.length === 1 && !f.journal.rows[0].pending);
    assert.equal(await f.receive({ receipts: [{ id, state: "failed" }] }), true);
    a.close();
    const original = f.journal.rows[0];
    assert.equal(original.receipt.state, "failed");
    assert.equal(original.manifest.attachments.length, 1);
    assert.equal(original.files.length, 1);
    if (missing) original.files = [];
    assert.equal(f.open(), 1);
    await f.wait("status", "paired");
    for (let tap = 0; tap < 2; tap++) assert.equal(a.action("retry", id, "", "", -1), 1);
    await f.wait("error", "retry");
    if (f.journal.rows.length > 1) await until(() => f.calls.length > 1);
    const retries = f.calls.slice(1);
    t.diagnostic('retries=' + retries.length + ' rows=' + f.journal.rows.length +
      ' resentFiles=' + retries.reduce((n, call) => n + call.files.length, 0));
    assert.equal(retries.length, missing ? 0 : 1);
    assert.equal(f.journal.rows.length, missing ? 1 : 2);
    if (missing) {
      await f.wait("error", "retry");
      assert.deepEqual(f.journal.rows[0], original);
      return;
    }
    const { manifest, files } = retries[0];
    assert.notEqual(manifest.id, id);
    assert.equal(manifest.retryOf, id);
    assert.equal(manifest.text, "Keep the capture");
    assert.deepEqual(manifest.attachments, original.manifest.attachments);
    assert.equal(files.length, 1);
    assert.equal(files[0][0], "capture.png");
    assert.deepEqual(new Uint8Array(await files[0][1].arrayBuffer()), png);
  });
}

test("flow.pending-restart keeps capture and voice offline until reconnect", async t => {
  const f = fixture(), a = f.api;
  t.after(() => a.close());
  await f.start();
  const originalScope = f.scopes[0];
  const capture = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const voice = Uint8Array.of(26, 69, 223, 163);
  f.responses.push("unreachable", "unreachable", "accepted");
  assert.equal(a.capture_voice("offline", capture, 0, voice), 1);
  const { id } = await f.wait("queued");
  await until(() => f.journal.rows[0].retryAt);
  for (const attempt of [2, 3]) {
    a.close();
    assert.equal(f.journal.rows.length, 1);
    assert.equal(f.journal.rows[0].pending, true);
    f.journal.rows[0].retryAt = Date.now() - 1;
    assert.equal(f.open(), 1);
    await f.wait("status", "paired");
    await until(() => f.calls.length === attempt &&
      (attempt === 2 ? f.journal.rows[0].retryAt > Date.now() : !f.journal.rows[0].pending));
    const { manifest, files } = f.calls.at(-1);
    assert.equal(manifest.id, id);
    assert.deepEqual(manifest, f.calls[0].manifest);
    assert.deepEqual(files.map(([name]) => name), ["capture.png", "voice.webm"]);
    assert.deepEqual(new Uint8Array(await files[0][1].arrayBuffer()), capture);
    assert.deepEqual(new Uint8Array(await files[1][1].arrayBuffer()), voice);
  }
  assert.equal(f.journal.rows.length, 1);
  assert.deepEqual(f.targets, Array(3).fill({ relay: "https://relay.invalid", channel: "abcdef" }));
  t.diagnostic("sends=" + f.targets.length + " scopes=" + new Set(f.scopes).size);
  assert.equal(originalScope, f.scope);
  assert.deepEqual(f.scopes, Array(3).fill(originalScope));
  a.close();
  assert.equal(a.open("another", "https://relay.invalid"), 1);
  await f.wait("status", "unpaired");
  assert.equal(f.journal, null);
  assert.equal(f.calls.length, 3);
  t.diagnostic("other profile unpaired, no journal or extra send");
  assert.equal(f.responses.length, 0);
});
test("failed rewrite after restart preserves the queued text", async t => {
  const f = fixture(), a = f.api;
  t.after(() => a.close());
  const directory = crypto.randomUUID();
  f.open = () => a.open(directory, "https://relay.invalid");
  await f.start();
  a.active(0);
  a.send("Original", null);
  const { id } = await f.wait("queued");
  a.close();
  await delay(30);
  assert.equal(f.open(), 1);
  a.active(0);
  await f.wait("status", "paired");
  assert.equal(f.calls.length, 0);
  f.failOnce = true;
  a.action("rewrite", id, "Discarded", "", -1);
  await f.wait("error", "rewrite");
  assert.equal(f.journal.rows[0].manifest.text, "Original");
  a.active(1);
  await until(() => !f.journal.rows[0].pending);
  const sent = f.calls.map(({ manifest }) => [manifest.id, manifest.text]);
  console.log({ id, rewrite: "error", sent });
  assert.deepEqual(sent, [[id, "Original"]]);
});

test("resume after offline cancellation of a renewed ID", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  await f.start();
  f.responses.push("newID");
  f.api.send("first", null);
  await until(() => f.journal.rows[0]?.manifest.id === "task-2");
  f.api.active(0);
  f.withdrawal = "unreachable";
  assert.equal(f.journal.rows[0].before, "task-1");
  f.api.action("cancel", "task-2", "", "", -1);
  const event = await until(() => {
    const e = f.api.poll();
    return e?.state === "cancel" && e;
  });
  const remaining = f.journal.rows.length;
  f.api.send("control", null);
  await until(() => f.journal.rows.some(r => r.manifest.id === "task-3"));
  assert.deepEqual(f.calls.map(c => c.manifest.id), ["task-1"]);
  f.withdrawal = "accepted";
  f.api.active(1);
  await until(() => f.journal.rows.some(r => r.manifest.id === "task-3" && !r.pending));
  const sent = f.calls.map(c => c.manifest.id);
  console.log({ cancel: event.type, remaining, sent });
  assert.deepEqual(sent, ["task-1", "task-3"]);
  assert.equal(event.type, "action");
  assert.equal(remaining, 0);
});

test("cancel paused dispatch without contacting transport", async t => {
  const f = fixture();
  const a = f.api;
  t.after(() => a.close());
  await f.start();
  a.active(false);
  assert.equal(a.send("hold", null), 1);
  const { id } = await f.wait("queued");
  f.entered = false;
  let release;
  f.block = new Promise(resolve => { release = resolve; });
  a.active(true);
  await until(() => f.entered);
  a.active(false);
  release();
  a.refresh();
  await f.wait("refreshed");
  console.log(id, "sends", f.calls.length, "attempted", f.journal.rows[0].attempted);
  assert.equal(f.calls.length, 0);
  assert.equal(f.journal.rows[0].pending, true);
  assert.equal(f.journal.rows[0].attempted, false);
  f.withdrawal = "unreachable";
  a.action("cancel", id, "", "", -1);
  await f.wait("action", "cancel");
  console.log(id, "cancelled, rows", f.journal.rows.length);
  assert.equal(f.journal.rows.length, 0);
});

test("paused first answer dispatch allows local cancellation", async t => {
  const f = fixture(), a = f.api;
  t.after(() => a.close());
  await f.start();
  a.send("hello", null);
  const root = (await f.wait("queued")).id;
  await until(() => !f.journal.rows[0].pending);
  const question = { id: "q1", kind: "question", thread: root, options: ["Blue", "Rose"], text: "Choose" };
  assert.equal(await f.receive({ receipts: [{ state: "working", id: root }], entries: [question] }), true);
  await f.wait("entry", "question");
  a.active(0);
  a.action("reply", root, "Rose", "q1", 1);
  const reply = (await f.wait("queued", "reply")).id;
  const m = f.journal.rows[1].manifest;
  assert.deepEqual([m.thread, m.answers, m.text, m.option], [root, "q1", "Rose", 1]);
  const gate = Promise.withResolvers();
  f.entered = false;
  f.block = gate.promise;
  a.active(1);
  await until(() => f.entered);
  a.active(0);
  gate.resolve();
  a.action("cancel", reply, "", "", -1);
  await f.wait("action", "cancel");
  console.log(root, reply, m.answers, m.text, "answer sends", f.calls.length - 1, "withdrawals", f.withdrawals || 0);
  assert.equal(f.calls.length, 1);
  assert.equal(f.withdrawals || 0, 0);
  assert.deepEqual(f.journal.rows.map(r => r.manifest.id), [root]);
});

test("paused retry keeps the previous attempt", async t => {
  const f = fixture(), a = f.api;
  t.after(() => a.close());
  await f.start();
  f.responses.push("unreachable");
  a.send("offline", null);
  const { id } = await f.wait("queued");
  await until(() => f.journal.rows[0].retryAt);
  assert.equal(f.journal.rows[0].attempted, true);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 6000);
  const gate = Promise.withResolvers();
  f.entered = false;
  f.block = gate.promise;
  a.active(1);
  await until(() => f.entered);
  a.active(0);
  gate.resolve();
  a.action("cancel", id, "", "", -1);
  await f.wait("action", "cancel");
  console.log(id, "retry sends", f.calls.length - 1, "withdrawals", f.withdrawals);
  assert.equal(f.calls.length, 1);
  assert.equal(f.withdrawals, 1);
  assert.equal(f.journal.rows.length, 0);
});

test("close persists accepted task after three failed writes without resending", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  f.open = () => f.api.open("close-test", "https://relay.invalid");
  await f.start();
  f.responses.push({ then(resolve) {
    f.remaining = 3;
    resolve("accepted");
  } });
  f.api.send("Review", null);
  const id = (await f.wait("queued")).id;
  await f.wait("error", "send");
  assert.equal(f.remaining, 0);
  assert.equal(f.journal.rows[0].pending, true);
  f.api.active(false);
  assert.equal(f.api.close(), 1);
  const lock = "wink:unity:" + JSON.stringify(["close-test", "https://relay.invalid"]);
  await navigator.locks.request(lock, () => {});
  const pending = f.journal.rows[0].pending;
  assert.equal(f.open(), 1);
  await f.wait("status", "paired");
  await delay(100);
  const observed = { pending, rows: f.journal.rows.map(r => r.manifest.id), calls: f.calls.map(c => c.manifest.id) };
  console.log(observed);
  assert.deepEqual(observed, { pending: false, rows: [id], calls: [id] });
});

test("close persists accepted task during first retry delay without resending", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  f.open = () => f.api.open("early-close", "https://relay.invalid");
  await f.start();
  f.responses.push({ then(resolve) {
    f.remaining = 1;
    resolve("accepted");
  } });
  f.api.send("Review", null);
  const id = (await f.wait("queued")).id;
  await until(() => f.remaining === 0);
  assert.equal(f.remaining, 0);
  assert.equal(f.journal.rows[0].pending, true);
  f.api.active(false);
  assert.equal(f.api.close(), 1);
  const lock = "wink:unity:" + JSON.stringify(["early-close", "https://relay.invalid"]);
  await navigator.locks.request(lock, () => {});
  const pending = f.journal.rows[0].pending;
  assert.equal(f.open(), 1);
  await f.wait("status", "paired");
  await delay(100);
  const observed = { pending, rows: f.journal.rows.map(r => r.manifest.id), calls: f.calls.map(c => c.manifest.id) };
  console.log(observed);
  assert.deepEqual(observed, { pending: false, rows: [id], calls: [id] });
});

test("pending restart rejects a truncated capture before transport", async t => {
  const first = fixture(), next = fixture();
  const open = api => api.open("restart", "https://relay.invalid");
  first.open = () => open(first.api);
  t.after(() => { first.api.close(); next.api.close(); });
  await first.start();
  first.api.active(false);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  assert.equal(first.api.send("Keep the capture", png), 1);
  const { id } = await first.wait("queued");
  first.api.close();
  await delay(10);
  assert.equal(first.calls.length, 0);
  const journal = Object.assign(next.seed("https://relay.invalid", "restart"), structuredClone(first.journal));
  const row = journal.rows[0];
  assert.equal(row.pending, true);
  assert.equal(row.manifest.id, id);
  const [name, blob] = row.files[0];
  assert.equal(blob.size, png.length);
  row.files[0] = [name, blob.slice(0, -1, blob.type)];
  assert.equal(row.files[0][1].size, 67);
  assert.equal(open(next.api), 1);
  next.api.active(false);
  await next.wait("status", "paired");
  assert.equal(next.calls.length, 0);
  next.api.active(true);
  await until(() => !next.journal.rows[0].pending);
  const saved = next.journal.rows[0];
  t.diagnostic(JSON.stringify({ id, expected: png.length, stored: saved.files[0][1].size, sends: next.calls.length, failure: saved.failure }));
  assert.equal(next.calls.length, 0);
  assert.equal(saved.failure, "attachments");
  assert.deepEqual(saved.manifest, row.manifest);
  assert.equal((await next.wait("task", "failed")).id, id);
});
test("R84 missing voice leaves the question open for a complete reply", async t => {
  const { readFileSync } = await import("node:fs");
  const video = readFileSync(new URL("../../../unity/Tests~/fixtures/video.webm", import.meta.url));
  const voice = readFileSync(new URL("../../../unity/Tests~/fixtures/voice.webm", import.meta.url));
  const f = fixture(), a = f.api;
  t.after(() => a.close());
  await f.start();
  a.send("Recording", null);
  const root = (await f.wait("queued")).id;
  await until(() => f.calls.length === 1);
  const q = { id: "q84", kind: "question", thread: root, text: "What happened?" };
  assert.equal(await f.receive({ receipts: [{ id: root, state: "received" }], entries: [q] }), true);
  const incomplete = a.reply_capture_voice(root, "Replay", q.id, video, 2, null);
  if (incomplete) await f.wait("queued", "reply");
  assert.equal(a.reply_capture_voice(root, "Replay", q.id, video, 2, voice), 1);
  const retry = await until(() => {
    const event = a.poll();
    return event?.state === "reply" && event;
  });
  await until(() => f.calls.length === 2);
  const { manifest, files } = f.calls[1];
  const actual = { incomplete, retry: retry.type, id: manifest.id, thread: manifest.thread,
    answers: manifest.answers, types: files.map(([, blob]) => blob.type) };
  console.log(JSON.stringify(actual));
  assert.deepEqual(actual, { incomplete: 0, retry: "queued", id: "task-2", thread: root,
    answers: q.id, types: ["video/webm", "audio/webm"] });
  assert.equal(f.journal.rows.length, 2);
  assert.deepEqual(Buffer.from(await files[0][1].bytes()), video);
  assert.deepEqual(Buffer.from(await files[1][1].bytes()), voice);
});
test("channel block during commit holds delivery until unblock", async t => {
  const f = fixture();
  const a = f.api;
  t.after(() => a.close());
  await f.start();
  a.active(0);
  assert.equal(a.send("hold", null), 1);
  const { id } = await f.wait("queued");
  f.entered = false;
  let release;
  f.block = new Promise(resolve => { release = resolve; });
  a.active(1);
  await until(() => f.entered);
  f.receive({ blockedUntil: Date.now() + 60000 });
  await f.wait("status", "blocked");
  release();
  a.refresh();
  await f.wait("refreshed");
  console.log(id, "blocked calls", f.calls.length);
  assert.equal(f.calls.length, 0);
  assert.equal(f.journal.rows[0].pending, true);
  f.receive({ blockedUntil: 0 });
  await until(() => !f.journal.rows[0].pending);
  assert.deepEqual(f.calls.map(c => c.manifest.id), [id]);
  console.log(id, "unblocked calls", f.calls.length);
});

for (const state of ["received", "taken"]) {
  test(`rewrite after ${state} acknowledges a correction persisted in the last available space`, async t => {
    const f = fixture({ fillAfterCorrection: true, editResult: state });
    t.after(() => f.api.close());
    await f.start();
    f.api.send("Original");
    const id = (await f.wait("queued")).id;
    await until(() => f.journal.rows[0]?.pending === false);
    if (state === "received") {
      await f.receive({ receipts: [{ id, state }] });
      await f.wait("task", state);
    }
    f.api.active(0);
    async function rewrite() {
      f.api.action("rewrite", id, "Updated", "", -1);
      return until(() => {
        const e = f.api.poll();
        return e?.state === "rewrite" && ["action", "error"].includes(e.type) && e;
      });
    }
    const event = await rewrite();
    assert.equal(f.full, true);
    if (event.type === "error") {
      f.full = false;
      await rewrite();
    }
    console.log(state, event.type, f.journal.rows.map(r => r.manifest.id));
    assert.equal(f.full, true);
    assert.equal(f.journal.rows.length, 2);
    const correction = f.journal.rows[1].manifest;
    assert.equal(correction.kind, "correction");
    assert.equal(correction.refersTo, id);
    assert.equal(correction.text, "Updated");
    assert.equal(event.type, "action");
    assert.equal(event.id, id);
  });
}

test("committed cancellation succeeds when storage fills after commit", async t => {
  const f = fixture();
  t.after(() => f.api.close());
  await f.start();
  f.api.send("Original");
  const id = (await f.wait("queued")).id;
  await until(() => f.journal.rows[0]?.pending === false);
  await f.receive({ receipts: [{ id, state: "received" }] });
  await f.wait("task", "received");
  f.api.active(0);
  f.fillAfterCancel = true;
  f.api.action("cancel", id, "", "", -1);
  const queued = await f.wait("queued", "cancel");
  const event = await until(() => {
    const e = f.api.poll();
    return e?.state === "cancel" && ["action", "error"].includes(e.type) && e;
  });
  const [original, cancellation] = f.journal.rows;
  console.log(id, original.cancelled, queued.id, cancellation.manifest.kind, event.type);
  assert.equal(f.full, true);
  assert.equal(original.cancelled, true);
  assert.equal(f.journal.rows.length, 2);
  assert.equal(cancellation.manifest.id, queued.id);
  assert.equal(cancellation.manifest.refersTo, id);
  assert.equal(cancellation.pending, true);
  assert.equal(event.type, "action");
  assert.equal(event.id, id);
});

test("WebGL answer highlights stay local to the question and never restore a selection", () => {
  const question = { id: "q", thread: "root", kind: "question", options: ["Red", "Green", "Blue"] };
  function hints(overrides = {}, entry = question) {
    const manifest = { id: "a", thread: "root", answers: "q", text: "Red, Blue", ...overrides };
    let event;
    task((...args) => { event = args.at(-1); }, { manifest, files: [] }, false, [entry]);
    return [event.selected, event.matched];
  }
  assert.deepEqual(hints(), ["", "0,2"]);
  assert.deepEqual(hints({ option: 0 }), ["0", ""]);
  assert.deepEqual(hints({ thread: "other" }), ["", ""]);
  assert.deepEqual(hints({ answers: "other" }), ["", ""]);
  assert.deepEqual(hints({ text: "Redwood, Blueberry" }), ["", ""]);
  assert.deepEqual(hints({}, { ...question, kind: "message" }), ["", ""]);
});
