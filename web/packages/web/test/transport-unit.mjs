import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { capability } from "../transport/packing.mjs";
import { bootstrap, sealedSize } from "../transport/limits.mjs";
import { outbox } from "../transport/outbox.mjs";
import { outcome } from "../transport/outcome.mjs";
import { declarations } from "../transport/media.mjs";
import { movieSeconds } from "../transport/mp4-duration.mjs";
import { liveWebMSeconds } from "../transport/webm-duration.mjs";
import { parseEnvelope } from "../sealed/envelope.mjs";
import { openFile } from "../sealed/files.mjs";
import { inbox, presentation, relayHost } from "../transport/inbox.mjs";
import { unhex, hex, concat } from "../sealed/bytes.mjs";
import { identity } from "../sealed/suite.mjs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { thawed } from "../../../../scripts/sealed-vectors/frozen.mjs";

test("relay host fields cannot supply unsigned attendance", () => {
  const host = { connected: true, since: 123 };
  for (const attended of [true, false]) {
    const unsigned = { ...host, attendance: { attended, reason: "Unsigned" } };
    assert.deepEqual(relayHost(unsigned), host);
  }
  assert.equal(relayHost(undefined), undefined);
});

test("tag overhead at the multipart boundary and free cap", () => {
  assert.equal(sealedSize(0), 16);
  assert.equal(sealedSize(5242800), 5242880);
  assert.equal(sealedSize(5242801), 5242881);
  assert.equal(sealedSize(39999376), 40000000);
  assert.equal(sealedSize(39999377), 40000001);
});

test("a POST collision never acknowledges the saved envelope", () => {
  const conflict = { status: 409, code: "id_taken" };
  assert.deepEqual(outcome(conflict, { envelope: true }), { newID: true });
  assert.deepEqual(outcome(conflict, { envelope: true, repeated: true }), { newID: true });
  assert.equal(outcome(conflict, { edit: true, repeated: true }).refused, "other");
  assert.equal(outcome({ ...conflict, status: 503 }, { repeated: true }), "unreachable");
});

test("the first send, an uncertain send, a replacement and a withdrawal have different answers", () => {
  const id = "20261216T101500Z-1234",
    now = Date.parse("2026-12-16T10:15:00Z");
  const ask = (code, options = {}, data = {}) => outcome({ code, status: 400, data }, { id, now, envelope: true, ...options });
  assert.equal(ask("bad_time", {}, { now: now + 601000 }).clockOffset, 601);
  assert.equal(ask("bad_time", { repeated: true }, { now: now + 601000 }), "gone");
  assert.equal(ask("bad_time", { edit: true }), "gone");
  assert.equal(ask("unknown", { withdrawal: true }).refused, "notPaired");
  assert.equal(ask("unknown", { withdrawal: true, pairedAt: now - 601000 }), "gone");
  assert.equal(ask("withdrawn").refused, "withdrawn");
  assert.equal(ask("not_waiting"), "taken");
  assert.equal(ask("bad_file", {}, { error: "bad_file" }).refused, "badFile");
  for (const flags of [{ withdrawal: true }, { edit: true }, { envelope: false }, { repeated: true }]) {
    for (const code of ["id_taken", "bad_time", "bad_file"])
      assert.equal(ask(code, flags, { error: code, now: now + 601000 }).newID, undefined);
  }
  assert.equal(ask("too_many_open").refused, "tooManyOpen");
});

test("only an over_cap refusal carries the recognised cap and opening time", () => {
  const retryAt = Date.UTC(2027, 0, 1);
  const refusal = (cap, code = "over_cap", at = retryAt) => outcome({ status: 429, code, data: { cap, retryAt: at } }, {});
  for (const cap of ["day", "month", "recordings", "weekly_media", "weekly_text", "service_media", "service_tasks"]) {
    assert.deepEqual(refusal(cap), { refused: "overCap", code: "over_cap", cap, retryAt: new Date(retryAt).toISOString() });
  }
  // Room for files has no time: it opens when one goes, so the instruction waits, as when too many are open.
  assert.deepEqual(refusal("space", "over_cap", undefined), { refused: "tooManyOpen", code: "over_cap", cap: "space" });
  assert.equal(refusal("unknown").cap, undefined);
  assert.equal(refusal("day", "rate_limited").cap, undefined);
  assert.equal(refusal("day", "over_cap", Number.MAX_SAFE_INTEGER).retryAt, undefined);
});

test("a bundled step implies working for its own instruction", () => {
  const entries = [{ kind: "note" }, { kind: "step", about: "a", text: "one" }, { kind: "step", about: "b", text: "one" }];
  const said = presentation("entry", { entries });
  assert.deepEqual(
    said.receipts.map(r => [r.id, r.state]),
    [
      ["a", "working"],
      ["b", "working"],
    ],
  );
});

function memory() {
  const data = new Map();
  return {
    lock: (_, fn) => fn(),
    get: k => structuredClone(data.get(k)),
    del: k => data.delete(k),
    put: (k, v) => data.set(k, structuredClone(v)),
  };
}

async function fixture(name) {
  return JSON.parse(await readFile(new URL("../../../../docs/vectors/sealed-1/" + name + ".json", import.meta.url)));
}
test("the sealed vectors are the frozen ones", () => {
  assert.deepEqual(thawed(fileURLToPath(new URL("../../../../docs/vectors/sealed-1", import.meta.url))), []);
});

const keys = await fixture("keys");
const host = keys.vectors.find(k => k.name === "host");
const phone = keys.vectors.find(k => k.name === "phone");
const pin = { channel: unhex(keys.channel), hostSigning: unhex(host.signingPublicKey), hostReceiving: unhex(host.receivingPublicKey) };
const ed = await crypto.subtle.importKey(
  "pkcs8",
  concat(unhex("302e020100300506032b657004220420"), unhex(phone.ed25519Seed)),
  "Ed25519",
  false,
  ["sign"],
);
const device = await identity(unhex(phone.mldsaSeed), ed, unhex(phone.signingPublicKey).slice(-32), unhex(phone.xwingSeed));

test("recreated transport repeats bytes but refuses a conflicting send or a different device", async () => {
  const store = memory(),
    requests = [];
  const ctx = {
    store,
    pin,
    device,
    request: async (_, _method, bytes) => {
      requests.push(hex(bytes));
      if (requests.length === 1) throw new Error("offline");
      return { expires: Date.now() + 100000 };
    },
  };
  const doc = { id: "20261216T101500Z-1234", text: "retry" };
  assert.equal(await outbox(ctx).send(doc, []), "unreachable");
  assert((await outbox(ctx).send(doc, [])).accepted);
  assert.equal(requests[0], requests[1]);
  assert.equal((await outbox(ctx).send({ ...doc, text: "other" }, [])).refused, "cannotSeal");
  assert.equal((await outbox({ ...ctx, device: { kid: new Uint8Array(16) } }).send(doc, [])).refused, "notPaired");
  assert.equal(requests.length, 2);
});

test("no cursor advance until kept, duplicate delivery remains harmless", async t => {
  const { vectors, state } = await fixture("readers");
  const v = vectors.find(v => v.reader === "phone" && v.expect.open === "receipt");
  t.mock.method(Date, "now", () => state.now);
  let calls = 0;
  const input = inbox({ device, pin, store: memory(), receive: () => ++calls > 1 });
  await assert.rejects(input.deliver(10, unhex(v.envelope)));
  assert.equal(await input.cursor(), 0);
  await input.deliver(10, unhex(v.envelope));
  await input.deliver(11, unhex(v.envelope));
  assert.equal(await input.cursor(), 11);
  assert.equal(calls, 2);
});

test("package resolves the explicit development build before import, with release as default", async () => {
  const { build } = await import("esbuild");
  for (const development of [false, true]) {
    const { metafile } = await build({
      stdin: { contents: "import '@trywink/web'", resolveDir: import.meta.dirname },
      bundle: true,
      write: false,
      metafile: true,
      conditions: development ? ["development"] : [],
      format: "esm",
    });
    assert.equal(
      Object.keys(metafile.inputs).some(path => path.endsWith("transport/development.mjs")),
      development,
    );
  }
});

test("a 422 offers a fresh id only without earlier uncertainty, even after restart", async () => {
  const err = { status: 422, code: "id_too_old", data: { error: "id_too_old" } };
  for (const flags of [{ edit: true }, { withdrawal: true }, { envelope: false }])
    assert.equal(outcome(err, { envelope: true, ...flags }), "gone");
  assert.equal(outcome({ ...err, status: 503 }, { envelope: true }), "unreachable");
  assert.equal(outcome({ ...err, status: 409 }, { envelope: true }), "gone");
  for (const lost of [false, true]) {
    const calls = [],
      store = memory();
    const ctx = {
      store,
      pin,
      device,
      request: async (_path, _method, bytes) => {
        calls.push(hex(bytes));
        if (lost && calls.length === 1) throw Error("lost");
        if (calls.length <= 1 + Number(lost)) throw err;
        return { expires: Date.now() + 100000 };
      },
    };
    const doc = { id: "20261216T101500Z-1234", text: "keep me" };
    if (lost) assert.equal(await outbox(ctx).send(doc, []), "unreachable");
    for (let i = 0; i < 2; i++)
      assert.deepEqual(
        await outbox(ctx).send(doc, []),
        lost ? { refused: "uncertain", code: err.code } : { refused: "idTooOld", code: err.code },
      );
    assert.equal(calls.length, 1 + Number(lost));
    if (lost) assert.equal(calls[0], calls[1]);
    else {
      const fresh = { ...doc, id: "20261218T101500Z-abcd" };
      assert.deepEqual((await outbox(ctx).send(fresh, [])).accepted, fresh);
      assert.notEqual(calls[0], calls[1]);
    }
  }
});

test("a malformed 422 cannot authorize a fresh ID or erase a lost POST", async () => {
  const doc = { id: "20261216T101500Z-1234", text: "one task" };
  for (const code of [undefined, "unexpected", "id_taken", "bad_time"]) {
    const data = code ? { error: code, now: Date.now() + 900000 } : {};
    const error = { status: 422, code, data };
    assert.equal(outcome(error, { envelope: true }), "gone");
    let calls = 0;
    const ctx = {
      store: memory(),
      pin,
      device,
      request: async () => {
        if (++calls === 1) throw Error("lost");
        throw error;
      },
    };
    const send = () => outbox(ctx).send(doc, []);
    assert.equal(await send(), "unreachable");
    for (let i = 0; i < 2; i++) assert.equal((await send()).refused, "uncertain");
    assert.equal(calls, 2);
  }
});

test("only definitive caps preserve eligibility and missing files cannot replace a lost acceptance", async () => {
  const doc = { id: "20261216T101500Z-1234", text: "once" };
  const error = (status, code) => ({ status, code, data: { error: code, retryAt: Date.now() + 1000 } });
  for (const cap of ["over_cap", "too_many_open", "file_budget"])
    for (const lost of [true, false]) {
      for (const code of ["id_too_old", "bad_file"]) {
        const responses = [error(429, cap), error(code === "bad_file" ? 400 : 422, code)];
        if (lost) responses.unshift(Error("lost 201"));
        const ctx = {
          store: memory(),
          pin,
          device,
          request: async () => {
            throw responses.shift();
          },
        };
        const send = () => outbox(ctx).send(doc, []);
        if (lost) assert.equal(await send(), "unreachable");
        assert.equal((await send()).code, cap);
        const answer = await send();
        if (lost) {
          assert.deepEqual(answer, { refused: "uncertain", code });
          assert.deepEqual(await send(), answer);
        } else if (code === "bad_file") assert.deepEqual(answer, { refused: "badFile", code });
        else assert.equal(answer.refused, "idTooOld");
      }
    }
});

test("lost file-bearing POST then expired upload stays unconfirmed across restarts", async () => {
  const calls = [],
    store = memory();
  const ctx = {
    store,
    pin,
    device,
    request: async (_, _method, bytes) => {
      calls.push(hex(bytes));
      if (calls.length === 1) throw Error("lost 201");
      throw { status: 400, code: "bad_file", data: { error: "bad_file" } };
    },
  };
  const doc = {
    id: "20261216T101500Z-1234",
    text: "keep",
    attachments: [
      {
        name: "note.txt",
        size: 2,
        contentType: "text/plain",
        file: { id: "a".repeat(32), size: 18, key: "b".repeat(64), sha256: "c".repeat(64) },
      },
    ],
  };
  const send = () => outbox(ctx).send(doc, []);
  assert.equal(await send(), "unreachable");
  assert.equal((await send()).refused, "uncertain");
  assert.equal((await send()).refused, "uncertain");
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
});

test("a task the relay says it never took gets a new id by itself, and no other", () => {
  const id = "20261216T101500Z-1234",
    made = Date.parse("2026-12-16T10:15:00Z"),
    code = "id_too_old";
  const MINUTE = 60000,
    DAY = 1440 * MINUTE;
  const after = (age, options = {}) =>
    outcome({ status: 422, code, data: { error: code, now: made + age } }, { id, envelope: true, now: made + age - 660000, ...options });
  for (const age of [11 * MINUTE, 2 * DAY, 6 * DAY]) assert.deepEqual(after(age), { newID: true, clockOffset: 660 });
  // One attempt with no answer: the relay would still have it for a day, whatever the plan.
  assert.deepEqual(after(DAY - 11 * MINUTE, { repeated: true }), { newID: true, clockOffset: 660 });
  assert.deepEqual(after(DAY - 10 * MINUTE, { repeated: true }), { refused: "uncertain", code });
  // The id is new already: another would be no better. The correction survives storage with the refusal.
  assert.deepEqual(JSON.parse(JSON.stringify(after(10 * MINUTE))), { refused: "idTooOld", code, clockOffset: 660 });
  for (const flags of [{ edit: true }, { withdrawal: true }, { envelope: false }]) assert.equal(after(DAY / 2, flags), "gone");
});

