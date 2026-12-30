// The real browser transport against an in-memory relay and a disposable test computer.
import assert from "node:assert/strict";
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { invitation, parseEnrolment, reference, sealEnvelope } from "../../scripts/sealed-vectors/formats.mjs";
import { openAs } from "../../scripts/sealed-vectors/reader-check.mjs";
import { ascii, hex, openFile, receivingKey, signingKey, u64, unhex } from "../../scripts/sealed-vectors/suite1.mjs";
import { commitment, number, transcript } from "../../web/packages/web/transport/link-agreement.mjs";

const origin = "https://cloud.trywink.dev";
const time = () => new Date().toISOString();
const id = () => time().replace(/[-:]/g, "").slice(0, 15) + "Z-" + randomBytes(2).toString("hex");
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };

export function computer({ hold = false } = {}) {
  const host = signingKey(randomBytes(32), randomBytes(32));
  const receiving = receivingKey(randomBytes(32));
  const channel = randomBytes(16);
  const secret = randomBytes(16);
  const ticket = "fixture";
  const nonce = randomBytes(32);
  const mac = createECDH("secp384r1");
  const hostKey = mac.generateKeys();
  let claim, agreement, device, encrypted, active;
  const exchange = { requests: [], sent: [], errors: [], sockets: 0 };
  const deliveries = [];

  function deliver(kind, document, state = 0) {
    const recipient = { kid: device.device, receivingPublicKey: device.receiving, eseed: randomBytes(64) };
    const envelope = sealEnvelope({
      sender: host,
      channel,
      kind,
      state,
      about: document.id,
      id: id(),
      recipients: [recipient],
      cek: randomBytes(32),
      document: ascii(JSON.stringify(document)),
    }).bytes;
    const n = deliveries.push(envelope);
    if (active) active.send(Buffer.concat([u64(n), envelope]));
  }

  function accept(bytes) {
    const opened = openAs(
      {
        kid: hex(host.kid),
        channel,
        role: "host",
        now: Date.now(),
        seen: [],
        xwingSeed: receiving.seed,
        senders: { [hex(device.device)]: device.signing },
      },
      bytes,
    );
    assert.ok(opened.open, opened.drop);
    const task = JSON.parse(opened.document);
    const file = task.attachments?.[0]?.file;
    const png = file && openFile(unhex(file.key), encrypted);
    exchange.sent.push({ task, png });
    // Empty or short strings can also match random ciphertext.
    if (Buffer.byteLength(task.text) >= 16) assert.ok(!bytes.includes(Buffer.from(task.text)));
    deliver("receipt", { id: task.id, state: "working", step: "Inspecting the frame", at: time() }, 1);
    exchange.finish = () => deliver("receipt", { id: task.id, state: "done", reply: "Moved the pause button.", at: time() }, 2);
    if (!hold) exchange.finish();
  }

  async function answer(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname.replace("/v2/channels/" + hex(channel), "");
    exchange.requests.push(method + " " + path);
    assert.equal(url.origin, origin);
    const json = body => route.fulfill({ json: body, headers });
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path === "/v2/link/claim") {
      claim = request.postDataJSON();
      assert.equal(claim.code, "123456");
      return json({ ticket, commitment: Buffer.from(await commitment(hostKey, nonce)).toString("base64") });
    }
    if (path === "/v2/link/nonce") {
      agreement = await transcript({
        origin,
        name: claim.name,
        code: claim.code,
        hostKey,
        hostNonce: nonce,
        deviceKey: Buffer.from(claim.publicKey, "base64"),
        deviceNonce: Buffer.from(request.postDataJSON().nonce, "base64"),
      });
      exchange.code = await number(agreement);
      return json({});
    }
    if (path === "/v2/link/peer") return json({ publicKey: hostKey.toString("base64"), nonce: nonce.toString("base64") });
    if (path === "/v2/link/result") {
      const key = hkdfSync("sha256", mac.computeSecret(Buffer.from(claim.publicKey, "base64")), agreement, "Wink Link v3 box", 32);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", Buffer.from(key), iv);
      const ref = reference({ hostKid: host.kid, channel, secret });
      return json({ box: Buffer.concat([iv, cipher.update(ref), cipher.final(), cipher.getAuthTag()]).toString("base64") });
    }
    if (path.startsWith("/invitations/")) {
      const body = invitation({ host, hostReceiving: receiving, channel, secret, expires: Date.now() + 180000 });
      return route.fulfill({ body: Buffer.from(body), headers });
    }
    if (path === "/devices") {
      device = parseEnrolment(request.postDataBuffer());
      deliver("presence", {
        at: time(),
        agent: "Fixture",
        attended: true,
        handles: { captures: true, recordings: true, voice: true },
      });
      return route.fulfill({ status: 204, headers });
    }
    if (path === "/session" && method === "GET") return json({ challenge: randomBytes(32).toString("base64url") });
    if (path === "/session") return json({ role: "device", state: "enrolled", token: ticket, expires: Date.now() + 3600000 });
    if (path === "/usage") return json({ media: 0, mediaLimit: 200, messages: 0, limit: 500, resetAt: Date.now() + 86400000 });
    if (path === "/aliases") return json({});
    if (path === "/files") return json({ id: "1".repeat(32), partSize: 5242880, parts: [origin + "/part"] });
    if (path === "/part") {
      encrypted = request.postDataBuffer();
      assert.equal(request.headers().authorization, undefined);
      assert.ok(!encrypted.subarray(1, 4).equals(Buffer.from("PNG")));
      return route.fulfill({ headers: { ...headers, etag: "part", "Access-Control-Expose-Headers": "etag" } });
    }
    if (path.endsWith("/complete") || path === "/acks") return json({});
    if (path === "/envelopes" && method === "POST") {
      accept(request.postDataBuffer());
      return json({ expires: Date.now() + 3600000 });
    }
    if (path === "/envelopes") {
      const after = Number(url.searchParams.get("after"));
      const envelopes = deliveries.slice(after).map((bytes, index) => ({
        n: index + after + 1,
        envelope: Buffer.from(bytes).toString("base64url"),
      }));
      return json({ envelopes, more: false, host: { connected: true, since: 1 } });
    }
    throw Error("Unexpected request to " + path);
  }

  exchange.setup = async context => {
    await context.route("**/*", route =>
      answer(route).catch(error => {
        exchange.errors.push(error);
        return route.abort();
      }),
    );
    await context.routeWebSocket(/.*/, socket => {
      exchange.sockets++;
      active = socket;
      socket.onClose(() => {
        if (active === socket) active = null;
      });
      socket.onMessage(data => {
        const { t, after } = JSON.parse(data);
        if (t === "hello") {
          socket.send(JSON.stringify({ t: "host", connected: true, since: 1 }));
          for (let i = after; i < deliveries.length; i++) socket.send(Buffer.concat([u64(i + 1), deliveries[i]]));
          socket.send('{"t":"synced"}');
        }
        if (t === "ping") socket.send('{"t":"pong"}');
      });
    });
  };
  return exchange;
}
