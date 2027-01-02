// The real overlay and the real sealed transport in Chrome, with their own IndexedDB and localStorage. Only Wink Cloud
// is a stand-in: it answers here, in memory, and keeps Wink Cloud's rule that a device key belongs to one channel.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createECDH, createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { winkDev } from "../dev-server.mjs";
import { identity } from "../sealed/suite.mjs";
import { concat, u8, u64, hex } from "../sealed/bytes.mjs";
import { sha256 } from "@noble/hashes/sha2.js";
import { commitment, transcript } from "../transport/link-agreement.mjs";
import { LABELS } from "../sealed/format.mjs";
import { invitationId, cloudTag, reference, parsePairing } from "../sealed/pairing.mjs";
import { parseEnvelope } from "../sealed/envelope.mjs";

const cloud = "https://cloud.example";
const random = n => new Uint8Array(randomBytes(n));
let browser, host;
before(async () => {
  browser = await chromium.launch({
    args: ["--host-resolver-rules=MAP app.test 127.0.0.1"],
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
  });
  const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  host = await identity(random(32), pair.privateKey, new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)), random(32));
});
after(() => browser?.close());

async function invite(channel) {
  const secret = random(16);
  const data = concat(
    u8(1),
    u8(1),
    u8(1),
    u8(1),
    channel,
    invitationId(secret),
    u64(Date.now() + 3600000),
    sha256(cloudTag(secret)),
    host.publicKey,
    host.receivingPublicKey,
  );
  return { ref: reference({ channel, hostKid: host.kid, secret }), bytes: concat(data, await host.sign(LABELS.invitation, data)) };
}

// In the page: its list alone, with no change of a row noted apart, and each row with what is given.
function leaveList(change) {
  localStorage.setItem(
    "wink-sent",
    JSON.stringify(JSON.parse(localStorage["wink-sent"]).map((x, i) => ({ ...x, ...(change[i] ?? change) }))),
  );
  for (const key of Object.keys(localStorage)) if (key.startsWith("wink-sent:")) localStorage.removeItem(key);
}