for (const lost of [false, true])
  test("its new id goes with what was already uploaded" + (lost ? ", after an answer that was lost" : ""), async t => {
    const network = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = network;
    });
    globalThis.fetch = async () => new Response(null, { headers: { etag: "one" } });
    const store = memory(),
      code = "id_too_old",
      now = Date.parse("2026-12-16T12:00:00Z");
    const calls = [],
      envelopes = [];
    const ctx = {
      store,
      pin,
      device,
      origin: "https://relay.example",
      maxFileBytes: 40000000,
      request: async (path, method, body) => {
        calls.push(method + " " + path);
        if (path === "/files") return { id: "a".repeat(32), partSize: 5242880, parts: ["https://storage.example/part"] };
        if (path !== "/envelopes") return {};
        envelopes.push(parseEnvelope(body));
        if (lost && envelopes.length === 1) throw Error("lost");
        if (envelopes.at(-1).id === old.id) throw { status: 422, code, data: { error: code, now } };
        return { expires: now + 100000 };
      },
    };
    const png = new File([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], "capture.png", { type: "image/png" });
    const old = {
      id: "20261216T101500Z-1234",
      text: "from the train",
      attachments: [{ name: "capture.png", contentType: "image/png", size: png.size }],
    };
    const fresh = { ...old, id: "20261216T120000Z-abcd" };
    if (lost) assert.equal(await outbox(ctx).send(old, [[png.name, png]]), "unreachable");
    assert.equal((await outbox(ctx).send(old, [[png.name, png]])).newID, true);
    assert.equal((await outbox(ctx).send(fresh, [[png.name, png]], old.id)).accepted.id, fresh.id);
    assert.equal(calls.filter(x => x === "POST /files").length, 1, "uploaded once");
    assert.deepEqual(
      envelopes.at(-1).files.map(f => hex(f.id)),
      ["a".repeat(32)],
    );
    assert.equal(await store.get("send:" + old.id), undefined);
    // A change made meanwhile is another task to send: nothing uploaded for the first one goes with it.
    assert.equal((await outbox(ctx).send(old, [[png.name, png]])).newID, true);
    await outbox(ctx).send({ ...fresh, id: "20261216T120001Z-abcd", text: "another" }, [[png.name, png]], old.id);
    assert.equal(calls.filter(x => x === "POST /files").length, 3);
  });

test("two tabs back after days with no network both read the same refusal", async t => {
  const network = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = network;
  });
  globalThis.fetch = async () => new Response(null, { headers: { etag: "one" } });
  const code = "id_too_old",
    store = memory();
  const ctx = {
    store,
    pin,
    device,
    origin: "https://relay.example",
    maxFileBytes: 40000000,
    request: async path => {
      if (path === "/files") return { id: "a".repeat(32), partSize: 5242880, parts: ["https://storage.example/part"] };
      if (path === "/envelopes") throw { status: 422, code, data: { error: code, now: Date.parse("2026-12-19T10:15:00Z") } };
      return {};
    },
  };
  const png = new File([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], "capture.png", { type: "image/png" });
  const doc = {
    id: "20261216T101500Z-1234",
    text: "from the train",
    attachments: [{ name: png.name, contentType: png.type, size: png.size }],
  };
  for (const tab of ["one", "the other"]) assert.equal((await outbox(ctx).send(doc, [[png.name, png]])).newID, true, tab);
});

test("with no network nothing is posted, so nothing is left in doubt", async t => {
  const own = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => Object.defineProperty(globalThis, "navigator", own));
  const line = { onLine: false };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: line });
  const code = "id_too_old",
    doc = { id: "20261216T101500Z-1234", text: "three days in the mountains" };
  let posts = 0;
  const ctx = {
    store: memory(),
    pin,
    device,
    request: async () => {
      posts++;
      throw { status: 422, code, data: { error: code, now: Date.parse("2026-12-19T10:15:00Z") } };
    },
  };
  assert.equal(await outbox(ctx).send(doc, []), "unreachable");
  assert.equal(posts, 0);
  line.onLine = true;
  assert.equal((await outbox(ctx).send(doc, [])).newID, true);
});

/** The channel's connection as a page has it, linked, with a store and a socket of the test's. */
async function linkedPage(t) {
  // Replace only browser persistence. Use the real session proof, file and envelope sealing.
  const { registerHooks } = await import("node:module");
  const store = memory();
  store.put("host", { ...pin, slot: "fixture", device: hex(device.kid), pairedAt: 1 });
  const globals = ["location", "WebSocket", "winkFixture"];
  const original = globals.map(k => Object.getOwnPropertyDescriptor(globalThis, k));
  t.after(() =>
    globals.forEach((k, i) => {
      if (original[i]) Object.defineProperty(globalThis, k, original[i]);
      else delete globalThis[k];
    }),
  );
  const page = { store, forgotten: [] };
  globalThis.location = { hostname: "app.example" };
  globalThis.WebSocket = class {
    constructor(url, protocols) {
      page.socket = { connection: this, url, protocols };
    }
    close() {}
  };
  globalThis.winkFixture = { store, device, forgotten: page.forgotten };
  const hook = registerHooks({
    resolve(name, ctx, next) {
      if (/\/transport\/(channel|connection|enrolment)\.mjs$/.test(ctx.parentURL)) {
        const source =
          name === "./store.mjs"
            ? "export const channelStore = () => globalThis.winkFixture.store"
            : name === "../sealed/index.mjs"
              ? `export * from "${new URL(name, ctx.parentURL)}";
              export const deviceIdentity = () => globalThis.winkFixture.device;
              export const forgetIdentity = async slot => { globalThis.winkFixture.forgotten.push(slot); }`
              : null;
        if (source) return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
      }
      return next(name, ctx);
    },
  });
  page.sealedTransport = (await import("../transport/channel.mjs").finally(() => hook.deregister())).sealedTransport;
  return page;
}

test("offline channel signs in, polls, renews an upload and retries identical bytes", async t => {
  const page = await linkedPage(t),
    { store, sealedTransport } = page;
  const posts = [],
    grants = [],
    polls = [];
  const doc = { id: "20261216T101500Z-1234", text: "retry", attachments: [{ name: "a.png", contentType: "image/png", size: 4 }] };
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const { pathname, search } = new URL(url);
    const path = pathname.split("/").at(-1);
    if (path === "session")
      return Response.json(
        opts.method === "GET"
          ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
          : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 3600000 },
      );
    if (path === "part") return new Response(null, { headers: { ETag: "part" } });
    assert.equal(opts.headers.Authorization, "Bearer fixture");
    if (path === "files") {
      const id = (grants.length ? "b" : "a").repeat(32);
      grants.push(id);
      return Response.json({ id, parts: ["https://storage.example/part"], partSize: 5242880 });
    }
    if (path === "complete") return grants.length === 1 ? Response.json({ error: "unknown" }, { status: 404 }) : Response.json({});
    if (opts.method === "DELETE") return Response.json({ error: "withdrawn" }, { status: 410 });
    assert.equal(path, "envelopes");
    if (opts.method === "GET") {
      polls.push(search);
      return Response.json({ more: search.includes("limit=0"), envelopes: [] });
    }
    posts.push(hex(opts.body));
    if (posts.length === 1) throw new TypeError("response lost");
    return Response.json({ error: "id_taken" }, { status: 409 });
  });
  const transport = sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => transport.stop());
  const paired = [];
  await transport.connect(event => {
    if (event.pairing === "paired") paired.push(event);
    return true;
  });
  assert.equal(await store.get("lastLinkedDevice"), hex(device.kid));
  const { socket } = page;
  assert.deepEqual(socket.protocols, ["wink.v2", "wink.token.fixture"]);
  socket.connection.onmessage({ data: JSON.stringify({ t: "enrolled" }) });
  socket.connection.onmessage({ data: JSON.stringify({ t: "enrolled" }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(paired.length, 1);
  assert.equal(paired[0].deviceID, hex(device.kid));
  await socket.connection.onclose({ code: 1006 });
  assert.equal(await transport.refresh(), true);
  assert.deepEqual(polls, ["?after=0&limit=0", "?after=0"]);
  assert.equal(await transport.testConnection(), true);
  assert.deepEqual(polls, ["?after=0&limit=0", "?after=0", "?after=0&limit=0"]);
  assert.equal((await transport.send({ ...doc, kind: "message", attachments: [] }, [])).refused, "cannotSeal");
  const files = [["a.png", new Blob([Uint8Array.of(137, 80, 78, 71)])]];
  assert.equal(await transport.send(doc, files), "unreachable");
  assert.equal(grants.length, 2);
  const retry = await transport.send(doc, files);
  assert.equal(retry.newID, true);
  assert.equal(posts.length, 2);
  assert.equal(posts[0], posts[1]);
  assert.equal((await transport.withdraw(doc.id)).refused, "withdrawn");
});

test("an unlinked browser forgets its link, and the keys it had for it", async t => {
  const page = await linkedPage(t),
    said = [];
  const { slot } = await page.store.get("host");
  assert.equal(slot, "fixture");
  t.mock.method(globalThis, "fetch", async (_url, opts) =>
    opts.method === "GET"
      ? Response.json({ challenge: "AAAAAAAAAAAAAAAAAAAAAA" })
      : Response.json({ error: "revoked", message: "unlinked" }, { status: 403 }),
  );
  const transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => transport.stop());
  await transport.connect(event => said.push(event)).catch(() => {});
  for (let i = 0; i < 2000 && !page.forgotten.length; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(said.some(event => event.pairing === "revoked"));
  assert.deepEqual(page.forgotten, [slot]);
  const host = await page.store.get("host");
  assert.ok(host.retired && host.slot !== slot);
});

test("a version that is too old says that the app needs an update, stays linked and gets in once it is taken", async t => {
  const page = await linkedPage(t),
    { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
  const waits = [],
    asked = [],
    said = [];
  let taken = false;
  t.mock.method(globalThis, "setTimeout", (_go, ms) => {
    waits.push(ms);
    return { unref() {} };
  });
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const { pathname, search } = new URL(url);
    if (!pathname.endsWith("/session")) return Response.json({});
    asked.push(opts.method + search);
    if (!taken) return Response.json({ error: "outdated", oldest: "9" }, { status: 400 });
    return Response.json(
      opts.method === "GET"
        ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
        : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 3600000 },
    );
  });
  const transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => transport.stop());
  await transport.connect(event => {
    said.push(event);
    return true;
  });
  const link = () => said.findLast(event => event.link)?.link;
  assert.deepEqual([link().reached, link().trying, link().outdated], [false, false, true]);
  assert.deepEqual(asked, ["GET?client=web/" + version]);
  assert.ok(waits.at(-1) > 3500_000, "and it does not insist: " + waits.at(-1));
  assert.ok(!said.some(event => event.pairing === "revoked") && (await page.store.get("host")));
  taken = true;
  transport.wake();
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 2000 && !page.socket; i++) await new Promise(resolve => setImmediate(resolve));
  page.socket.connection.onopen();
  page.socket.connection.onmessage({ data: '{"t":"synced"}' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([link().reached, link().outdated], [true, false]);
  assert.deepEqual(asked.slice(1), ["GET?client=web/" + version, "POST?client=web/" + version]);
});

test("an explicit check reopens a link waiting for a version retry once the relay accepts the app", async t => {
  const page = await linkedPage(t),
    links = [],
    asked = [];
  let taken = false;
  t.mock.method(globalThis, "fetch", async (url, { method }) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith("/usage")) return Response.json({ aliases: { devices: [] } });
    assert.ok(pathname.endsWith("/session"));
    asked.push(method);
    if (!taken) return Response.json({ error: "outdated", oldest: "9" }, { status: 400 });
    return Response.json(
      method === "GET"
        ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
        : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 3600000 },
    );
  });
  const transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => transport.stop());
  await transport.connect(event => {
    if (event.link) links.push(event.link);
    return true;
  });
  assert.equal(links.at(-1).outdated, true);
  assert.equal(page.socket, undefined);
  taken = true;
  const check = transport.snapshot();
  assert.equal(transport.snapshot(), check);
  assert.equal((await check).reachable, true);
  assert.ok(page.socket, "the manual check resumes work without waiting an hour");
  page.socket.connection.onmessage({ data: '{"t":"synced"}' });
  assert.equal(await transport.refresh(), true);
  assert.deepEqual([links.at(-1).reached, links.at(-1).outdated], [true, false]);
  assert.deepEqual(asked, ["GET", "GET", "POST"]);
});

/** A page that is linked and connected, with nothing going on and the time in the test's hands. */
async function pageAtRest(t) {
  const page = await linkedPage(t);
  Object.assign(page, { opened: 0, links: [], sent: [], events: [] });
  globalThis.WebSocket = class {
    protocol = "wink.v2";
    constructor() {
      page.socket = this;
      page.opened++;
    }
    send(text) {
      page.sent.push(JSON.parse(text).t);
    }
    close() {}
  };
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  t.mock.method(globalThis, "fetch", async (_url, opts) =>
    Response.json(
      opts.method === "GET"
        ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
        : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 24 * 3600_000 },
    ),
  );
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  };
  page.pass = async seconds => {
    t.mock.timers.tick(seconds * 1000);
    await settle();
  };
  page.hello = async () => {
    await page.socket.onopen();
    page.socket.onmessage({ data: '{"t":"synced"}' });
    await settle();
  };
  page.cut = async () => {
    page.links.length = 0;
    await page.socket.onclose({ code: 1006 });
    await settle();
  };
  page.transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => page.transport.stop());
  await page.transport.connect(event => {
    page.events.push(event);
    if (event.link) page.links.push(event.link);
    return true;
  });
  await page.hello();
  return page;
}

test("a connection that is cut after a while is no failure, however often: the page says that it tries, and is back at once", async t => {
  const page = await pageAtRest(t);
  for (let i = 1; i <= 5; i++) {
    await page.pass(3600);
    await page.cut();
    assert.deepEqual([page.links.at(-1).reached, page.links.at(-1).trying], [false, true], "cut " + i);
    await page.pass(2);
    assert.equal(page.opened, i + 1);
    await page.hello();
  }
  assert.deepEqual([...new Set(page.sent)], ["hello"], "and it says nothing by the clock");
  // One that ends as soon as it opens is a failure after another, and waits longer each time.
  await page.pass(1);
  for (let i = 0; i < 6; i++) {
    await page.cut();
    await page.pass(120);
    await page.hello();
  }
  const { opened } = page;
  await page.cut();
  assert.equal(page.links.at(-1).trying, false);
  await page.pass(2);
  assert.equal(page.opened, opened);
});

test("resuming a quiet channel uses its cursor and only the relay can ask for a pong", async t => {
  const page = await pageAtRest(t);
  page.transport.wake();
  assert.equal(page.opened, 1, "just heard from it");
  await page.pass(3600);
  page.transport.wake();
  page.transport.wake();
  await page.pass(1);
  assert.equal(page.opened, 2, "resume once even when two events arrive");
  await page.hello();
  await page.pass(3600);
  await page.transport.withdraw("20261216T101500Z-1234");
  assert.deepEqual(page.sent, ["hello", "hello"], "no client probe on resume, timeout or send");
  page.socket.onmessage({ data: '{"t":"ping"}' });
  await page.pass(1);
  assert.deepEqual(page.sent, ["hello", "hello", "pong"]);
  page.transport.idle();
  await page.pass(3600);
  page.transport.wake();
  await page.pass(1);
  assert.equal(page.opened, 2, "no work to resume");
});

test("a silent hello times out, only backlog progress extends its deadline and sync ends it", async t => {
  const page = await pageAtRest(t);
  await page.cut();
  await page.pass(2);
  await page.socket.onopen();
  const silent = page.socket;
  await page.pass(10);
  // A replay at the durable cursor is acknowledged before the next deadline.
  await page.store.put("inbox", { after: 1, future: [] });
  const frame = new ArrayBuffer(9);
  new DataView(frame).setBigUint64(0, 1n);
  page.socket.onmessage({ data: frame });
  await page.pass(0);
  assert.equal(page.sent.at(-1), "ack");
  await page.pass(10);
  assert.equal(page.opened, 2);
  await page.pass(6);
  await page.pass(10);
  assert.equal(page.opened, 3, "a silent socket cannot hold the queue indefinitely");
  assert.notEqual(page.socket, silent);
  await page.hello();
  await page.pass(100);
  assert.equal(page.opened, 3);
  assert.deepEqual(page.sent, ["hello", "hello", "ack", "hello"]);
});

test("an explicit check replaces a silent socket without a probe", async t => {
  const page = await pageAtRest(t);
  await page.cut();
  await page.pass(2);
  await page.socket.onopen();
  await Promise.all([page.transport.snapshot(), page.transport.snapshot()]);
  await page.pass(0);
  assert.equal(page.opened, 3);
  await page.hello();
  assert.equal(await page.transport.refresh(), true);
  assert.deepEqual(page.sent, ["hello", "hello", "hello"]);
});

test("a page that is open for longer than its session asks for another once it needs it, and its connection goes on", async t => {
  const page = await pageAtRest(t);
  const asked = [];
  let isUp = true;
  t.mock.method(globalThis, "fetch", async (url, { method, headers }) => {
    const isSession = url.includes("/session");
    asked.push(method + (isSession ? " session" : " task"));
    if (!isUp) throw new TypeError("no network");
    if (!isSession) return new Response(null, { status: headers.Authorization === "Bearer another" ? 204 : 401 });
    return Response.json(
      method === "GET"
        ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
        : { role: "device", state: "enrolled", token: "another", expires: Date.now() + 24 * 3600_000 },
    );
  });
  const withdraw = () => page.transport.withdraw("20261216T101500Z-1234");
  await page.pass(25 * 3600);
  assert.equal(await withdraw(), "accepted");
  assert.equal(await withdraw(), "accepted");
  assert.deepEqual(asked, ["GET session", "POST session", "DELETE task", "DELETE task"]);
  assert.equal(page.opened, 1);
  // With no network the message waits, and the connection begins again.
  await page.pass(1);
  isUp = false;
  await page.pass(25 * 3600);
  const { socket } = page;
  const close = t.mock.method(socket, "close");
  assert.equal(await withdraw(), "unreachable");
  assert.equal(close.mock.callCount(), 1);
});

const mediaDoc = (files, extra = {}) => ({
  id: "20261216T101500Z-f11e",
  text: "review",
  attachments: files.map(([name, blob]) => ({ name, contentType: blob.type, size: blob.size })),
  ...extra,
});
const measureAs = (mediaType, seconds) => async () => ({ mediaType, seconds });
const large = { status: 413, code: "file_too_large" };
const long = { status: 413, code: "media_too_long" };
const invalid = { status: 400, code: "invalid_media" };

// A small Blob with the given logical size avoids allocating hundreds of MiB
// to test the admission rule. The upload test below uses real bytes.
function sized(type, encrypted) {
  const size = encrypted - 16 * Math.ceil(encrypted / 1048576);
  assert.equal(sealedSize(size), encrypted);
  return Object.defineProperty(new Blob([type === "image/png" ? Uint8Array.of(137, 80, 78, 71) : "sample"], { type }), "size", {
    value: size,
  });
}

test("decimal media caps include the last byte of ciphertext and the channel plan still applies", async () => {
  for (const [kind, type, limit] of [
    ["video", "video/mp4", 8000000],
    ["audio", "audio/webm", 1000000],
    ["screenshot", "image/png", 5000000],
  ]) {
    const plan = (bytes, max = 50000000) => {
      const files = [["sample", sized(type, bytes)]];
      return declarations(mediaDoc(files), files, max, measureAs(kind, kind === "audio" ? 60 : 45));
    };
    const accepted = { mediaType: kind, recording: kind === "video" };
    if (kind !== "screenshot") accepted.durationMs = kind === "audio" ? 60000 : 45000;
    assert.deepEqual(await plan(limit), [accepted]);
    await assert.rejects(plan(limit + 1), large);
    await assert.rejects(plan(limit, limit - 1), large);
  }
  assert.equal(outcome(large, {}).refused, "tooLarge");
  assert.equal(outcome(long, {}).refused, "tooLarge");
  assert.equal(outcome(invalid, {}).refused, "invalidMedia");
});

test("packed media counts its transmitted size and measures the original", async () => {
  for (const [type, kind, limit] of [
    ["audio/mp4", "audio", 1000000],
    ["image/png", "screenshot", 5000000],
  ]) {
    const files = [["sample", sized(type, limit * 2)]];
    const plan = size =>
      declarations(mediaDoc(files), files, Infinity, measureAs(kind, kind === "audio" ? 60 : 45), [
        { packed: true, ciphertext: { length: size } },
      ]);
    assert.equal((await plan(limit))[0].mediaType, kind);
    await assert.rejects(plan(limit + 1), large);
  }
});

test("recording duration is measured, rounded up, positive and never silently capped", async () => {
  for (const kind of ["audio", "video"]) {
    const files = [["sample.webm", new Blob(["bytes"], { type: kind + "/webm" })]];
    const doc = mediaDoc(files, { recording: { duration: 1, kind: "screen" } });
    const check = duration => declarations(doc, files, Infinity, measureAs(kind, duration));
    assert.equal((await check(0.0004))[0].durationMs, 1);
    const max = kind === "audio" ? 60 : 45;
    assert.equal((await check(max - 0.0001))[0].durationMs, max * 1000);
    await assert.rejects(check(max + 0.0001), long);
    for (const bad of [0, -1, NaN, Infinity, undefined, "5"]) await assert.rejects(check(bad), invalid);
  }
});

test("known file types never fall through to generic documents, including unnamed WebM blobs", async () => {
  const files = [
    ["file-1", new Blob([Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3)])],
    ["SOUND.M4A", new Blob(["audio"])],
    ["file-3", new Blob([Uint8Array.of(0x89, 80, 78, 71)])],
    ["photo.JPEG", new Blob([Uint8Array.of(255, 216, 255)])],
    ["fake.png", new Blob(["text"], { type: "image/png" })],
    ["notes.txt", new Blob(["text"], { type: "text/plain" })],
    ["data.bin", new Blob([])],
  ];
  for (const pair of files.splice(4)) await assert.rejects(declarations(mediaDoc([pair]), [pair], Infinity), invalid);
  const list = await declarations(mediaDoc(files), files, Infinity, measureAs("audio", 3));
  assert.deepEqual(
    list.map(m => m.mediaType),
    ["audio", "audio", "screenshot", "screenshot"],
  );
  assert.ok(list.every(m => !m.recording && !("grouped" in m)));
  assert.ok(list.every(m => "durationMs" in m === (m.mediaType === "audio")));
});

test("all members of a category share a ciphertext cap, including independent images", async () => {
  const shot = extra => {
    const files = [
      ["page.html", sized("text/html", 1000000)],
      ["strokes.svg", sized("image/svg+xml", 1000000 + extra)],
      ["independent.png", sized("image/png", 3000000)],
      ["voice.webm", sized("audio/webm", 1000000)],
    ];
    return declarations(mediaDoc(files, { view: {} }), files, 40000000, measureAs("audio", 15));
  };
  assert.deepEqual(await shot(0), [
    { mediaType: "screenshot", recording: false, grouped: true },
    { mediaType: "screenshot", recording: false, grouped: true },
    { mediaType: "screenshot", recording: false },
    { mediaType: "audio", recording: false, durationMs: 15000 },
  ]);
  await assert.rejects(shot(1), large);
  const page = (extra, duration = 45, t = 44) => {
    const timeline = {
      duration,
      frames: [
        { file: "frame-0001.html", t: 0 },
        { file: "frame-0002.html", t },
      ],
    };
    const json = new Blob([JSON.stringify(timeline)], { type: "application/json" });
    const files = [
      ["timeline.json", json],
      ["frame-0001.html", sized("text/html", 5000000)],
      ["frame-0002.html", sized("text/html", 3000000 - sealedSize(json.size) + extra)],
      ["voice.webm", sized("audio/webm", 1000000)],
    ];
    return declarations(mediaDoc(files, { recording: { kind: "page", duration: 45 } }), files, 40000000, measureAs("audio", 58));
  };
  assert.deepEqual(await page(0), [
    ...Array(3).fill({ mediaType: "video", recording: true, durationMs: 45000, grouped: true }),
    { mediaType: "audio", recording: false, durationMs: 58000 },
  ]);
  await assert.rejects(page(1), large);
  await assert.rejects(page(0, 91), long);
  await assert.rejects(page(0, 44), invalid);
  await assert.rejects(page(0, 45, 46), invalid);
});

test("a web video says why it was not converted, in MP4 and WebM, and an edit keeps it", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { headers: { ETag: "fixture" } }));
  for (const type of ["video/mp4", "video/webm;codecs=vp9,opus"]) {
    const files = [
      ["video." + type.slice(6, 10), new Blob(["screen"], { type })],
      ["voice.webm", new Blob(["voice"], { type: "audio/webm" })],
      ["shot.png", new Blob([Uint8Array.of(137, 80, 78, 71)], { type: "image/png" })],
    ];
    const manifest = mediaDoc(files, { recording: { kind: "screen", duration: 2 } }),
      declared = [];
    const ctx = {
      store: memory(),
      pin,
      device,
      maxFileBytes: 40000000,
      measureMedia: blob => ({ mediaType: blob.type.startsWith("video/") ? "video" : "audio", seconds: 2 }),
      request: async (path, _method, body) => {
        if (path !== "/files") return {};
        declared.push(body);
        return { id: String(declared.length).padStart(32, "0"), partSize: 5242880, parts: ["https://storage.example/part"] };
      },
    };
    const { accepted } = await outbox(ctx).send(manifest, files);
    const notes = accepted.attachments.map(a => a.file.videoTransfer);
    assert.deepEqual(notes, [{ codec: "original", originalReason: "unsupported" }, undefined, undefined]);
    const edited = await outbox(ctx).edit({ ...accepted, text: "edit" }, []);
    assert.deepEqual(
      edited.accepted.attachments.map(a => a.file.videoTransfer),
      notes,
    );
    // The relay never learns it: the note travels inside the sealed instruction only.
    assert.ok(!JSON.stringify(declared).includes("videoTransfer"));
  }
});

test("grants describe each sealed file, edits preserve record flags and a lost POST replays identical bytes", async t => {
  const store = memory(),
    grants = [],
    parts = [],
    envelopes = [];
  const files = [
    ["video.webm", new Blob(["screen bytes"], { type: "video/webm" })],
    ["voice.webm", new Blob(["voice bytes"], { type: "audio/webm" })],
    ["shot.png", new Blob([Uint8Array.of(137, 80, 78, 71)], { type: "image/png" })],
  ];
  const manifest = mediaDoc(files, { recording: { kind: "screen", duration: 45 } });
  const ctx = {
    store,
    pin,
    device,
    maxFileBytes: 40000000,
    measureMedia: blob =>
      blob.type.startsWith("video/") ? { mediaType: "video", seconds: 44.984 } : { mediaType: "audio", seconds: 3.125 },
    request: async (path, _method, body) => {
      if (path === "/files") {
        grants.push(body);
        return { id: String(grants.length).padStart(32, "0"), partSize: 5242880, parts: ["https://storage.example/part"] };
      }
      if (path.endsWith("/complete")) return {};
      envelopes.push(body);
      if (envelopes.length === 1) throw Error("first answer lost");
      return { counted: true };
    },
  };
  t.mock.method(globalThis, "fetch", async (_, opts) => {
    parts.push(opts.body.slice());
    return new Response(null, { headers: { ETag: "fixture" } });
  });
  assert.equal(await outbox(ctx).send(manifest, files), "unreachable");
  const { accepted } = await outbox(ctx).send(manifest, files);
  assert.deepEqual(envelopes[0], envelopes[1]);
  assert.ok((await outbox(ctx).edit({ ...accepted, text: "edit" }, [])).accepted);
  assert.deepEqual(grants, [
    { singlePut: true, size: 28, mediaType: "video", durationMs: 44984, recording: true },
    { singlePut: true, size: 27, mediaType: "audio", durationMs: 3125, recording: false },
    { singlePut: true, size: 20, mediaType: "screenshot", recording: false },
  ]);
  assert.equal(envelopes.length, 3);
  for (const bytes of envelopes)
    assert.deepEqual(
      parseEnvelope(bytes).files.map(f => f.recording),
      [true, false, false],
    );
  for (const [i, a] of accepted.attachments.entries()) {
    assert.equal(a.file.size, grants[i].size);
    assert.deepEqual(
      await openFile({ key: unhex(a.file.key), hash: unhex(a.file.sha256), ciphertext: parts[i] }),
      new Uint8Array(await files[i][1].arrayBuffer()),
    );
  }
});