// One browser profile at one address. `project` says whose page the dev server there is serving.
async function profile(t, options) {
  const relay = {
    online: true,
    computer: true,
    slow: 0,
    tries: 0,
    claims: 0,
    target: null,
    owner: new Map(),
    revoked: new Set(),
    answered: new Map(),
    sent: [],
    sockets: new Set(),
  };
  const app = { project: "one", csp: null };
  const server = createServer((req, res) => {
    if (app.csp) res.setHeader("Content-Security-Policy", app.csp);
    winkDev({ cloud, project: app.project })(req, res, () => {
      res.setHeader("Content-Type", "text/html");
      res.end('<!doctype html><title>App</title><body><script src="/__wink/wink.js"></script>');
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const context = await browser.newContext(options);
  t.after(async () => {
    await context.close();
    server.close();
    server.closeAllConnections();
  });
  const invitations = new Map(),
    tickets = new Map(),
    tokens = new Map();
  await context.route(cloud + "/**", async route => {
    const request = route.request(),
      { pathname } = new URL(request.url()),
      method = request.method();
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    const json = (body, status = 200) => route.fulfill({ status, headers, json: body });
    relay.tries++;
    if (relay.slow) await new Promise(r => setTimeout(r, relay.slow));
    if (!relay.online) return route.abort("internetdisconnected");
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (relay.retryAt > Date.now()) return json({ error: "busy", retryAt: relay.retryAt }, 429);
    if (pathname === "/v2/link/claim") {
      relay.claims++;
      const body = request.postDataJSON(),
        ticket = hex(random(8));
      const { ref, bytes } = await invite(relay.target);
      invitations.set(hex(parsePairing("invitation", bytes).id), bytes);
      const mac = createECDH("secp384r1");
      mac.generateKeys();
      const nonce = randomBytes(32);
      tickets.set(ticket, { ref, mac, nonce, body });
      return json({ ticket, commitment: Buffer.from(await commitment(mac.getPublicKey(), nonce)).toString("base64") });
    }
    if (pathname.startsWith("/v2/link/")) {
      const step = pathname.slice(9),
        given = request.postDataJSON(),
        link = tickets.get(given.ticket),
        { ref, mac, nonce, body } = link;
      if (step === "nonce") link.deviceNonce = Buffer.from(given.nonce, "base64");
      if (step === "peer") return json({ publicKey: mac.getPublicKey("base64"), nonce: nonce.toString("base64") });
      if (step !== "result") return json({});
      const deviceKey = Buffer.from(body.publicKey, "base64"),
        iv = randomBytes(12);
      const agreed = await transcript({
        origin: cloud,
        code: body.code,
        name: body.name,
        hostKey: mac.getPublicKey(),
        hostNonce: nonce,
        deviceKey,
        deviceNonce: link.deviceNonce,
      });
      const key = hkdfSync("sha256", mac.computeSecret(deviceKey), agreed, "Wink Link v3 box", 32);
      const cipher = createCipheriv("aes-256-gcm", Buffer.from(key), iv);
      return json({ box: Buffer.concat([iv, cipher.update(ref), cipher.final(), cipher.getAuthTag()]).toString("base64") });
    }
    const [, channel, path] = /^\/v2\/channels\/([0-9a-f]{32})(\/.*)$/.exec(pathname) ?? [];
    if (!channel) return json({ error: "unknown" }, 404);
    // Once: what is asked does not arrive, or its answer does not.
    const lost = relay.lost?.[0] === path && method === "POST" && relay.lost[1];
    if (lost) relay.lost = null;
    if (lost === "request") return route.abort("internetdisconnected");
    if (path.startsWith("/invitations/")) {
      const { fault } = relay;
      relay.fault = null; // once: the next one is answered
      if (fault === "cut") return route.abort("internetdisconnected");
      if (fault) return json({ error: "busy" }, fault);
      if (relay.answered.has(path.slice(13))) return json({ error: "used" }, 410);
      return route.fulfill({ headers, body: Buffer.from(invitations.get(path.slice(13))) });
    }
    if (path === "/devices") {
      const enrol = parsePairing("enrol", new Uint8Array(request.postDataBuffer()));
      const key = hex(sha256(enrol.signing).slice(0, 16)),
        invitation = hex(enrol.invitation);
      if (relay.conflict) relay.owner.set(key, "another");
      const known = relay.owner.has(key);
      if (relay.refusal) return json({ error: relay.refusal[1] }, relay.refusal[0]);
      if (relay.answered.has(invitation)) return json({ error: "used" }, 410);
      if (known && relay.owner.get(key) !== channel) return json({ error: "link_conflict" }, 409);
      relay.owner.set(key, channel);
      relay.answered.set(invitation, key); // its computer is told who
      if (lost) return route.abort("internetdisconnected");
      return known ? json({ error: "device_exists" }, 409) : route.fulfill({ status: 204, headers });
    }
    if (path === "/session" && method === "GET") return json({ challenge: Buffer.from(random(32)).toString("base64url") });
    if (path === "/session") {
      const key = hex(parsePairing("session", new Uint8Array(request.postDataBuffer())).key);
      if (relay.revoked.has(key)) return json({ error: "revoked" }, 403);
      const token = hex(random(8));
      tokens.set(token, key);
      return json({ role: "device", state: "enrolled", token, expires: Date.now() + 3600000 });
    }
    const key = tokens.get(request.headers().authorization?.slice(7));
    if (!key || relay.revoked.has(key)) return json({ error: "revoked" }, 403);
    if (path === "/envelopes" && method === "POST") {
      relay.sent.push({ channel, id: parseEnvelope(new Uint8Array(request.postDataBuffer())).id });
      return json({ expires: Date.now() + 86400000 }, 201);
    }
    if (path === "/usage" && relay.noQuota) return json({ error: "unknown" }, 404);
    if (path === "/usage") return json({ media: 37, mediaLimit: 135, messages: 12, limit: 200, resetAt: Date.now() + 86400000 });
    if (path === "/aliases" && relay.noQuota)
      return json({ channel, account: { alias: "Team", revision: 1 }, devices: [{ id: key, alias: "Browser", revision: 1 }] });
    if (path === "/envelopes") return json({ envelopes: [], more: false, host: { connected: relay.computer, since: 1 } });
    return json({ error: "unknown" }, 404);
  });
  await context.routeWebSocket(/cloud\.example/, ws => {
    relay.tries++;
    if (!relay.online) return ws.close();
    relay.sockets.add(ws);
    ws.onClose(() => relay.sockets.delete(ws));
    ws.onMessage(data => {
      const { t } = JSON.parse(data);
      if (t === "hello") {
        ws.send(JSON.stringify({ t: "host", connected: relay.computer, since: 1 }));
        ws.send('{"t":"synced"}');
      }
      if (t === "ping") ws.send('{"t":"pong"}');
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const inside = (fn, arg) => page.evaluate(`(${fn})(document.getElementById('wink-root').shadowRoot, ${JSON.stringify(arg)})`);
  const until = async (fn, what) => {
    for (let i = 0; i < 300; i++) {
      const value = await fn();
      if (value) return value;
      await new Promise(r => setTimeout(r, 50));
    }
    assert.fail("timeout: " + what);
  };
  const isLinked = () => inside($ => !$.querySelector("[data-option=mark]").getAttribute("aria-haspopup"));
  return {
    page,
    relay,
    app,
    errors,
    inside,
    until,
    isLinked,
    async open(project = app.project, host = "127.0.0.1") {
      app.project = project;
      await page.goto("http://" + host + ":" + server.address().port);
      await until(() => page.evaluate(() => !!document.getElementById("wink-root")), "overlay");
      await new Promise(resolve => setTimeout(resolve, 500)); // the saved link, if any, has signed in
    },
    // Resolves to what the sheet says when the code did not pair, or to null.
    async link(channel) {
      relay.target = channel;
      await inside($ => {
        if (!$.querySelector(".connections").open) $.querySelector("[data-option=mark]").click();
        if (!$.querySelector(".enrol").open) $.querySelector(".pairAction").click();
        const field = $.querySelector(".digits input");
        field.value = "012345";
        field.dispatchEvent(new Event("input"));
      });
      return until(
        () =>
          inside($ => {
            const title = $.querySelector("#pairTitle").textContent;
            if (title !== ($.querySelector(".match") ? "Check the number" : "Six-digit pairing code"))
              return { error: "the title says " + title };
            $.querySelector(".agree")?.click();
            return !$.querySelector(".enrol").open
              ? { error: null }
              : !$.querySelector(".digits").hidden && $.querySelector(".pairResult").textContent.trim()
                ? { error: $.querySelector(".pairResult").textContent }
                : null;
          }),
        "pairing",
      ).then(result => result.error);
    },
    async check() {
      await inside($ => {
        if ($.querySelector(".sheet").classList.contains("shown")) $.querySelector(".presence").click();
        else $.querySelector("[data-option=mark]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        if (!$.querySelector(".connections").open || $.querySelector(".probe").disabled) throw Error("check unavailable");
        $.querySelector(".probe").click();
      });
    },
    async send(text) {
      const count = relay.sent.length,
        id = await page.evaluate(words => Wink.task(words), text);
      assert.ok(id, "the task was taken: " + text);
      await until(() => relay.sent.length > count, "delivery of " + text);
      return relay.sent.at(-1).channel;
    },
  };
}

test("a pending task respects a suspension across reload until an explicit check confirms access", async t => {
  const p = await profile(t);
  await p.open();
  assert.equal(await p.link(random(16)), null);
  await p.send("Waiting for the computer");
  await p.until(() => p.relay.sockets.size > 0, "active connection");
  const until = Date.now() + 12 * 3600_000;
  for (const ws of [...p.relay.sockets]) await ws.close({ code: 1008, reason: "suspended " + until });
  await new Promise(resolve => setTimeout(resolve, 300));
  const before = p.relay.tries;
  await p.open();
  await p.page.evaluate(() => dispatchEvent(new Event("online")));
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(p.relay.tries, before, "no automatic authorization, send or socket while blocked");
  await p.inside($ =>
    $.querySelector("[data-option=mark]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
  );
  assert.match(await p.inside($ => $.querySelector(".connections .blocked").textContent), /Blocked until/);
  assert.doesNotMatch(await p.inside($ => $.querySelector(".connections time").textContent), /Blocked/);
  await p.check();
  await p.until(() => p.inside($ => !$.querySelector(".connections .usageBlock").hidden), "usage after readmission");
  assert.ok(p.relay.tries > before);
  assert.equal(p.relay.sent.length, 1);
  assert.deepEqual(p.errors, []);
});

test("a plan without a weekly quota clears the old balance and still checks aliases and the Inbox", async t => {
  const p = await profile(t);
  const channel = random(16);
  const panel = () => p.page.evaluate(id => JSON.parse(localStorage["wink-panel"] || "{}")[id], hex(channel));
  await p.open();
  assert.equal(await p.link(channel), null);
  await p.until(async () => (await panel())?.usage?.limit === 200, "the old balance");
  p.relay.noQuota = true;
  p.relay.computer = false;
  await p.open();
  await p.check();
  await p.until(() => p.inside($ => !$.querySelector(".probe").disabled), "the explicit check");
  assert.equal((await panel()).usage, null);
  assert.ok(await p.inside($ => $.querySelector(".usageBlock").hidden));
  assert.equal(await p.inside($ => $.querySelector(".deviceAlias bdi").textContent), "Browser");
  assert.equal(await p.page.evaluate(id => JSON.parse(localStorage["wink-light"])[id].light, hex(channel)), "disconnected");
  assert.equal(p.relay.sockets.size, 0);
  assert.deepEqual(p.errors, []);
});

test("two projects at one address keep their own channels, and an existing pairing stays", async t => {
  const a = random(16),
    b = random(16),
    p = await profile(t);
  await p.open("one");
  assert.equal(await p.link(a), null);
  assert.equal(await p.send("from one"), hex(a));
  await p.open("two");
  assert.equal(await p.isLinked(), false, "a project that never paired is not paired");
  assert.equal(await p.link(b), null, "the second project pairs with its own channel at the first attempt");
  assert.equal(await p.send("from two"), hex(b));
  for (const [project, channel] of [
    ["one", a],
    ["two", b],
    ["one", a],
  ]) {
    await p.open(project);
    assert.equal(await p.send("again from " + project), hex(channel));
  }
  assert.equal(p.relay.owner.size, 2, "each channel has its own device key");
  assert.deepEqual(p.errors, []);
});

// One operation on the files Wink keeps in this browser.
const kept = (p, fn, arg) =>
  p.page.evaluate(`new Promise(ok => {
  const r = indexedDB.open('wink');
  r.onsuccess = () => {
    const tx = r.result.transaction('files', 'readwrite'), s = tx.objectStore('files'), q = (${fn})(s, ${JSON.stringify(arg)});
    tx.oncomplete = () => { r.result.close(); ok(q.result); };
  };
})`);

// The link in localStorage alone, with no copy of it.
async function forgetCopies(p) {
  for (const key of await kept(p, s => s.getAllKeys()))
    if (String(key).startsWith("wink-cloud-channel:")) await kept(p, (s, k) => s.delete(k), key);
}

test("a refused key says why, and the next code does not repeat it", async t => {
  const a = random(16),
    b = random(16),
    p = await profile(t);
  await p.open("one");
  await p.link(a);
  p.relay.conflict = true;
  await p.open("two");
  assert.match(await p.link(b), /another project/);
  p.relay.conflict = false;
  assert.equal(await p.link(b), null);
  assert.equal(p.relay.owner.size, 3);
});

test("a refusal of Wink Cloud says its reason, and the next code pairs", async t => {
  const channel = random(16),
    p = await profile(t);
  await p.open();
  for (const [status, code, message] of [
    [429, "too_many_devices", /cannot take more devices/],
    [403, "revoked", /refused the pairing/],
    [400, "bad_enrolment", /refused the pairing/],
    [410, "expired", /expired/i],
  ]) {
    p.relay.refusal = [status, code];
    assert.match((await p.link(channel)) ?? "paired", message, code);
    assert.equal(await p.isLinked(), false, code);
  }
  p.relay.refusal = null;
  assert.equal(await p.link(channel), null);
  assert.equal(await p.send("after the refusals"), hex(channel));
  assert.deepEqual(p.errors, []);
});

test("a pairing that says it failed does not go through later on its own", async t => {
  const a = random(16),
    p = await profile(t);
  await p.open("one");
  for (const [fault, words] of [
    ["cut", /^Could not pair/],
    [503, /^Wink Cloud is not available/],
    [429, /^Wink Cloud is not available/],
  ]) {
    p.relay.fault = fault;
    assert.match(await p.link(a), words);
    // An attempt still waiting would go now.
    await p.page.evaluate(() => dispatchEvent(new Event("online")));
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(p.relay.owner.size, 0, "nothing was enrolled after " + fault);
    assert.equal(await p.isLinked(), false);
  }
  assert.equal(await p.link(a), null, "the next code pairs");
  assert.equal(await p.send("after three failures"), hex(a));
  assert.deepEqual(p.errors, []);
});

test("a page whose enrolment got no answer is linked by itself, with the same code", async t => {
  for (const [path, what] of [
    ["/devices", "request"],
    ["/devices", "answer"],
    ["/session", "request"],
  ]) {
    const a = random(16),
      p = await profile(t);
    await p.open();
    p.relay.lost = [path, what];
    assert.equal(await p.link(a), null, "nobody is told that it failed");
    assert.equal(p.relay.lost, null, "it was lost");
    await p.until(p.isLinked, "linked by itself: " + path + ", " + what);
    assert.equal(await p.send("after a cut"), hex(a));
    assert.deepEqual([p.relay.claims, p.relay.owner.size], [1, 1]);
    assert.deepEqual(p.errors, []);
  }
});

test("after unlinking, the same project pairs with another channel at the first attempt", async t => {
  const a = random(16),
    b = random(16),
    p = await profile(t);
  await p.open();
  assert.equal(await p.link(a), null);
  // Closing enrolment starts a snapshot. Revoke only after that request has finished:
  // otherwise the old page can already receive the refusal before we reload.
  await p.until(
    () => p.page.evaluate(id => JSON.parse(localStorage["wink-panel"] || "{}")[id]?.usage?.limit === 200, hex(a)),
    "the first channel's snapshot",
  );
  for (const key of p.relay.owner.keys()) p.relay.revoked.add(key);
  const tries = p.relay.tries;
  await p.open();
  await p.until(p.isLinked, "the saved link is restored locally");
  assert.equal(p.relay.tries, tries, "no contact before the explicit check");
  assert.ok(await p.isLinked(), "offline restore does not know the link was revoked");
  await p.check();
  await p.until(async () => !(await p.isLinked()), "revocation");
  assert.equal(await p.link(b), null);
  assert.equal(await p.send("to the new channel"), hex(b));
});

// Every light the Inbox shows from the first frame of the page, in order and with its words.
const watchLight = page =>
  page.addInitScript(() => {
    window.__lights = [];
    const look = () => {
      const $ = document.getElementById("wink-root")?.shadowRoot,
        sheet = $?.querySelector(".sheet");
      if (sheet && !sheet.classList.contains("shown")) $.querySelector("[data-option=queue]").click();
      if (sheet?.classList.contains("shown")) {
        const p = $.querySelector(".presence");
        const light = [...p.classList].find(k =>
          ["attended", "unattended", "echo", "waiting", "offline", "disconnected", "checking"].includes(k),
        );
        const seen =
          (p.classList.contains("needs-link") ? "needs-link" : light) +
          " " +
          p.querySelectorAll(".active").length +
          " " +
          $.querySelector(".why").textContent;
        if (window.__lights.at(-1) !== seen) window.__lights.push(seen);
      }
      requestAnimationFrame(look);
    };
    look();
  });

test("opening shows the last confirmed light until Wink Cloud answers or the attempt fails", async t => {
  const p = await profile(t, { locale: "en-US" }),
    { page, relay } = p;
  const lights = () => page.evaluate(() => window.__lights);
  const stored = () => page.evaluate(() => JSON.parse(localStorage["wink-light"] || "{}"));
  const channel = random(16);
  await p.open();
  await p.link(channel);
  const id = hex(channel);
  await p.until(async () => (await stored())[id], "the confirmed light");
  assert.deepEqual(Object.keys((await stored())[id]).sort(), ["deviceID", "light", "since"], "only the light is kept");
  const remember = change =>
    page.evaluate(
      ([id, change]) => {
        const all = JSON.parse(localStorage["wink-light"]);
        all[id] = { ...all[id], ...change };
        localStorage["wink-light"] = JSON.stringify(all);
      },
      [id, change],
    );
  await watchLight(page);
  relay.slow = 250;

  await remember({ light: "attended" });
  const tries = relay.tries;
  await p.open();
  await page.waitForTimeout(600);
  assert.equal(relay.tries, tries, "no socket at startup");
  const last = (await lights()).at(-1);
  assert.match(last, /^attended 7 Last connection · .+\d+:\d{2}/, "the remembered path includes its last check");
  const saved = await p.inside($ => {
    const path = $.querySelector(".presence");
    return {
      label: path.getAttribute("aria-label"),
      arrows: Array.from(path.querySelectorAll(".linkage"), link => [
        getComputedStyle(link, "::after").animationName,
        getComputedStyle(link.querySelector("svg")).visibility,
      ]),
    };
  });
  assert.deepEqual(saved.arrows, Array(3).fill(["none", "visible"]), "the remembered path has no live pulses");
  assert.equal(
    saved.label,
    last.slice("attended 7 ".length) + ". This device ↔ Wink Cloud, Online. Computer, Online. Agent, Ready. Weekly quota remaining: 85%",
    "the last check is announced before the remembered status",
  );

  relay.computer = false;
  await p.open();
  assert.equal(relay.tries, tries);
  assert.equal((await stored())[id].light, "attended");
  await p.check();
  await p.until(async () => (await stored())[id]?.light === "disconnected", "a check updates the last status");
  assert.equal(relay.sockets.size, 0, "a one-off check leaves no socket");

  await remember({ light: "attended" });
  relay.online = false;
  await p.open();
  await p.check();
  await page.waitForTimeout(600);
  assert.equal((await stored())[id].light, "attended", "a failed attempt is not a confirmed light");

  relay.online = relay.computer = true;
  await page.evaluate(() => localStorage.removeItem("wink-light"));
  await p.open();
  assert.equal((await stored())[id], undefined, "opening without a light never fetches it");
  await p.check();
  await p.until(async () => (await stored())[id]?.light === "waiting", "checking confirms the computer");
  for (const key of relay.owner.keys()) relay.revoked.add(key);
  await p.open();
  await p.check();
  await p.until(async () => !(await stored())[id], "the light is forgotten");
  await p.open();
  await p.until(async () => (await lights()).length > 0, "the first Inbox light after revocation");
  assert.ok((await lights()).at(-1).startsWith("needs-link"), JSON.stringify(await lights()));
  assert.deepEqual(p.errors, []);
});

test("a page that clears localStorage keeps its pairing", async t => {
  const a = random(16),
    p = await profile(t);
  await p.open();
  await p.link(a);
  await p.page.evaluate(() => localStorage.clear());
  await p.open();
  assert.equal(await p.isLinked(), true);
  assert.equal(await p.send("after the clear"), hex(a));
  assert.equal(p.relay.owner.size, 1);
});

test("a browser that already lost its link pairs with the same channel at the first code", async t => {
  const a = random(16),
    p = await profile(t);
  await p.open();
  await p.link(a);
  await p.page.evaluate(() => localStorage.clear());
  await forgetCopies(p);
  await p.open();
  assert.equal(await p.isLinked(), false);
  assert.equal(await p.link(a), null);
  assert.equal(await p.send("paired again"), hex(a));
  await p.open();
  assert.equal(await p.isLinked(), true);
});

test("a project whose browser is linked to that computer already uses the code, and is the same device", async t => {
  const a = random(16),
    p = await profile(t);
  await p.open("one");
  assert.equal(await p.link(a), null);
  // The answer goes at the first attempt, or does not arrive, or is not heard.
  for (const [project, lost] of [
    ["two", null],
    ["three", "request"],
    ["four", "answer"],
  ]) {
    await p.open(project);
    assert.equal(await p.isLinked(), false, project + " has never been linked");
    const before = p.relay.answered.size;
    if (lost) p.relay.lost = ["/devices", lost];
    assert.equal(await p.link(a), null, project);
    assert.equal(p.relay.lost ?? null, null, "it was lost");
    assert.equal(p.relay.answered.size, before + 1, "the computer hears that " + project + " has used its code");
    assert.equal(await p.send("from " + project), hex(a));
  }
  assert.equal(p.relay.owner.size, 1);
  assert.equal(new Set(p.relay.answered.values()).size, 1, "one device, not four");
  // A code that is no longer good leaves the page as its computer says: not linked. The others stay.
  await p.open("five");
  p.relay.refusal = [410, "expired"];
  assert.match((await p.link(a)) ?? "paired", /expired/i);
  assert.equal(await p.isLinked(), false);
  p.relay.refusal = null;
  await p.open("one");
  assert.equal(await p.send("from one, still"), hex(a));
  await p.open("five");
  assert.equal(await p.isLinked(), false);
  assert.equal(await p.link(a), null, "the next one is good");
  assert.deepEqual(p.errors, []);
});

test("what waits to go survives a cleared localStorage, and files nobody waits for are removed", async t => {
  const a = random(16),
    p = await profile(t);
  await p.open();
  await p.link(a);
  await p.send("delivered");
  p.relay.online = false;
  const waiting = await p.page.evaluate(() => Wink.task("written offline"));
  await p.page.evaluate(() => localStorage.clear());
  // The page goes on after the clear: what it writes next must not replace what waited.
  const second = await p.page.evaluate(() => Wink.task("written after the clear"));
  await p.page.evaluate(() => localStorage.clear());
  const orphan = "20260101T000000Z-abcd",
    recent = await p.page.evaluate(() => new Date().toISOString().replace(/[-:]|\.\d+/g, "") + "-ffff");
  for (const id of [orphan, recent]) await kept(p, (s, id) => s.put({ manifest: { id, text: "lost" }, files: [] }, id), id);
  p.relay.online = true;
  await p.open();
  await p.until(() => [waiting, second].every(id => p.relay.sent.some(x => x.id === id)), "both tasks delivered");
  assert.equal(p.relay.sent.filter(x => x.id === waiting).length, 1);
  assert.ok(await p.page.evaluate(id => JSON.parse(localStorage["wink-sent"]).some(x => x.id === id && !x.unsent), waiting));
  await p.until(async () => !(await kept(p, s => s.getAllKeys())).includes(orphan), "the orphan is gone");
  const keys = await kept(p, s => s.getAllKeys());
  assert.ok(keys.includes(recent), "one another tab may be staging stays");
  assert.ok(keys.includes(waiting));
});

test("the network coming back, or the page, does not wait out the delay between attempts", async t => {
  const a = random(16),
    p = await profile(t);
  await p.page.clock.install();
  await p.open();
  await p.link(a);
  await p.send("already in progress");
  const events = {
    online: () => window.dispatchEvent(new Event("online")),
    foreground: () => document.dispatchEvent(new Event("visibilitychange")),
  };
  // Away until the wait between attempts is of 45 seconds at least, up to 10 of them gone; the page's clock then goes
  // at its own pace.
  const away = async () => {
    for (const ws of [...p.relay.sockets]) {
      ws.close();
      p.relay.sockets.delete(ws);
    }
    for (let i = 0, from = p.relay.tries; p.relay.tries < from + 10; i++) {
      assert.ok(i < 200, "the attempts go on");
      await p.page.clock.runFor(10000);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  for (const [name, event] of Object.entries(events)) {
    p.relay.online = false;
    await away();
    const id = await p.page.evaluate(words => Wink.task(words), "written offline, " + name),
      before = p.relay.tries;
    await p.page.evaluate(event);
    await p.until(() => p.relay.tries > before, name + " tries at once");
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.ok(p.relay.tries <= before + 3, "and once, with Wink Cloud still away");
    p.relay.online = true;
    const start = await p.page.evaluate(() => Date.now());
    await p.page.evaluate(event);
    await p.until(() => p.relay.sent.some(x => x.id === id), name + " delivers");
    assert.ok((await p.page.evaluate(() => Date.now())) - start < 20000);
  }
  // A time Wink Cloud gave is kept.
  p.relay.retryAt = Date.now() + 3600000;
  await p.open();
  await new Promise(resolve => setTimeout(resolve, 500));
  const before = p.relay.tries;
  await p.page.evaluate(events.online);
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(p.relay.tries, before);
});

test("a browser that blocks storage shows Wink, and the sheet says why it cannot pair", async t => {
  const p = await profile(t);
  // As Chrome does when the site may keep no data.
  await p.page.addInitScript(() => {
    const denied = () => {
      throw new DOMException("Access is denied for this document.", "SecurityError");
    };
    Object.defineProperty(window, "localStorage", { get: denied });
    IDBFactory.prototype.open = denied;
  });
  await p.open();
  assert.match(await p.link(random(16)), /blocks the storage/);
  assert.equal(p.relay.claims, 0, "the code is not spent");
  assert.deepEqual(p.errors, []);
});

test("a page without HTTPS says so before it spends the code", async t => {
  const p = await profile(t);
  await p.open("one", "app.test");
  assert.equal(await p.page.evaluate(() => isSecureContext), false);
  assert.match(await p.link(random(16)), /HTTPS/);
  assert.equal(p.relay.claims, 0, "the code is not spent");
  assert.deepEqual(p.errors, []);
});

test("the styles use defined variables", async () => {
  const code = await readFile(new URL("../wink.js", import.meta.url), "utf8");
  const defined = new Set([...code.matchAll(/(--wk-[\w-]+)\s*:/g)].map(m => m[1]));
  assert.deepEqual(
    [...new Set([...code.matchAll(/var\((--wk-[\w-]+)/g)].map(m => m[1]))].filter(name => !defined.has(name)),
    [],
  );
});

test("the Inbox names its controls and shows the quota beside the connection, on a narrow phone too, and in a browser in Spanish", async t => {
  const p = await profile(t, { locale: "es-ES", viewport: { width: 393, height: 780 } }),
    { page } = p;
  await p.open();
  await p.link(random(16));
  await p.send("caducada");
  await page.evaluate(leaveList, { resend: "idTooOld", error: true, refusedAt: Date.now() });
  await p.open();
  await p.inside($ => {
    if ($.querySelector(".connections").open) $.querySelector(".connections").close();
  });
  await page.evaluate(() => document.fonts.ready);
  await p.inside($ => $.querySelector("[data-option=chat]").click());
  await page.getByRole("textbox", { name: "What should it do?" }).waitFor();
  await p.inside($ => {
    $.querySelector("[data-option=close-card]").click();
    $.querySelector("[data-option=queue]").click();
  });
  await page.getByRole("tab", { name: /^All/, selected: true }).waitFor();
  assert.equal(await page.getByRole("tab").count(), 3);
  await page.getByText("ID expired. Send again with a new ID.").waitFor();
  await page.getByRole("button", { name: /Weekly quota remaining: 85%$/ }).waitFor();
  assert.deepEqual(await p.inside($ => [...$.querySelectorAll(".menu button")].map(b => b.getAttribute("role"))), ["menuitem", "menuitem"]);
  assert.ok(await p.inside($ => $.querySelector("textarea.say").getAttribute("aria-label")));
  for (const colorScheme of ["light", "dark"])
    for (const width of [360, 375, 390, 393, 430, 1200]) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 780 });
      await page.waitForTimeout(250);
      const seen = await p.inside($ => {
        const box = el => {
          const { left, right, width } = el.getBoundingClientRect();
          return { left, right, width };
        };
        const title = $.querySelector(".sheet h2"),
          quota = $.querySelector(".queueQuota");
        const words = document.createRange();
        words.selectNodeContents(quota);
        return {
          title: box(title),
          quota: box(words),
          cloud: box($.querySelector(".cloud svg")),
          chip: box($.querySelector(".cloud")),
          chain: box($.querySelector(".presence")),
          close: box($.querySelector("[data-option=close-queue]")),
          cut: title.scrollWidth > title.clientWidth,
        };
      });
      const at = width + " " + colorScheme + " " + JSON.stringify(seen);
      assert.ok(seen.quota.width > 0 && !seen.cut, at);
      assert.ok(seen.title.right <= seen.chain.left && seen.chain.right <= seen.close.left, at);
      if (process.env.WINK_SHOTS && [360, 393].includes(width))
        await page.screenshot({ path: `${process.env.WINK_SHOTS}/${width}-${colorScheme}.png` });
      assert.ok(seen.quota.left >= seen.cloud.right + 2 && seen.quota.right <= seen.chip.right - 3, "beside the cloud, in its chip: " + at);
    }
  assert.deepEqual(p.errors, []);
});

test("a limit says when it opens in the time of this device", async t => {
  const year = new Date().getUTCFullYear() + 1,
    opens = Date.UTC(year, 0, 20, 6, 30);
  for (const [timezoneId, time, locale = "en-US"] of [
    ["America/New_York", "1:30 AM"],
    ["Asia/Kolkata", "12:00 PM"],
    ["Europe/Madrid", "7:30 AM"],
    ["Europe/Madrid", "07:30", "en-GB"],
  ]) {
    const p = await profile(t, { timezoneId, locale });
    await p.open();
    await p.link(random(16));
    await p.send("one");
    await p.send("two");
    await p.page.evaluate(leaveList, [
      { unsent: true, notBefore: opens, cap: "files" },
      { unsent: true, notBefore: opens, cap: "day" },
    ]);
    await p.open();
    if (!(await p.inside($ => $.querySelector(".connections").open)))
      await p.inside($ => {
        $.querySelector("[data-option=queue]").click();
        $.querySelector(".presence").click();
      });
    const resets = await p.until(
      () => p.inside($ => $.querySelector(".usage").textContent.match(/Resets [^·]*?\d+:\d\d(\s?[AP]M)?/)?.[0]),
      "the reset",
    );
    assert.equal(/[AP]M/.test(resets), locale === "en-US", resets);
    await p.inside($ => {
      if ($.querySelector(".connections").open) $.querySelector(".connections").close();
      if (!$.querySelector(".sheet.shown")) $.querySelector("[data-option=queue]").click();
    });
    const rows = await p.until(
      () =>
        p.inside($ => {
          const rows = [...$.querySelectorAll(".row")].map(x => x.innerText);
          return rows.length === 2 && rows;
        }),
      "the queue",
    );
    for (const limit of [/Daily file transfer limit/, /Daily send limit/]) {
      const row = rows.find(text => limit.test(text));
      assert.ok(row?.replace(/\s/g, " ").includes(`Jan 20, ${time}`), timezoneId + ": " + (row ?? rows.join()));
      assert.doesNotMatch(row, /CES?T/);
    }
    assert.deepEqual(p.errors, []);
  }
});

test("Dragging back to the start never becomes a full capture", async t => {
  const p = await profile(t, { locale: "en-US", viewport: { width: 1000, height: 700 } });
  await p.open();
  await p.link(random(16));
  await p.inside($ => {
    if ($.querySelector(".connections").open) $.querySelector(".connections").close();
    $.querySelector("[data-option=capture]").click();
  });
  const { page } = p;
  await page.evaluate(() => {
    window.hostReads = 0;
    const original = Document.prototype.importNode;
    Document.prototype.importNode = function (node, deep) {
      if (node === document.documentElement && deep) window.hostReads++;
      return original.call(this, node, deep);
    };
  });
  for (const button of ["right", "middle"]) {
    await page.mouse.click(110, 150, { button });
    assert.equal(await page.evaluate(() => window.hostReads), 0);
    assert.ok(await p.inside($ => !$.querySelector(".zonepick").hidden && $.querySelector(".zonepick .rect").hidden));
  }
  // Include a release within tap distance and a trip exactly to the threshold.
  for (const [distance, drift] of [
    [160, 0],
    [160, 2],
    [10, 0],
  ]) {
    await page.mouse.move(110, 150);
    await page.mouse.down();
    await page.mouse.move(110 + distance, 150);
    await page.mouse.move(110 + distance, 150 + distance);
    await page.mouse.move(110 + drift, 150 + drift);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.hostReads), 0);
    assert.ok(await p.inside($ => !$.querySelector(".zonepick").hidden && $.querySelector(".zonepick .rect").hidden));
  }
  await page.mouse.click(110, 150);
  await p.until(() => page.evaluate(() => window.hostReads === 1), "a fresh tap still works");
  assert.deepEqual(p.errors, []);
});

test("Capture takes the area dragged, a tap the whole screen, and what is outside does not leave the page", async t => {
  const p = await profile(t, { locale: "en-US", viewport: { width: 1000, height: 700 } }),
    { page } = p;
  await p.open();
  await p.link(random(16));
  await p.inside($ => {
    if ($.querySelector(".connections").open) $.querySelector(".connections").close();
  });
  await page.evaluate(() => {
    const main = document.createElement("main");
    main.innerHTML = `<style>main{display:flex;gap:20px;padding:20px}article{width:300px}td{padding:4px}.late{color:green}[data-tone=wide]{margin-right:36px;position:relative;top:3px}</style>
      <template><p>secret template</p></template><input type="hidden" name="token" value="secret field">
      <article id="before" title="secret title" data-tone="wide" data-user="secret data" onclick="secret()" style="background:url(/secret.png)"><h2>Secret heading</h2><p>secret text that takes several lines of its own to be read whole</p><input value="secret value"><img alt="secret alt" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="80" height="60"></article>
      <article id="shown"><h2>Shown heading</h2><p id="words">shown words that also take several lines of their own</p><table><tr><td>one</td><td id="cell">two</td></tr></table></article>
      <article id="after"><p>secret after</p></article>`;
    main.dataset.page = JSON.stringify({ screen: "secret data of the whole screen", rows: [1, 2, 3] });
    main.dataset.theme = "plain";
    // What a framework keeps on what it draws, and in the head.
    for (const [name, value] of [
      ["x-data", "{ row: 'secret' }"],
      ["wire:snapshot", JSON.stringify({ data: ["secret"] })],
      ["props", "secret words of every row of the whole list"],
      ["action", "/secret"],
    ])
      main.setAttribute(name, value);
    main.prepend(document.createComment(" secret note "));
    document.head.append(
      document.createComment(" secret note "),
      Object.assign(document.createElement("meta"), { name: "csrf-token", content: "secret" }),
    );
    const grid = document.createElement("div");
    grid.style.cssText = "display:grid;grid-template-columns:100%";
    grid.innerHTML = '<div style="display:contents"><header><p style="margin:12px 0">Secret header</p></header></div>';
    grid.append(main);
    document.body.prepend(grid);
    // Above it: a margin that comes from inside its block, an inline block that sits on its text, and a drawing
    // whose definitions another one uses. A block laid out by the grid above its box-less parent, and a float that
    // hangs down to the area's side.
    const top = document.createElement("div");
    top.innerHTML = `<section><h3 style="margin:31px 0">Secret top</h3><p style="float:left;margin:0 6px 0 0;width:40px;height:190px">secret float</p></section>
      <div><span style="display:inline-block;padding:3px;font-size:22px">secret bar</span></div>
      <svg width="20" height="20"><defs><linearGradient id="ink"><stop stop-color="red"/></linearGradient></defs><text>secret drawing</text></svg>`;
    document.body.prepend(top);
    document
      .querySelector("#words")
      .insertAdjacentHTML(
        "afterend",
        '<svg id="mark" width="30" height="10"><rect id="bar" width="30" height="10" fill="url(#ink)"/><g><path d="M90 90h5v5z"/></g></svg>',
      );
  });
  const press = () => p.inside($ => $.querySelector("[data-option=capture]").click());
  const picking = () => p.inside($ => !$.querySelector(".zonepick").hidden);
  const composing = () => p.inside($ => $.querySelector(".card").classList.contains("shown"));
  const sent = async words => {
    await p.inside(($, words) => {
      const say = $.querySelector(".card textarea");
      say.value = words;
      say.dispatchEvent(new Event("input", { bubbles: true }));
      $.querySelector("[data-option=send]").click();
    }, words);
    const row = await p.until(
      () => page.evaluate(words => JSON.parse(localStorage["wink-sent"] || "[]").find(x => x.text === words)?.id, words),
      "the row",
    );
    return page.evaluate(
      id =>
        new Promise(ok => {
          const r = indexedDB.open("wink");
          r.onsuccess = () => {
            const q = r.result.transaction("files").objectStore("files").get(id);
            q.onsuccess = async () =>
              ok({ view: q.result.manifest.view, html: await q.result.files.find(([n]) => n === "page.html")[1].text() });
          };
        }),
      row,
    );
  };
  const box = await page.evaluate(() => {
    const r = document.querySelector("#shown").getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

  await press();
  assert.equal(await picking(), true, "it asks where first");
  assert.equal(await composing(), false);
  await page.keyboard.press("Escape");
  assert.equal(await picking(), false, "Escape leaves it");

  await press();
  await page.mouse.move(box.x - 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width, box.y + 7);
  await page.mouse.up();
  assert.equal(await picking(), true, "a line is not an area");
  await page.mouse.move(box.x - 5.5, box.y - 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 60);
  await page.mouse.move(box.x + box.width + 4, box.y + box.height + 4);
  await page.mouse.up();
  await p.until(composing, "the composer");
  const area = await sent("an area");
  assert.deepEqual(area.view.zone, {
    x: Math.floor(box.x - 5.5),
    y: Math.floor(box.y - 5),
    width: Math.ceil(box.x + box.width + 4) - Math.floor(box.x - 5.5),
    height: Math.ceil(box.y + box.height + 4) - Math.floor(box.y - 5),
  });
  assert.ok(!/secret/i.test(area.html), "nothing outside goes: " + area.html.match(/.{0,60}secret.{0,60}/i)?.[0]);
  assert.match(area.html, /Shown heading/);
  assert.match(area.html, /data-theme="plain"/);
  const copy = await page.context().newPage();
  await copy.setViewportSize({ width: 1000, height: 700 });
  await copy.setContent(area.html);
  assert.match(area.html, /<linearGradient id="ink"/);
  assert.match(area.html, /M90 90h5v5z/, "a drawing in the area goes whole");
  for (const id of ["shown", "words", "mark", "cell"]) {
    const at = q => {
      const r = document.getElementById(q).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map(Math.round);
    };
    assert.deepEqual(await copy.evaluate(at, id), await page.evaluate(at, id), id + " keeps its place");
  }
  await copy.close();

  await press();
  await page.mouse.click(500, 400);
  await p.until(composing, "the composer");
  const whole = await sent("the whole screen");
  assert.equal(whole.view.zone, undefined);
  assert.match(whole.html, /secret after/);
  assert.ok(!/secret (note|template|field)|csrf-token/.test(whole.html), "nor does the whole page carry what is never drawn");
  assert.match(whole.html, /<input type="hidden" name="token">/);
  assert.deepEqual(p.errors, []);
});

test("the Content-Security-Policy of the web guide is enough for Wink", async t => {
  const guide = await readFile(new URL("../../../../docs/WEB.md", import.meta.url), "utf8");
  const p = await profile(t),
    { page } = p;
  p.app.csp = /^Content-Security-Policy: (.+)$/m
    .exec(guide)[1]
    .replaceAll("https://cloud.trywink.dev", cloud)
    .replaceAll("wss://cloud.trywink.dev", cloud.replace("https", "wss"));
  assert.ok(p.app.csp.includes(cloud), "the guide names Wink Cloud");
  assert.ok(!/unsafe/.test(p.app.csp), "and asks for nothing unsafe");
  const refused = [];
  page.on("console", m => {
    if (/Content Security Policy/.test(m.text())) refused.push(m.text());
  });
  await p.open();
  assert.equal(await p.link(random(16)), null);
  await p.send("a text");
  await p.until(() => p.relay.sockets.size, "the socket");
  await p.inside($ => {
    if ($.querySelector(".connections").open) $.querySelector(".connections").close();
  });
  assert.equal(await p.inside($ => getComputedStyle($.querySelector(".dock")).position), "fixed", "the overlay has its styles");
  await page.evaluate(() => document.fonts.load('16px "Wink Inter"'));
  assert.ok(
    await page.evaluate(() => [...document.fonts].some(f => f.family.includes("Wink Inter") && f.status === "loaded")),
    "and its fonts",
  );
  // A capture of the page, with its preview.
  await p.inside($ => {
    $.querySelector("[data-option=capture]").click();
    $.querySelector("[data-option=zone-whole]").click();
  });
  await p.until(() => p.inside($ => $.querySelector("textarea.say").offsetHeight > 0), "the composer");
  // What the worker makes of a compressible attachment, and what a preview of each kind loads.
  assert.ok(
    await page.evaluate(
      () =>
        new Promise(ok => {
          const worker = new Worker("/__wink/transport/generated/pack-worker.mjs", { type: "module" });
          worker.onmessage = e => ok(e.data?.length > 0 && e.data.length < 100000);
          worker.onerror = () => ok(false);
          worker.postMessage({ blob: new Blob(["wink ".repeat(20000)]), kind: "raw", singlePage: true });
        }),
    ),
    "the worker compresses",
  );
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    const blob = await new Promise(ok => canvas.toBlob(ok));
    for (const src of [URL.createObjectURL(blob), canvas.toDataURL()]) {
      const image = new Image();
      image.src = src;
      await image.decode();
    }
    const audio = new Audio(URL.createObjectURL(new Blob([new Uint8Array(100)], { type: "audio/mp4" })));
    await new Promise(ok => {
      audio.onerror = audio.onloadeddata = ok;
      audio.load();
    });
  });
  assert.deepEqual(refused, []);
  assert.deepEqual(p.errors, []);
});