test("reject the entire send before any grant if even its last attachment is invalid", async () => {
  let calls = 0;
  const ctx = {
    store: memory(),
    pin,
    device,
    request: () => {
      calls++;
    },
    maxFileBytes: 40000000,
  };
  const files = [
    ["first.png", new Blob([Uint8Array.of(137, 80, 78, 71)])],
    ["last.mp4", new Blob(["video"], { type: "video/mp4" })],
  ];
  for (const [seconds, code] of [
    [90.001, "media_too_long"],
    [Infinity, "invalid_media"],
  ]) {
    const result = await outbox({ ...ctx, measureMedia: measureAs("video", seconds) }).send(mediaDoc(files), files);
    assert.equal(result.code, code);
  }
  files[1][1] = sized("audio/webm", 1000001);
  assert.equal((await outbox(ctx).send(mediaDoc(files), files)).code, "file_too_large");
  assert.equal(calls, 0);
});

test("an upload that goes on is not measured again", async t => {
  const store = memory(),
    calls = [];
  const files = [["voice.webm", new Blob(["voice"], { type: "audio/webm" })]];
  const doc = mediaDoc(files);
  const ctx = {
    store,
    pin,
    device,
    policy: (await import("../transport/limits.mjs")).bootstrap,
    measureMedia: measureAs("audio", 1.5),
    request: async (path, _method, body) => {
      calls.push(path);
      if (path === "/files") {
        assert.deepEqual(body, { singlePut: true, size: 21, mediaType: "audio", durationMs: 1500, recording: false });
        return { id: "d".repeat(32), partSize: 5242880, parts: ["https://storage.example/part"] };
      }
      if (calls.length === 2) throw { status: 503 };
      return {};
    },
  };
  t.mock.method(globalThis, "fetch", async () => new Response(null, { headers: { ETag: "fixture" } }));
  assert.equal(await outbox(ctx).send(doc, files), "unreachable");
  const next = await outbox({
    ...ctx,
    measureMedia: () => {
      throw Error("unexpected probe");
    },
  }).send(doc, files);
  assert.equal(next.accepted.attachments[0].file.id, "d".repeat(32));
  const path = "/files/" + "d".repeat(32) + "/complete";
  assert.deepEqual(calls, ["/files", path, path, "/envelopes"]);
});

test("already sealed bytes need no new media declaration even after restart", async () => {
  const store = memory(),
    files = [["voice.webm", new Blob(["old"], { type: "audio/webm" })]];
  const doc = mediaDoc(files),
    bytes = Uint8Array.of(1, 2, 3);
  await store.put("send:" + doc.id, { device: hex(device.kid), manifest: doc, source: JSON.stringify(doc), bytes, attempted: true });
  const requests = [];
  const ctx = {
    store,
    device,
    pin,
    request: async (path, _method, body) => {
      requests.push([path, body]);
      return {};
    },
  };
  assert.ok((await outbox(ctx).send(doc, [])).accepted);
  assert.deepEqual(requests, [["/envelopes", bytes]]);
});

test("one capture and one page recording use separate encrypted budgets with or without voice", async () => {
  const blob = new Blob([
    JSON.stringify({
      duration: 5,
      frames: [{ file: "frame-0001.html", t: 0 }],
      scroll: [{ t: 0 }],
      taps: [{ t: 3 }],
      strokes: [[[100, 100, 5]]],
    }),
  ]);
  const check = (voice, shot = 0, page = 0) => {
    const files = [
      ["page.html", sized("text/html", 4000000 + shot)],
      ["strokes.svg", sized("image/svg+xml", 1000000)],
      ["timeline.json", blob],
      ["frame-0001.html", sized("text/html", 8000000 - sealedSize(blob.size) + page)],
    ];
    if (voice) files.push(["voice.webm", sized("audio/webm", 1000000)]);
    return declarations(mediaDoc(files, { view: {}, recording: { kind: "page", duration: 5 } }), files, 40000000, measureAs("audio", 4));
  };
  for (const voice of [false, true]) {
    const result = await check(voice);
    assert.deepEqual(result, [
      ...Array(2).fill({ mediaType: "screenshot", recording: false, grouped: true }),
      ...Array(2).fill({ mediaType: "video", recording: true, grouped: true, durationMs: 5000 }),
      ...(voice ? [{ mediaType: "audio", recording: false, durationMs: 4000 }] : []),
    ]);
    await assert.rejects(check(voice, 1, 0), large);
    await assert.rejects(check(voice, 0, 1), large);
  }
});

test("names alone do not enable a page renderer, standalone SVG is rejected, and empty documents are rejected", async () => {
  const names = [
    ["page.html", new Blob(["page"])],
    ["timeline.json", new Blob(["{}"])],
    ["frame-0001.html", new Blob(["frame"])],
    ["empty.txt", new Blob([])],
  ];
  for (const pair of names) await assert.rejects(declarations(mediaDoc([pair]), [pair], Infinity), invalid);
  for (const last of [
    ["strokes.svg", new Blob(["<svg/>"])],
    ["art", new Blob(["image"], { type: "image/svg+xml" })],
    ["empty.png", new Blob([])],
    ["empty.webm", new Blob([])],
  ]) {
    const files = [last];
    let calls = 0;
    const ctx = {
      store: memory(),
      pin,
      device,
      maxFileBytes: 40000000,
      request: () => {
        calls++;
      },
    };
    assert.equal((await outbox(ctx).send(mediaDoc(files), files)).code, "invalid_media");
    assert.equal(calls, 0);
  }
});

test("times in a page timeline must belong to this recording, including scrolls, taps and the points of a stroke", async () => {
  for (const extra of [
    { scroll: [{ t: -1 }] },
    { taps: [{ t: 5.001 }] },
    { strokes: [[[1, 1, 37]]] },
    { scroll: {} },
    { taps: [{}] },
    { strokes: [[[1, 1, null]]] },
  ]) {
    const data = { duration: 5, frames: [{ file: "frame-0001.html", t: 1 }], ...extra };
    const files = [
      ["timeline.json", new Blob([JSON.stringify(data)])],
      ["frame-0001.html", new Blob(["page"])],
    ];
    await assert.rejects(declarations(mediaDoc(files, { recording: { kind: "page", duration: 5 } }), files, Infinity), invalid);
  }
});

test("a rejection of a repeated envelope keeps delivery evidence and suppresses further network retries", async () => {
  const store = memory(),
    files = [["voice.webm", new Blob(["old"], { type: "audio/webm" })]];
  const doc = mediaDoc(files),
    bytes = Uint8Array.of(1, 2, 3),
    key = "send:" + doc.id;
  await store.put(key, { device: hex(device.kid), manifest: doc, source: JSON.stringify(doc), bytes, attempted: true });
  const requests = [];
  const ctx = {
    store,
    device,
    pin,
    request: async (path, _method, body) => {
      requests.push([path, body]);
      throw invalid;
    },
  };
  for (let i = 0; i < 3; i++) assert.deepEqual(await outbox(ctx).send(doc, []), { refused: "uncertain", code: "invalid_media" });
  assert.deepEqual(requests, [["/envelopes", bytes]]);
  assert.deepEqual((await store.get(key)).bytes, bytes);
});

test("same-second edits compare the actual bytes and a lost PUT replays the original encrypted body", async t => {
  const store = memory(),
    parts = [],
    envelopes = [];
  const make = value => [
    ["page.html", new Blob(["<p>" + value + "</p>"], { type: "text/html" })],
    ["strokes.svg", new Blob(["<svg/>"], { type: "image/svg+xml" })],
  ];
  const a = make(1),
    b = make(2);
  const manifest = mediaDoc(a, { view: {}, createdAt: "2026-12-16T10:15:00Z" });
  const ctx = {
    store,
    pin,
    device,
    maxFileBytes: 40000000,
    request: async (path, method, body) => {
      if (path === "/files")
        return { id: String(parts.length + 1).padStart(32, "0"), partSize: 5242880, parts: ["https://storage.example/part"] };
      if (path.endsWith("/complete")) return {};
      assert.equal(method, "PUT");
      envelopes.push(body);
      if (envelopes.length === 2) throw Error("lost");
      return {};
    },
  };
  t.mock.method(globalThis, "fetch", async (_, opts) => {
    parts.push(opts.body.slice());
    return new Response(null, { headers: { ETag: "fixture" } });
  });
  assert.ok((await outbox(ctx).edit(manifest, a)).accepted);
  assert.equal(await outbox(ctx).edit(manifest, b), "unreachable");
  const { accepted } = await outbox(ctx).edit(manifest, make(2));
  assert.deepEqual((await outbox(ctx).edit(manifest, make(2))).accepted, accepted);
  assert.equal(parts.length, 4);
  assert.equal(envelopes.length, 3);
  assert.deepEqual(envelopes[1], envelopes[2]);
  const file = accepted.attachments[0].file;
  assert.equal(
    new TextDecoder().decode(await openFile({ key: unhex(file.key), hash: unhex(file.sha256), ciphertext: parts[2] })),
    "<p>2</p>",
  );
});

test("BMP and TIFF use the image budget even when an unnamed Blob has no media type", async () => {
  for (const name of ["file-1", "clip.bin"]) {
    const files = ["424d3600000000000000360000002800", "49492a0008000000", "4d4d002a00000008"].map(magic => [
      name,
      new Blob([unhex(magic)], { type: "application/octet-stream" }),
    ]);
    assert.deepEqual(
      await declarations(mediaDoc(files), files, 20000000),
      Array(files.length).fill({ mediaType: "screenshot", recording: false }),
    );
  }
});

test("streamed WebM measures the complete final video frame and Opus samples after padding", () => {
  // Tiny EBML segments model the timestamp tables, independently of codecs
  // installed on a test runner. Real MediaRecorder blobs are in measure.js.
  const element = (id, body) => {
    const size = body.length;
    return concat(unhex(id), size < 127 ? Uint8Array.of(128 + size) : Uint8Array.of(64 + (size >> 8), size & 255), body);
  };
  const entry = (type, options) => element("1654ae6b", element("ae", concat(unhex("d781018381"), Uint8Array.of(type), options)));
  const live = (track, events, info = new Uint8Array()) => concat(unhex("1a45dfa38018538067ff"), info, track, unhex("1f43b675ff"), events);
  const video = entry(1, unhex("23e3838402625a00")); // 40 ms
  const block = unhex("a3858100008000");
  const at = ms => concat(unhex("e783"), Uint8Array.of(ms >> 16, ms >> 8, ms), block);
  assert.equal(liveWebMSeconds(live(video, at(89960))), 90);
  assert.equal(liveWebMSeconds(live(video, at(90000))), 90.04);
  assert.equal(liveWebMSeconds(live(entry(1, new Uint8Array()), at(90000))), 90.001);
  assert.equal(liveWebMSeconds(live(video, at(90000), unhex("1549a9668744898442b40000"))), undefined);
  const audio = entry(2, unhex("8686415f4f50555356aa83632ea0")); // Opus, 6.5 ms codec delay
  const first = unhex("e78100a38781000080f8fffe");
  const last = element("a0", unhex("a18781001500f8fffe9b810775a28400cdfe60")); // 13.5 ms discard padding
  assert.equal(liveWebMSeconds(live(audio, concat(first, last))), 0.02);
  assert.equal(liveWebMSeconds(live(audio, concat(first, last), unhex("1549a9668744898442b40000"))), 0.02);
  assert.equal(liveWebMSeconds(live(audio, unhex("e78100a38881000080fb03fffe"))), 0.0535);
});

test("a file of no accepted type stops before any request", async () => {
  const files = [["old.txt", new Blob(["x"])]];
  const ctx = { store: memory(), device, pin, maxFileBytes: 40000000, request: async () => assert.fail() };
  assert.equal((await outbox(ctx).send(mediaDoc(files), files)).code, "invalid_media");
});

test("outbox rejects new overlong text before any request", async () => {
  const ctx = { store: memory(), device, pin, request: async () => assert.fail() };
  const doc = { ...mediaDoc([]), text: "👩‍🚀".repeat(281) };
  for (const action of ["send", "edit"]) assert.equal((await outbox(ctx)[action](doc, [])).code, "text_too_long");
});

test("a short grapheme sequence may occupy at most 5,000 UTF-8 bytes", async () => {
  const full = "ab" + "\u0301".repeat(2499);
  for (const action of ["send", "edit"]) {
    let calls = 0;
    const ctx = {
      store: memory(),
      device,
      pin,
      request: async () => {
        calls++;
        return {};
      },
    };
    const doc = { ...mediaDoc([]), text: full + "x" };
    assert.equal((await outbox(ctx)[action](doc, [])).code, "text_too_long");
    assert.equal(calls, 0);
    assert.ok((await outbox(ctx)[action]({ ...doc, text: full }, [])).accepted);
    assert.equal(calls, 1);
  }
});

test("cached video uploads cannot resume above 12 MB", async () => {
  for (const grouped of [false, true]) {
    const store = memory(),
      files = [["one", sized("video/mp4", grouped ? 5000000 : 12000001)]];
    if (grouped) files.push(["two", sized("video/mp4", 7000001)]);
    const doc = mediaDoc(files),
      media = files.map(() => ({ mediaType: "video", grouped }));
    await store.put("send:" + doc.id, { device: hex(device.kid), manifest: doc, source: JSON.stringify(doc), media });
    assert.equal((await outbox({ store, device, pin, request: () => assert.fail() }).send(doc, files)).code, "file_too_large");
  }
});

test("an overlong POST or PUT can replay only previously attempted bytes", async () => {
  for (const edit of [false, true]) {
    const doc = { ...mediaDoc([]), text: "a".repeat(281) },
      store = memory(),
      requests = [],
      bytes = Uint8Array.of(9);
    const transport = outbox({
      store,
      device,
      pin,
      request: async (_path, _method, body) => {
        requests.push(body);
        return {};
      },
    });
    for (const attempted of [false, true]) {
      await store.put((edit ? "edit:" : "send:") + doc.id, {
        device: hex(device.kid),
        manifest: doc,
        source: JSON.stringify(doc),
        bytes,
        attempted,
      });
      const result = await transport.replayLongText(doc, [], edit);
      if (attempted) assert.ok(result.accepted);
      else assert.equal(result.code, "text_too_long");
    }
    assert.deepEqual(requests, [bytes]);
  }
});

test("POST and PUT count the real sealed envelope once per category, even with multiple references", async () => {
  const limits = [1000000, 8000000, 5000000];
  const types = ["audio/webm", "video/mp4", "image/png"];
  for (const action of ["send", "edit"]) {
    const run = async (overhead, excess = -1) => {
      const requests = [];
      const ctx = {
        store: memory(),
        pin,
        device,
        request: async (_path, method, body) => {
          requests.push({ method, bytes: body.byteLength });
          return {};
        },
      };
      const doc = mediaDoc([]);
      for (const [i, limit] of limits.entries()) {
        for (const size of [250000, limit - 250000 - overhead + Number(i === excess)]) {
          doc.attachments.push({
            name: "clip" + doc.attachments.length,
            contentType: types[i],
            size: size - 16 * Math.ceil(size / 1048576),
            file: { id: String(doc.attachments.length).padStart(32, "0"), size, key: "b".repeat(64), sha256: "c".repeat(64) },
          });
        }
      }
      const result = await outbox(ctx)[action](doc, []);
      if (excess >= 0) {
        assert.equal(result.code, "file_too_large");
        assert.equal(requests.length, 0);
      } else {
        assert.ok(result.accepted);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].method, action === "send" ? "POST" : "PUT");
        return requests[0].bytes;
      }
    };
    const envelope = await run(50000);
    assert.equal(await run(envelope), envelope);
    for (const i of limits.keys()) await run(envelope, i);
  }
});

test("one byte over the sealed budget requests no grant, even on a replacement", async () => {
  for (const [mime, kind, limit] of [
    ["audio/webm", "audio", 1000000],
    ["video/mp4", "video", 8000000],
    ["image/png", "screenshot", 5000000],
  ]) {
    let calls = 0,
      overhead;
    const ctx = {
      store: memory(),
      pin,
      device,
      maxFileBytes: 40000000,
      measureMedia: measureAs(kind, 1),
      request: async (_path, _method, bytes) => {
        calls++;
        overhead = bytes.byteLength;
        return {};
      },
    };
    const reference = mediaDoc([["clip", sized(mime, limit - 50000)]], { text: "👩‍🚀 🎬" });
    reference.attachments[0].file = { id: "a".repeat(32), size: limit - 50000, key: "b".repeat(64), sha256: "c".repeat(64) };
    assert.ok((await outbox(ctx).send(reference, [])).accepted);
    assert.ok(overhead > 0);
    calls = 0;
    for (const action of ["send", "edit"]) {
      const files = [["clip", sized(mime, limit - overhead + 1)]];
      const doc = mediaDoc(files, { text: reference.text });
      const result = await outbox({ ...ctx, store: memory() })[action](doc, files);
      assert.equal(result.code, "file_too_large");
      assert.equal(calls, 0);
    }
  }
});

test("the relay's attachment deadline takes precedence for uploads and replays", () => {
  for (const hour of [5, 6]) {
    const retryAt = Date.UTC(2027, hour === 5 ? 6 : 0, 1, hour);
    for (const repeated of [false, true]) {
      const result = outcome({ status: 429, code: "file_budget", data: { retryAt } }, { now: retryAt - 1, repeated, envelope: true });
      assert.equal(result.retryAt, new Date(retryAt).toISOString());
    }
  }
});

test("a file budget without a deadline reopens at midnight UTC", () => {
  for (const now of [Date.UTC(2026, 11, 31), Date.UTC(2026, 11, 31, 23, 59, 59, 999)]) {
    assert.deepEqual(outcome({ status: 429, code: "file_budget" }, { now }), {
      refused: "overCap",
      code: "file_budget",
      cap: "files",
      retryAt: "2027-01-01T00:00:00.000Z",
    });
  }
});

test("a budget refusal on the second part pauses once and an expired or outdated upload restarts from part one", async t => {
  const origin = "https://relay.example";
  const files = [["clip.webm", new Blob([new Uint8Array(5242881)], { type: "video/webm" })]];
  const manifest = mediaDoc(files);
  for (const action of ["send", "edit"])
    for (const outdated of [false, true]) {
      const store = memory(),
        uploads = [],
        requests = [];
      let grant = 0;
      const ctx = {
        store,
        device,
        pin,
        origin,
        measureMedia: measureAs("video", 8),
        request: async (path, _method, data) => {
          requests.push(path);
          if (path === "/files") {
            grant++;
            return { id: String(grant).padStart(32, "0"), partSize: 5242880, parts: [1, 2].map(n => origin + "/" + grant + "/" + n) };
          }
          if (path.endsWith("/upload")) throw outdated ? { status: 400, code: "invalid_media" } : { status: 404, code: "unknown" };
          if (path.endsWith("/complete")) assert.deepEqual(data.etags, ["/2/1", "/2/2"]);
          return {};
        },
      };
      const mock = t.mock.method(globalThis, "fetch", async url => {
        uploads.push(url.pathname);
        if (url.pathname === "/1/2") return Response.json({ error: "file_budget" }, { status: 429 });
        return new Response(null, { headers: { ETag: url.pathname } });
      });
      const result = await outbox(ctx)[action](manifest, files);
      assert.equal(result.refused, "overCap");
      assert.equal(result.cap, "files");
      assert.match(result.retryAt, /T00:00:00.000Z$/);
      assert.deepEqual(uploads, ["/1/1", "/1/2"]);
      assert.deepEqual(requests, ["/files"]);
      assert.ok((await outbox(ctx)[action](manifest, files)).accepted);
      assert.deepEqual(uploads, ["/1/1", "/1/2", "/2/1", "/2/2"]);
      assert.equal(requests.filter(path => path.startsWith("/envelopes")).length, 1);
      mock.mock.restore();
    }
});

test("a part refused while the relay pauses media keeps the pause and when it ends", async t => {
  const retryAt = Date.UTC(2027, 0, 1);
  for (const [cap, kept] of [
    ["service_media", "service_media"],
    ["weekly_media", "weekly_media"],
    ["day", undefined],
  ]) {
    const origin = "https://relay.example",
      files = [["clip.webm", new Blob([new Uint8Array(5242881)], { type: "video/webm" })]];
    const ctx = {
      store: memory(),
      device,
      pin,
      origin,
      measureMedia: measureAs("video", 8),
      request: async path =>
        path === "/files" ? { id: "1".padStart(32, "0"), partSize: 5242880, parts: [1, 2].map(n => origin + "/1/" + n) } : {},
    };
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "over_cap", cap, retryAt }, { status: 429 }));
    const result = await outbox(ctx).send(mediaDoc(files), files);
    assert.equal(result.cap, kept);
    if (kept) assert.equal(result.retryAt, new Date(retryAt).toISOString());
    mock.mock.restore();
  }
});

test("a slow uplink has the time each part needs, inside the life of its address", async t => {
  const origin = "https://relay.example";
  let deadline, speed;
  t.mock.method(AbortSignal, "timeout", ms => {
    deadline = ms;
    return new AbortController().signal;
  });
  // Time is worked out, not spent: at `speed` bits per second the part is up before its deadline or it is cut.
  const waits = [];
  t.mock.method(globalThis, "fetch", async (_, { body }) => {
    waits.push(deadline);
    if ((body.byteLength * 8000) / speed > deadline) throw new DOMException("timeout", "TimeoutError");
    return new Response(null, { headers: { ETag: "part" } });
  });
  for (const [bytes, partSize] of [
    [7950000, 8000000],
    [7950000, 5242880],
    [100000, 5242880],
  ]) {
    speed = 500000;
    waits.length = 0;
    const files = [["clip.webm", sized("video/webm", bytes)]];
    Object.defineProperty(files[0][1], "arrayBuffer", { value: async () => new ArrayBuffer(files[0][1].size) });
    const manifest = mediaDoc(files);
    const ctx = {
      store: memory(),
      device,
      pin,
      origin,
      maxFileBytes: 12000000,
      measureMedia: measureAs("video", 8),
      request: async path =>
        path === "/files" ? { id: "a".repeat(32), partSize, parts: Array(Math.ceil(bytes / partSize)).fill(origin + "/part") } : {},
    };
    assert.ok((await outbox(ctx).send(manifest, files)).accepted, bytes + " bytes at 0.5 Mbit/s");
    assert.equal(waits.length, Math.ceil(bytes / partSize), "no part goes twice");
    assert.ok(waits.every(ms => ms >= 60000 && ms < 5 * 60000));
  }
});

test("file budget on a first envelope is definitive, while a lost answer preserves replay evidence", async () => {
  for (const action of ["send", "edit"])
    for (const lost of [false, true]) {
      const store = memory(),
        doc = mediaDoc([]);
      let first = true;
      const transport = outbox({
        store,
        device,
        pin,
        request: async () => {
          if (lost && first) {
            first = false;
            throw Error("lost");
          }
          throw { status: 429, code: "file_budget", data: { error: "file_budget" } };
        },
      });
      if (lost) assert.equal(await transport[action](doc, []), "unreachable");
      const answer = await transport[action](doc, []);
      assert.equal(answer.cap, lost ? "filesReplay" : "files");
      assert.equal((await store.get(action + ":" + doc.id)).attempted, lost);
    }
});

test("MP4 and M4A use presentation ticks, excluding AAC priming, and include fragmented runs", () => {
  const word = n => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const box = (name, ...parts) => {
    const data = Buffer.concat(parts);
    return Buffer.concat([word(8 + data.length), Buffer.from(name), data]);
  };
  const ftyp = box("ftyp", Buffer.from("isom"));
  const rate = 48000,
    limit = 90 * rate;
  const track = ticks =>
    box(
      "trak",
      box("tkhd", Buffer.alloc(12), word(1), word(0), word(ticks)),
      box("mdia", box("mdhd", Buffer.alloc(12), word(rate), word(ticks + 1024))),
    );
  const movie = (ticks, trackTicks = ticks) =>
    Buffer.concat([ftyp, box("moov", box("mvhd", Buffer.alloc(12), word(rate), word(ticks)), track(trackTicks))]);
  assert.equal(movieSeconds(movie(limit)), 90);
  assert.equal(movieSeconds(movie(limit + 48)), 90.001);
  assert.equal(movieSeconds(movie(limit, limit + 480)), 90.01);
  const fragment = box(
    "moof",
    box(
      "traf",
      box("tfhd", word(0), word(1)),
      box("tfdt", word(0x01000000), word(0), word(limit - 960)),
      box("trun", word(0x300), word(2), word(960), word(42), word(48), word(1)),
    ),
  );
  assert.equal(movieSeconds(Buffer.concat([movie(0), fragment])), 90.001);
  const extended = Buffer.concat([
    ftyp,
    box("moov", box("mvhd", word(0x01000000), Buffer.alloc(16), word(rate), word(0), word(limit + 48))),
  ]);
  assert.equal(movieSeconds(extended), 90.001);
  assert.throws(() => movieSeconds(extended.subarray(0, -1)));
  assert.equal(movieSeconds(Uint8Array.of(0, 1, 2)), undefined);
});

test("live WebM audio can use Opus packet timing when the browser stays at Infinity", async () => {
  const { measure } = await import("../transport/measure.mjs");
  const bytes = unhex("1a45dfa38018538067ff1654ae6b96ae94d781018381028686415f4f50555356aa83632ea01f43b675ffe78100a38781000080f8fffe");
  const original = globalThis.document;
  try {
    globalThis.document = {
      createElement: () => ({
        duration: Infinity,
        videoWidth: 0,
        videoHeight: 0,
        load() {},
        removeAttribute() {},
        set src(_url) {
          queueMicrotask(() => this.onloadedmetadata());
        },
        set currentTime(_t) {
          throw Error("no finite seek");
        },
      }),
    };
    assert.deepEqual(await measure(new Blob([bytes], { type: "audio/webm" })), { mediaType: "audio", seconds: 0.0135 });
  } finally {
    if (original) globalThis.document = original;
    else delete globalThis.document;
  }
});

test("only a recently received numeric winkTransfer: 1 announcement enables classic attachment packing", async () => {
  const store = memory();
  assert.equal(await capability(store), null);
  for (const [winkTransfer, age, expected] of [
    [1, 0, true],
    [undefined, 0, false],
    [true, 0, false],
    [2, 0, false],
    [1, 300000, true],
    [1, 86400001, null],
    [1, -10000, null],
  ]) {
    await store.put("inbox", { presenceHeard: Date.now() - age, presence: { handles: { winkTransfer } } });
    assert.equal(await capability(store), expected);
  }
  // Without a local arrival time, wait for the next signed presence.
  await store.put("inbox", { presenceAt: new Date().toISOString(), presence: { handles: { winkTransfer: 1 } } });
  assert.equal(await capability(store), null);
});

const signedHost = async () =>
  identity(
    unhex(host.mldsaSeed),
    await crypto.subtle.importKey("pkcs8", concat(unhex("302e020100300506032b657004220420"), unhex(host.ed25519Seed)), "Ed25519", false, [
      "sign",
    ]),
    unhex(host.signingPublicKey).slice(-32),
    unhex(host.xwingSeed),
  );

test("presence is recent by when it arrived, however far this clock is from the computer's", async t => {
  const { sealEnvelope } = await import("../sealed/envelope.mjs");
  const mac = await signedHost();
  const real = Date.parse("2026-12-16T10:15:00Z");
  let now = real;
  t.mock.method(Date, "now", () => now);
  for (const skew of [0, 90000, -90000, 600000, -600000]) {
    now = real + skew;
    let said;
    const store = memory(),
      input = inbox({
        device,
        pin,
        store,
        receive: x => {
          said = x;
          return true;
        },
      });
    const presence = (n, at) =>
      sealEnvelope({
        kind: "presence",
        channel: pin.channel,
        id: "20261216T101500Z-000" + n,
        sender: mac,
        recipients: [device],
        document: JSON.stringify({
          at: new Date(at).toISOString(),
          attended: true,
          handles: { captures: true, recordings: true, voice: true, winkTransfer: 1 },
        }),
      }).then(bytes => input.deliver(n, bytes));
    await presence(1, real);
    assert.equal(await capability(store), true, "just received, clock off by " + skew);
    assert.equal(said.host.attendance.heard, now, "the light goes by when it arrived");
    now += 59000;
    await input.restore();
    assert.equal(said.host.attendance.heard, now - 59000, "and a page opened again, by when it had arrived");
    assert.equal(await capability(store), true);
    now += 2000;
    assert.equal(await capability(store), true, "heard 61 seconds ago, clock off by " + skew);
    now += 86400000;
    assert.equal(await capability(store), null, "older than a day, clock off by " + skew);
    now -= 86400000;
    await store.put("inbox", { ...(await store.get("inbox")), presenceHeard: now - 86400001 });
    await presence(2, real - 5000);
    assert.equal(await capability(store), null, "one signed before the last says nothing new");
    await presence(3, real + 61000);
    assert.equal(await capability(store), true);
  }
});

test("packed M4A survives a lost reservation, a stale presence and an ambiguous POST", async t => {
  const store = memory(),
    grants = [],
    wires = [],
    chunks = [];
  const announce = age => store.put("inbox", { presenceHeard: Date.now() - age, presence: { handles: { winkTransfer: 1 } } });
  announce(300000);
  const old = globalThis.Worker;
  t.after(() => {
    if (old) globalThis.Worker = old;
    else delete globalThis.Worker;
  });
  let calls = 0;
  globalThis.Worker = class {
    async postMessage({ kind, blob }) {
      calls++;
      assert.equal(kind, "audio");
      assert.equal(blob.size, 100000);
      // This test covers retries. The dev-server test exercises the real worker.
      this.onmessage({ data: new Uint8Array(100) });
    }
    terminate() {}
  };
  const files = [["voice.m4a", new Blob([new Uint8Array(100000)], { type: "audio/mp4" })]];
  const manifest = mediaDoc(files, { createdAt: "2026-12-16T10:15:00Z" });
  const ctx = {
    store,
    pin,
    device,
    winkTransfer: true,
    maxFileBytes: 40000000,
    measureMedia: measureAs("audio", 2),
    request: async (path, _method, body) => {
      if (path === "/files") {
        grants.push(body.size);
        if (grants.length === 1) throw { status: 503 };
        return { id: "a".repeat(32), partSize: 5242880, parts: ["https://storage.example/part"] };
      }
      if (path.endsWith("/complete")) return {};
      wires.push(body);
      if (wires.length === 1) throw Error("lost");
      return {};
    },
  };
  t.mock.method(globalThis, "fetch", async (_, opts) => {
    chunks.push(opts.body.slice());
    await announce(300000); // A slow upload no longer needs a periodic presence.
    return new Response(null, { headers: { ETag: "fixture" } });
  });
  assert.equal(await outbox(ctx).send(manifest, files), "unreachable");
  announce(86400001);
  assert.equal(await outbox(ctx).send(manifest, files), "unreachable");
  assert.equal(grants.length, 1);
  announce(0);
  assert.equal(await outbox(ctx).send(manifest, files), "unreachable");
  announce(86400001);
  const { accepted } = await outbox(ctx).send(manifest, files);
  assert.equal(accepted.attachments[0].file.transfer, "wnkt1");
  assert.equal(accepted.attachments[0].size, 100000);
  assert.equal(calls, 1);
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].length < 100000);
  assert.deepEqual(grants, [chunks[0].length, chunks[0].length]);
  assert.equal(wires.length, 2);
  assert.deepEqual(wires[0], wires[1]);
});

const link3 = JSON.parse(await readFile(new URL("../../../../docs/vectors/link-3.json", import.meta.url)));
const raw64 = text => new Uint8Array(Buffer.from(text, "base64"));
const link3Values = v => ({
  origin: v.origin,
  code: v.code,
  name: v.name,
  hostKey: raw64(v.host.publicKey),
  hostNonce: raw64(v.host.nonce),
  deviceKey: raw64(v.device.publicKey),
  deviceNonce: raw64(v.device.nonce),
});

test("the shared examples of a link: commitment, number and box", async () => {
  const link = await import("../transport/link-agreement.mjs");
  const p384 = { name: "ECDH", namedCurve: "P-384" };
  for (const v of link3.links) {
    const values = link3Values(v),
      agreed = await link.transcript(values);
    assert.equal(Buffer.from(await link.commitment(values.hostKey, values.hostNonce)).toString("base64"), v.commitment, v.id);
    assert.equal(Buffer.from(agreed).toString("base64"), v.transcript, v.id);
    assert.equal(await link.number(agreed), v.shown, v.id);
    const point = Buffer.from(v.device.publicKey, "base64"),
      url = part => part.toString("base64url");
    const own = await crypto.subtle.importKey(
      "jwk",
      {
        kty: "EC",
        crv: "P-384",
        x: url(point.subarray(1, 49)),
        y: url(point.subarray(49)),
        d: url(Buffer.from(v.device.privateKey, "base64")),
      },
      p384,
      false,
      ["deriveBits"],
    );
    const host = await crypto.subtle.importKey("raw", values.hostKey, p384, false, []);
    assert.equal(await link.open(v.box, own, host, agreed), v.reference, v.id);
    const box = Buffer.from(v.box, "base64");
    box[110] ^= 1;
    await assert.rejects(link.open(box.toString("base64"), own, host, agreed));
    await assert.rejects(link.open(v.box, own, host, raw64(v.commitment)));
  }
  for (const change of link3.changes) {
    const shown = await link.number(await link.transcript(link3Values({ ...link3.links[0], ...change })));
    assert.equal(shown.replaceAll(" ", ""), change.number, change.what);
    assert.notEqual(shown, link3.links[0].shown);
  }
});

// The relay and the computer, as they are; `t` changes what one of them does.
async function linkBench(t, tricks = {}) {
  const link = await import("../transport/link-agreement.mjs");
  const { exchange } = await import("../transport/link.mjs");
  const { createECDH, createCipheriv, hkdfSync, randomBytes } = await import("node:crypto");
  const later = setTimeout,
    asked = [],
    bodies = {};
  t.mock.method(globalThis, "setTimeout", fn => later(fn, 0));
  const mac = createECDH("secp384r1");
  mac.generateKeys();
  const nonce = randomBytes(32),
    promised = Buffer.from(await link.commitment(mac.getPublicKey(), nonce)).toString("base64");
  const bench = { asked, bodies, promised, reference: "WINK1-" + "A".repeat(77) };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = url.pathname.replace("/v2/link/", ""),
      body = JSON.parse(options.body);
    asked.push(path);
    bodies[path] = body;
    const trick = await tricks[path]?.(bench, body);
    if (trick) return trick;
    if (path === "claim") return Response.json({ ticket: "test", commitment: promised });
    assert.equal(body.ticket, "test");
    if (path === "peer") return Response.json({ publicKey: mac.getPublicKey("base64"), nonce: nonce.toString("base64") });
    if (path === "result") {
      const key = Buffer.from(bodies.claim.publicKey, "base64"),
        iv = randomBytes(12);
      const maker = tricks.stranger ?? mac; // who makes the box, and sends its key with it
      // For the number that was seen, or for the one that the maker's own key would have given.
      bench.agreed = await link.transcript({
        origin: url.origin,
        code: bodies.claim.code,
        name: bodies.claim.name,
        hostKey: (tricks.renumbered ? maker : mac).getPublicKey(),
        hostNonce: nonce,
        deviceKey: key,
        deviceNonce: Buffer.from(bodies.nonce.nonce, "base64"),
      });
      const cipher = createCipheriv(
        "aes-256-gcm",
        Buffer.from(hkdfSync("sha256", maker.computeSecret(key), bench.agreed, "Wink Link v3 box", 32)),
        iv,
      );
      return Response.json({
        publicKey: maker.getPublicKey("base64"),
        box: Buffer.concat([iv, cipher.update(bench.reference), cipher.final(), cipher.getAuthTag()]).toString("base64"),
      });
    }
    return Response.json({});
  });
  bench.run = (
    confirm = async shown => {
      bench.shown = shown;
    },
    signal = new AbortController().signal,
    name = "Web",
  ) => exchange("https://relay.example", "012345", name, confirm, signal);
  bench.number = link.number;
  return bench;
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test("a link asks for the invitation only once the person says that the numbers match", async t => {
  const bench = await linkBench(t);
  let agree;
  const run = bench.run(shown => {
    bench.shown = shown;
    return new Promise(resolve => {
      agree = resolve;
    });
  });
  while (!agree) await settle();
  for (let i = 0; i < 20; i++) await settle();
  assert.deepEqual(bench.asked, ["claim", "nonce", "peer"]);
  assert.equal(bench.bodies.claim.version, 3);
  agree();
  assert.equal(await run, bench.reference);
  assert.match(bench.shown, /^\d\d \d\d \d\d \d\d$/);
  assert.equal(bench.shown, await bench.number(bench.agreed));
  assert.deepEqual(bench.asked, ["claim", "nonce", "peer", "result"]);
});

test("a relay that breaks its word gets no number shown and nothing more", async t => {
  const other = Buffer.alloc(32, 7).toString("base64");
  const { createECDH } = await import("node:crypto");
  const stranger = createECDH("secp384r1");
  stranger.generateKeys();
  const peer = change => async () => {
    const own = createECDH("secp384r1");
    own.generateKeys();
    return Response.json({ publicKey: own.getPublicKey("base64"), nonce: other, ...change });
  };
  for (const [what, tricks, asked] of [
    ["no commitment", { claim: () => Response.json({ ticket: "test" }) }, ["claim"]],
    ["a short commitment", { claim: () => Response.json({ ticket: "test", commitment: other.slice(0, 40) }) }, ["claim"]],
    ["another key and nonce", { peer: peer({}) }, ["claim", "nonce", "peer"]],
    ["a short nonce", { peer: peer({ nonce: "AAAA" }) }, ["claim", "nonce", "peer"]],
    ...link3.refused.publicKeys.map(publicKey => ["a bad key", { peer: peer({ publicKey }) }, ["claim", "nonce", "peer"]]),
  ]) {
    const bench = await linkBench(t, tricks);
    await assert.rejects(bench.run(), { code: what === "another key and nonce" ? "bad_commitment" : "malformed" }, what);
    await settle();
    assert.equal(bench.shown, undefined, what);
    assert.deepEqual(bench.asked, [...asked, "cancel"], what);
    t.mock.restoreAll();
  }
  // Bytes that come out the same when they are cut elsewhere: the lengths refuse them.
  for (const { commitment, publicKey, nonce } of link3.refused.openings) {
    const bench = await linkBench(t, {
      claim: () => Response.json({ ticket: "test", commitment }),
      peer: () => Response.json({ publicKey, nonce }),
    });
    await assert.rejects(bench.run());
    assert.equal(bench.shown, undefined);
    t.mock.restoreAll();
  }
  // A key given with the box is not looked at: the box has to be for the number that was seen.
  for (const renumbered of [false, true]) {
    const bench = await linkBench(t, { stranger, renumbered });
    await assert.rejects(bench.run(), { code: "malformed" });
    await settle();
    assert.equal(bench.asked.at(-1), "cancel");
    t.mock.restoreAll();
  }
});

test("a code is spent once, and what the relay says reaches the sheet", async t => {
  for (const [status, code] of [
    [400, "outdated"],
    [403, "denied"],
    [404, "unknown"],
    [409, "claimed"],
    [409, "other_address"],
    [410, "expired"],
    [503, "unavailable"],
  ]) {
    const bench = await linkBench(t, { claim: () => Response.json({ error: code }, { status }) });
    await assert.rejects(bench.run(), { linkStatus: status, code });
    assert.deepEqual(bench.asked, ["claim"]);
    t.mock.restoreAll();
  }
  const bench = await linkBench(t, { result: () => Response.json({ error: "cancelled" }, { status: 410 }) });
  await assert.rejects(bench.run(), { linkStatus: 410, code: "cancelled" });
  assert.equal(bench.asked.at(-1), "result", "who ended it is not told");
});

test("cancelling tells the relay, with the number in sight or after confirming", async t => {
  for (const when of ["before", "after"]) {
    const closed = new AbortController();
    const bench = await linkBench(t, {
      result: () => {
        closed.abort("cancelled");
        return new Response(null, { status: 202 });
      },
    });
    const run = bench.run(async () => {
      if (when === "before") {
        closed.abort("cancelled");
        await new Promise(() => {});
      }
    }, closed.signal);
    await assert.rejects(run, reason => reason === "cancelled");
    await settle();
    assert.equal(bench.asked.at(-1), "cancel");
    assert.equal(bench.asked.includes("result"), when === "after");
    t.mock.restoreAll();
  }
});

test("cancelling does not wait for the next question to the relay", async t => {
  const closed = new AbortController();
  const bench = await linkBench(t, {
    result: () => {
      setImmediate(() => closed.abort("cancelled"));
      return new Response(null, { status: 202 });
    },
  });
  setTimeout.mock.mockImplementation(() => 0); // the pause never ends by itself
  await assert.rejects(bench.run(undefined, closed.signal), reason => reason === "cancelled");
  await settle();
  assert.equal(bench.asked.at(-1), "cancel");
});

test("a name the computer would refuse is cleaned before it is sent", async t => {
  for (const name of link3.refused.names) {
    const bench = await linkBench(t);
    await bench.run(undefined, undefined, name);
    const sent = bench.bodies.claim.name;
    assert.ok(
      sent.trim() && sent.length <= 64 && sent.isWellFormed() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(sent),
      JSON.stringify(sent),
    );
    t.mock.restoreAll();
  }
});

test("a brief outage at any step does not end the link", async t => {
  const failures = { nonce: ["offline", 503], peer: [202, "offline", 429, 202], result: [202, "offline", "offline", 429, 503, 202] };
  const step = path => () => {
    const answer = failures[path].shift();
    if (answer === "offline") throw new TypeError("Failed to fetch");
    return answer && new Response(null, { status: answer });
  };
  const bench = await linkBench(t, { nonce: step("nonce"), peer: step("peer"), result: step("result") });
  const waits = [],
    later = setImmediate;
  setTimeout.mock.mockImplementation((fn, ms) => {
    waits.push(ms);
    return later(fn);
  });
  assert.equal(await bench.run(), bench.reference);
  assert.ok(Object.values(failures).every(left => !left.length));
  assert.ok(waits.every(ms => ms >= 2000 && ms <= 15000) && Math.max(...waits) > 2000, "and slower while it fails");
  t.mock.restoreAll();
  const closed = new AbortController();
  const lost = await linkBench(t, {
    peer: () => {
      if (lost.asked.length === 6) closed.abort("closed");
      throw new TypeError("Failed to fetch");
    },
  });
  await assert.rejects(lost.run(undefined, closed.signal), reason => reason === "closed" || reason instanceof TypeError);
  assert.equal(lost.asked.filter(path => path === "peer").length, 4, "closing the sheet ends it");
});

test("page capture packing requires a computer that says it unpacks it, including after an upload retry", async t => {
  const store = memory(),
    grants = [],
    kinds = [];
  const announce = winkTransferRaw =>
    store.put("inbox", { presenceHeard: Date.now(), presence: { handles: { winkTransfer: 1, winkTransferRaw } } });
  const old = globalThis.Worker;
  t.after(() => {
    if (old) globalThis.Worker = old;
    else delete globalThis.Worker;
  });
  globalThis.Worker = class {
    postMessage({ kind }) {
      kinds.push(kind);
      this.onmessage({ data: new Uint8Array(100) });
    }
    terminate() {}
  };
  const files = [
    ["page.html", new Blob(["a".repeat(100000)], { type: "text/html" })],
    ["strokes.svg", new Blob(["<svg/>"], { type: "image/svg+xml" })],
  ];
  const manifest = mediaDoc(files, { view: { width: 320, height: 480 }, createdAt: "2026-12-16T10:15:00Z" });
  const ctx = {
    store,
    pin,
    device,
    winkTransfer: true,
    maxFileBytes: 4000000,
    request: async (path, _method, body) => {
      if (path === "/files") {
        grants.push(body.size);
        if (grants.length === 1) throw { status: 503 };
        return { id: String(grants.length).repeat(32), partSize: 5242880, parts: ["https://storage.example/part"] };
      }
      return {};
    },
  };
  t.mock.method(globalThis, "fetch", async () => new Response("", { headers: { etag: "part" } }));
  await announce(true);
  assert.equal(await capability(store, true), false);
  await announce(1);
  assert.equal(await outbox(ctx).send(manifest, files), "unreachable");
  await announce(undefined);
  const { accepted } = await outbox(ctx).send(manifest, files);
  assert.equal(accepted.attachments[0].file.transfer, undefined);
  assert.deepEqual(kinds, ["raw"]);
  assert.ok(grants[0] < 1000 && grants[1] > 100000);
});

test("raw transfer is limited to the files that make up a page capture or recording", async () => {
  const { packetKind } = await import("../transport/packing.mjs");
  const page = { recording: { kind: "page" } };
  assert.equal(packetKind({ name: "frame-0001.html", contentType: "text/html" }, page), "raw");
  assert.equal(packetKind({ name: "timeline.json", contentType: "application/json" }, page), "raw");
  assert.equal(packetKind({ name: "frame-0001.html", contentType: "text/html" }, {}), null);
  assert.equal(packetKind({ name: "timeline.json", contentType: "text/html" }, page), null);
});

test("fifteen projects on five devices restore without any relay request or socket", async t => {
  const page = await linkedPage(t);
  await page.store.put("lastLinkedDevice", hex(device.kid));
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    throw new Error("idle client opened the network");
  });
  const events = [];
  for (let i = 0; i < 75; i++) {
    const transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
    await transport.connect(event => events.push(event), { local: true });
    transport.wake();
    transport.idle?.();
    transport.stop();
  }
  assert.equal(requests, 0);
  assert.equal(page.socket, undefined);
  assert.equal(events.filter(event => event.pairing === "paired").length, 75);
});

test("one explicit check serves both panels and a suspension prevents a second request", async t => {
  const page = await linkedPage(t);
  page.store.put("lastLinkedDevice", hex(device.kid));
  const requests = [];
  const events = [];
  const transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  await transport.connect(event => events.push(event), { local: true });
  const until = Date.now() + 30000;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const { pathname, search } = new URL(url);
    const path = pathname.split("/").at(-1);
    requests.push(path + search);
    if (path === "session")
      return Response.json(
        opts.method === "GET"
          ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
          : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 3600000 },
      );
    return Response.json({ error: "suspended", retryAt: Date.now() + 1000 }, { status: 429, headers: { "Retry-After": "30" } });
  });
  const check = transport.snapshot();
  assert.equal(transport.snapshot(), check);
  await assert.rejects(check, e => e.code === "suspended" && e.data.retryAt >= until);
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1), "usage?include=state");
  assert.ok(events.some(e => e.blockedUntil >= until));
  transport.wake();
  await transport.refresh();
  await assert.rejects(transport.snapshot());
  assert.equal(requests.length, 3);
  assert.equal(page.socket, undefined);
  transport.stop();
});

test("a 1008 suspension alone stops retries until the deadline and then requires a new session", async t => {
  const page = await pageAtRest(t);
  const retryAt = Date.now() + 12 * 3600_000;
  const { transport } = page;
  const requests = globalThis.fetch.mock;
  const asked = requests.callCount();
  await page.socket.onclose({ code: 1008, reason: "suspended " + retryAt });
  await page.pass(5);
  transport.wake();
  assert.equal(await transport.refresh(), false);
  assert.equal(page.opened, 1);
  assert.equal(requests.callCount(), asked);
  assert.ok(page.events.some(event => event.blockedUntil === retryAt));
  assert.deepEqual(page.forgotten, []);
  await page.pass(12 * 3600 - 5);
  await transport.refresh();
  assert.equal(page.opened, 2);
  assert.equal(requests.callCount(), asked + 2);
  assert.equal(page.events.findLast(event => "blockedUntil" in event).blockedUntil, 0);
  assert.equal((await page.store.get("host")).device, hex(device.kid));
});

test("only a well-formed 1008 carries the account suspension", async t => {
  const page = await pageAtRest(t);
  const retryAt = Date.now() + 3600_000;
  for (const [code, reason] of [
    [1006, "suspended " + retryAt],
    [1008, "busy"],
    [1008, "too many messages"],
    [1008, "suspended"],
    [1008, "suspended 1e15"],
    [1008, "suspended 999999999999999999999"],
    [1008, "suspended " + retryAt + " more"],
  ]) {
    const { opened } = page;
    await page.socket.onclose({ code, reason });
    await page.pass(120);
    assert.equal(page.opened, opened + 1);
    await page.hello();
  }
  assert.equal(
    page.events.some(event => event.blockedUntil),
    false,
  );
});

test("only an explicit refresh can confirm manual readmission, even before a timed block expires", async t => {
  const page = await linkedPage(t);
  page.store.put("lastLinkedDevice", hex(device.kid));
  const transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => transport.stop());
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const events = [];
  await transport.connect(event => events.push(event), { local: true });
  let refused = "inactive";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const path = new URL(url).pathname.split("/").at(-1);
    requests.push(path);
    if (refused === "inactive") return Response.json({ error: "inactive" }, { status: 403 });
    if (refused === "offline") throw new TypeError("no response");
    if (refused === "suspended") return Response.json({ error: "suspended", retryAt: Date.now() + 3600_000 }, { status: 429 });
    if (path === "session")
      return Response.json(
        opts.method === "GET"
          ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
          : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 3600000 },
      );
    if (path === "usage") return Response.json({ aliases: {} });
    return Response.json({ envelopes: [], more: false });
  });
  const blocked = () => events.findLast(event => "blockedUntil" in event)?.blockedUntil;
  await assert.rejects(transport.snapshot(), { code: "inactive" });
  assert.equal(blocked(), Infinity);
  refused = "offline";
  await assert.rejects(transport.snapshot(), TypeError);
  assert.equal(blocked(), Infinity);
  t.mock.timers.tick(5000);
  transport.wake();
  assert.equal(await transport.refresh(), false);
  assert.deepEqual(requests, ["session", "session"]);
  refused = "suspended";
  await assert.rejects(transport.snapshot(), { code: "suspended" });
  assert.equal(blocked(), Date.now() + 3600_000);
  t.mock.timers.tick(5000);
  transport.wake();
  assert.equal(await transport.refresh(), false);
  assert.equal(requests.length, 3);
  refused = null;
  const check = transport.snapshot();
  assert.equal(transport.snapshot(), check);
  assert.equal((await check).reachable, true);
  assert.deepEqual(requests.slice(3), ["session", "session", "usage", "envelopes"]);
  assert.equal(blocked(), 0);
  assert.equal(page.socket, undefined);
  assert.deepEqual(page.forgotten, []);
});

test("1008 no access stops automatic reconnects and ordinary requests", async t => {
  const page = await pageAtRest(t);
  const { transport } = page;
  await page.socket.onclose({ code: 1008, reason: "no access" });
  await page.pass(24 * 3600);
  transport.wake();
  assert.equal(await transport.refresh(), false);
  assert.equal(page.opened, 1);
  assert.equal(globalThis.fetch.mock.callCount(), 2);
  assert.ok(page.events.some(event => event.blockedUntil === Infinity));
  await assert.rejects(transport.usage(), { code: "suspended" });
  assert.equal(globalThis.fetch.mock.callCount(), 2);
});

test("manual and timed suspensions survive reload, and only the timed one expires", async t => {
  const page = await pageAtRest(t);
  const reload = async () => {
    const transport = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
    t.after(() => transport.stop());
    const events = [];
    await transport.connect(event => events.push(event), { local: true });
    return { transport, blocked: () => events.findLast(event => "blockedUntil" in event)?.blockedUntil };
  };
  const until = Date.now() + 12 * 3600_000;
  await page.socket.onclose({ code: 1008, reason: "suspended " + until });
  page.transport.stop();
  const timed = await reload();
  assert.equal(timed.blocked(), until);
  await page.pass(12 * 3600 - 1);
  assert.equal(await timed.transport.refresh(), false);
  assert.equal(globalThis.fetch.mock.callCount(), 2);
  await page.pass(1);
  await timed.transport.refresh();
  assert.equal(globalThis.fetch.mock.callCount(), 4);
  assert.equal(timed.blocked(), 0);
  await page.socket.onclose({ code: 1008, reason: "no access" });
  timed.transport.stop();
  const manual = await reload();
  assert.equal(manual.blocked(), Infinity);
  await page.pass(24 * 3600);
  manual.transport.wake();
  assert.equal(await manual.transport.refresh(), false);
  assert.equal(globalThis.fetch.mock.callCount(), 4);
  const requests = [];
  globalThis.fetch.mock.mockImplementation(async (url, opts) => {
    const path = new URL(url).pathname.split("/").at(-1);
    requests.push(path);
    if (path === "session")
      return Response.json(
        opts.method === "GET"
          ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
          : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 3600000 },
      );
    if (path === "usage") return Response.json({ aliases: {} });
    return Response.json({ envelopes: [], more: false });
  });
  assert.equal((await manual.transport.snapshot()).reachable, true);
  assert.equal(manual.blocked(), 0);
  manual.transport.stop();
  const resumed = await reload();
  assert.equal(resumed.blocked(), undefined);
  assert.deepEqual(requests, ["session", "session", "usage", "envelopes"]);
});

test("another tab's newer block survives an earlier sign-in response", async t => {
  const page = await pageAtRest(t);
  const firstSocket = page.socket;
  const another = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => another.stop());
  await another.connect(() => true);
  await page.hello();
  await firstSocket.onclose({ code: 1008, reason: "suspended " + (Date.now() + 3600_000) });
  await page.pass(5);
  globalThis.fetch.mock.mockImplementation(async (_url, opts) => {
    if (opts.method === "GET") return Response.json({ challenge: "AAAAAAAAAAAAAAAAAAAAAA" });
    await page.socket.onclose({ code: 1008, reason: "no access" });
    return Response.json({ role: "device", state: "enrolled", token: "older", expires: Date.now() + 3600_000 });
  });
  await assert.rejects(page.transport.snapshot(), /session cancelled/);
  assert.equal(page.events.findLast(event => "blockedUntil" in event).blockedUntil, Infinity);
  const reloaded = page.sealedTransport({ relay: "https://relay.example", channel: keys.channel });
  t.after(() => reloaded.stop());
  const events = [];
  await reloaded.connect(event => events.push(event), { local: true });
  assert.ok(events.some(event => event.blockedUntil === Infinity));
  assert.equal(await reloaded.refresh(), false);
  assert.equal(globalThis.fetch.mock.callCount(), 6);
});

test("an account block during a send preserves the exact pending envelope for readmission", async () => {
  for (const [status, code] of [
    [403, "inactive"],
    [429, "suspended"],
  ]) {
    const sent = [];
    const store = memory();
    const doc = { id: "20261216T101500Z-1234", text: "once" };
    const ctx = {
      store,
      pin,
      device,
      request: async (_path, _method, bytes) => {
        sent.push(hex(bytes));
        if (sent.length === 1) throw { status, code, data: { error: code, retryAt: Date.now() + 3600_000 } };
        return { id: doc.id, expires: Date.now() + 3600_000 };
      },
    };
    assert.equal(await outbox(ctx).send(doc, []), "unreachable");
    assert.equal((await outbox(ctx).send(doc, [])).accepted.id, doc.id);
    assert.equal(sent.length, 2);
    assert.equal(sent[1], sent[0]);
  }
});

const capture = (last = 10) => new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, last)], { type: "image/png" });
const captureFiles = () => [["capture.png", capture()]];

async function signedPresence() {
  const { sealEnvelope } = await import("../sealed/envelope.mjs");
  const at = new Date(Date.now()).toISOString().replace(/\.\d+Z$/, "Z");
  const envelope = await sealEnvelope({
    kind: "presence",
    channel: pin.channel,
    id: at.replace(/[-:]/g, "") + "-abba",
    sender: await signedHost(),
    recipients: [device],
    document: JSON.stringify({ at, attended: true, handles: { captures: true, recordings: true, voice: true } }),
  });
  const frame = new Uint8Array(8 + envelope.length);
  new DataView(frame.buffer).setBigUint64(0, 1n);
  frame.set(envelope, 8);
  return frame.buffer;
}

for (const missing of [true, false]) {
  test("a real capture requests " + (missing ? "missing" : "expired") + " presence only after sync, and retries after a cut", async t => {
    const page = await pageAtRest(t);
    const files = [["capture.png", new Blob([capture(), new Uint8Array(1000)], { type: "image/png" })]];
    const post = id => page.transport.send(mediaDoc(files, { id }), files);
    const calls = [];
    globalThis.fetch.mock.mockImplementation(async (url, opts) => {
      const path = new URL(url).pathname.split("/").at(-1);
      calls.push(opts.method + " " + path);
      if (path === "files") return Response.json({ id: "a".repeat(32), partSize: 5242880, parts: ["https://relay.example/part"] });
      if (path === "part") return new Response(null, { headers: { ETag: path } });
      return Response.json({});
    });
    if (!missing) {
      await page.store.put("inbox", { after: 0, seen: [], future: [], presenceHeard: Date.now(), presence: { handles: {} } });
      await page.pass(300);
      assert.ok((await post("20261216T101500Z-f010")).accepted);
      const saved = await page.store.get("inbox");
      await page.store.put("inbox", { ...saved, presenceHeard: Date.now() - 86460000 });
      await page.pass(2);
    }
    assert.deepEqual(page.sent, ["hello"]);
    if (missing) {
      await page.cut();
      await page.pass(2);
      await page.socket.onopen();
    }
    const next = () => post("20261216T101500Z-f011");
    assert.equal(await next(), "unreachable");
    if (missing) {
      assert.deepEqual(page.sent, ["hello", "hello"], "the request waits for sync");
      page.socket.onmessage({ data: '{"t":"synced"}' });
      await page.pass(0);
    }
    assert.equal(page.sent.at(-1), "presence");
    assert.equal(await next(), "unreachable");
    assert.equal(page.sent.filter(x => x === "presence").length, 1, "deduplicated across delivery retries");
    await page.cut();
    await page.pass(4);
    const response = await signedPresence();
    const send = page.socket.send.bind(page.socket);
    page.socket.send = text => {
      send(text);
      if (text === '{"t":"presence"}') page.socket.onmessage({ data: response });
    };
    await page.hello();
    await page.transport.refresh();
    assert.deepEqual(page.sent.slice(-3), ["hello", "presence", "ack"]);
    assert.ok((await next()).accepted);
    assert.equal(calls.filter(call => call === "POST envelopes").length, missing ? 1 : 2);
    assert.equal(page.sent.includes("ping"), false);
  });
}

for (const [status, code] of [
  [403, "inactive"],
  [429, "suspended"],
  [429, "rate_limited"],
]) {
  for (const lost of [false, true])
    test("an expired capture after " + code + (lost ? " cannot replace a lost acceptance" : " can be uploaded again"), async t => {
      const files = captureFiles();
      const doc = mediaDoc(files);
      const posts = [];
      const grants = [];
      const parts = t.mock.method(globalThis, "fetch", async () => new Response(null, { headers: { ETag: "part" } }));
      const ctx = {
        store: memory(),
        pin,
        device,
        origin: "https://relay.example",
        maxFileBytes: 40000000,
        request: async (path, _method, bytes) => {
          if (path === "/files") {
            const id = (grants.length ? "b" : "a").repeat(32);
            grants.push(id);
            return { id, partSize: 5242880, parts: ["https://relay.example/part"] };
          }
          if (path.endsWith("/complete")) return {};
          assert.equal(path, "/envelopes");
          posts.push(hex(bytes));
          if (lost && posts.length === 1) throw Error("lost 201");
          if (posts.length === 1 + Number(lost)) throw { status, code, data: { error: code, retryAt: Date.now() + 3600_000 } };
          if (hex(parseEnvelope(bytes).files[0].id) === grants[0]) throw { status: 400, code: "bad_file", data: { error: "bad_file" } };
          return { expires: Date.now() + 86400000 };
        },
      };
      const send = () => outbox(ctx).send(doc, files);
      if (lost) assert.equal(await send(), "unreachable");
      const refused = await send();
      if (code === "rate_limited") assert.ok(refused.retryAt);
      else assert.equal(refused, "unreachable");
      const expired = await send();
      assert.equal(new Set(posts).size, 1, "same bytes until the upload expires");
      if (lost) {
        assert.deepEqual(expired, { refused: "uncertain", code: "bad_file" });
        assert.deepEqual(await send(), expired);
        assert.equal(grants.length, 1);
      } else {
        assert.equal(expired, "unreachable");
        const { accepted } = await send();
        assert.equal(accepted.id, doc.id);
        assert.equal(accepted.attachments[0].file.id, grants[1]);
        assert.equal(grants.length, 2);
      }
      assert.equal(posts.length, 3);
      assert.equal(parts.mock.callCount(), grants.length);
    });
}

test("a missing capture can be renewed once with the same original across restarts", async t => {
  const files = captureFiles();
  const doc = mediaDoc(files);
  const puts = t.mock.method(globalThis, "fetch", async () => new Response(null, { headers: { ETag: "part" } }));
  const ctx = {
    store: memory(),
    pin,
    device,
    request: async path => {
      if (path === "/files") return { id: "a".repeat(32), partSize: 5242880, parts: ["https://relay.example/part"] };
      if (path === "/envelopes") throw { status: 400, code: "bad_file", data: { error: "bad_file" } };
      return {};
    },
  };
  const send = () => outbox(ctx).send(doc, files);
  assert.equal(await send(), "unreachable");
  const other = [["capture.png", capture(0)]];
  assert.equal((await outbox(ctx).send(doc, other)).refused, "cannotSeal");
  assert.equal(puts.mock.callCount(), 1);
  for (let i = 0; i < 2; i++) assert.deepEqual(await send(), { refused: "badFile", code: "bad_file" });
  assert.equal(puts.mock.callCount(), 2);
});

for (const [status, code] of [
  [403, "inactive"],
  [429, "suspended"],
])
  test("a relay part refused as " + code + " waits for readmission and resumes the same upload", async t => {
    const page = await linkedPage(t);
    const files = captureFiles();
    const doc = mediaDoc(files);
    const origin = "https://relay.example";
    const grant = { id: "a".repeat(32), partSize: 5242880, parts: [origin + "/part"] };
    const calls = [];
    const parts = [];
    const events = [];
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    const until = now + 12 * 3600_000;
    t.mock.method(globalThis, "fetch", async (url, opts) => {
      const path = new URL(url).pathname.split("/").at(-1);
      calls.push(opts.method + " " + path);
      if (path === "session")
        return Response.json(
          opts.method === "GET"
            ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
            : { role: "device", state: "enrolled", token: "fixture", expires: Date.now() + 3600_000 },
        );
      if (path === "files" || path === "upload") return Response.json(grant);
      if (path === "part") {
        parts.push(hex(opts.body));
        if (parts.length === 1) return Response.json({ error: code, retryAt: now + 1000 }, { status, headers: { "Retry-After": "43200" } });
        return new Response(null, { headers: { ETag: "part" } });
      }
      if (path === "usage") return Response.json({ aliases: {} });
      if (path === "envelopes" && opts.method === "GET") return Response.json({ envelopes: [], more: false });
      return Response.json({});
    });
    const transport = page.sealedTransport({ relay: origin, channel: keys.channel });
    t.after(() => transport.stop());
    await transport.connect(event => events.push(event));
    const send = () => transport.send(doc, files);
    assert.equal(await send(), "unreachable");
    const blocked = () => events.findLast(event => "blockedUntil" in event)?.blockedUntil;
    assert.equal(blocked(), code === "inactive" ? Infinity : until);
    now += 5000;
    transport.wake();
    assert.equal(await transport.refresh(), false);
    assert.equal(await send(), "unreachable");
    assert.deepEqual(calls, ["GET session", "POST session", "POST files", "PUT part"]);
    assert.equal((await transport.snapshot()).reachable, true);
    assert.equal(blocked(), 0);
    assert.equal((await send()).accepted.id, doc.id);
    assert.deepEqual(calls.slice(4), [
      "GET session",
      "POST session",
      "GET usage",
      "GET envelopes",
      "GET upload",
      "PUT part",
      "POST complete",
      "POST envelopes",
    ]);
    assert.equal(parts[0], parts[1]);
  });

test("external storage cannot suspend the account", async t => {
  const grant = { id: "a".repeat(32), partSize: 5242880, parts: ["https://storage.example/part"] };
  const files = captureFiles();
  const calls = [];
  const ctx = {
    store: memory(),
    pin,
    device,
    origin: "https://relay.example",
    block: t.mock.fn(),
    request: async path => {
      calls.push(path);
      return path === "/files" || path.endsWith("/upload") ? grant : {};
    },
  };
  let puts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++puts === 1) return Response.json({ error: "suspended", retryAt: Date.now() + 3600_000 }, { status: 429 });
    return new Response(null, { headers: { ETag: "part" } });
  });
  assert.ok((await outbox(ctx).send(mediaDoc(files), files)).accepted);
  assert.equal(puts, 2);
  assert.equal(ctx.block.mock.callCount(), 0);
  assert.deepEqual(calls, ["/files", "/files/" + grant.id + "/upload", "/files/" + grant.id + "/complete", "/envelopes"]);
});

test("only 404 unknown means an absent quota", async t => {
  const page = await pageAtRest(t);
  page.transport.idle();
  const calls = [];
  let status = 404;
  let code = "unknown";
  globalThis.fetch.mock.mockImplementation(async url => {
    const path = new URL(url).pathname.split("/").at(-1);
    calls.push(path);
    if (path === "usage") return Response.json({ error: code }, { status });
    return Response.json(path === "aliases" ? { devices: [] } : { envelopes: [], more: false });
  });
  assert.deepEqual(await page.transport.usage(), {});
  await page.pass(2);
  assert.deepEqual(await page.transport.snapshot(), { reachable: true, usage: {}, aliases: { devices: [] } });
  assert.deepEqual(calls, ["usage", "usage", "aliases", "envelopes"]);
  calls.length = 0;
  for ([status, code] of [
    [404, "unknown_channel"],
    [503, "unknown"],
  ]) {
    await page.pass(2);
    await assert.rejects(page.transport.snapshot(), { status, code });
  }
  assert.deepEqual(calls, ["usage", "usage"]);
});

test("a resumed upload cannot mix the first reservation with a different second file", async t => {
  const files = [...captureFiles(), ["second.png", capture()]];
  const doc = mediaDoc(files);
  const grant = { id: "a".repeat(32), partSize: 5242880, parts: ["https://relay.example/part"] };
  const ctx = {
    store: memory(),
    pin,
    device,
    origin: "https://relay.example",
    request: async path => {
      if (path === "/files" || path.endsWith("/upload")) return grant;
      return {};
    },
  };
  const puts = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "inactive" }, { status: 403 }));
  assert.equal(await outbox(ctx).send(doc, files), "unreachable");
  const other = ["second.png", capture(0)];
  assert.equal((await outbox(ctx).send(doc, [files[0], other])).refused, "cannotSeal");
  assert.equal(puts.mock.callCount(), 1);
});

test("a change in packing support after a refusal can only rebuild the original file", async t => {
  const store = memory();
  const announce = winkTransfer => store.put("inbox", { presenceHeard: Date.now(), presence: { handles: { winkTransfer } } });
  const old = globalThis.Worker;
  t.after(() => {
    if (old) globalThis.Worker = old;
    else delete globalThis.Worker;
  });
  globalThis.Worker = class {
    postMessage() {
      this.onmessage({ data: new Uint8Array(100) });
    }
    terminate() {}
  };
  const voice = byte => [["voice.m4a", new Blob([new Uint8Array(100000).fill(byte)], { type: "audio/mp4" })]];
  const doc = mediaDoc(voice(1));
  const grants = [];
  const ctx = {
    store,
    pin,
    device,
    winkTransfer: true,
    maxFileBytes: 40000000,
    measureMedia: measureAs("audio", 2),
    request: async (path, _method, body) => {
      if (path === "/files") {
        grants.push(body.size);
        return { id: String(grants.length).padStart(32, "0"), partSize: 5242880, parts: ["https://storage.example/part"] };
      }
      if (path === "/envelopes" && grants.length === 1) throw { status: 403, code: "inactive", data: { error: "inactive" } };
      return {};
    },
  };
  t.mock.method(globalThis, "fetch", async () => new Response(null, { headers: { ETag: "part" } }));
  announce(1);
  assert.equal(await outbox(ctx).send(doc, voice(1)), "unreachable");
  announce(0);
  assert.equal((await outbox(ctx).send(doc, voice(2))).refused, "cannotSeal");
  assert.deepEqual(grants, [sealedSize(100)]);
  assert.equal((await outbox(ctx).send(doc, voice(1))).accepted.id, doc.id);
  assert.deepEqual(grants, [sealedSize(100), sealedSize(100000)]);
});

test("a socket block during an upload keeps the parts already sent and stops the next one", async t => {
  const page = await linkedPage(t);
  const files = [["capture.png", new Blob([capture(), new Uint8Array(10485760)], { type: "image/png" })]];
  const doc = mediaDoc(files);
  const origin = "https://relay.example";
  const policy = { ...bootstrap, screenshot: 16000000 };
  const grant = { id: "a".repeat(32), partSize: 5242880, parts: [1, 2, 3].map(n => origin + "/part" + n) };
  const parts = [];
  const completed = [];
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const path = new URL(url).pathname.split("/").at(-1);
    if (path === "session")
      return Response.json(
        opts.method === "GET"
          ? { challenge: "AAAAAAAAAAAAAAAAAAAAAA" }
          : { role: "device", state: "enrolled", token: "fixture", expires: now + 3600000, policy },
      );
    if (path === "files" || path === "upload") return Response.json(grant);
    if (path.startsWith("part")) {
      parts.push(path);
      if (path === "part2") await page.socket.connection.onclose({ code: 1008, reason: "suspended " + (now + 3600000) });
      return new Response(null, { headers: { ETag: path } });
    }
    if (path === "complete") completed.push(JSON.parse(opts.body).etags);
    if (path === "usage") return Response.json({ aliases: {} });
    if (path === "envelopes" && opts.method === "GET") return Response.json({ envelopes: [], more: false });
    return Response.json({});
  });
  const transport = page.sealedTransport({ relay: origin, channel: keys.channel });
  t.after(() => transport.stop());
  await transport.connect(() => true);
  await page.store.put("inbox", { presenceHeard: now, presence: { handles: {} } });
  assert.equal(await transport.send(doc, files), "unreachable");
  assert.deepEqual(parts, ["part1", "part2"]);
  assert.deepEqual(completed, []);
  now += 5000;
  assert.equal((await transport.snapshot()).reachable, true);
  assert.equal((await transport.send(doc, files)).accepted.id, doc.id);
  assert.deepEqual(parts, ["part1", "part2", "part3"]);
  assert.deepEqual(completed, [parts]);
});
