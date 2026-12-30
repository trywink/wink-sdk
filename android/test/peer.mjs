// An isolated in-memory Wink Cloud and one ephemeral computer, as in web/packages/web/test/origin.mjs.
// Use the SDK's real invitation, enrolment, signature, encryption, delivery and attachment readers.
import assert from "node:assert/strict";
import { createCipheriv, createECDH, createHash, hkdfSync } from "node:crypto";
import { concat, hex, random, u8, u64, unhex } from "../../web/packages/web/sealed/bytes.mjs";
import { sealEnvelope } from "../../web/packages/web/sealed/envelope.mjs";
import { openFile } from "../../web/packages/web/sealed/files.mjs";
import { LABELS } from "../../web/packages/web/sealed/format.mjs";
import { kid } from "../../web/packages/web/sealed/keys.mjs";
import { openAs } from "../../web/packages/web/sealed/open-envelope.mjs";
import { hostChecksEnrolment } from "../../web/packages/web/sealed/open-pairing.mjs";
import { cloudTag, invitationId, parsePairing, reference } from "../../web/packages/web/sealed/pairing.mjs";
import { verify } from "../../web/packages/web/sealed/signature.mjs";
import { identity } from "../../web/packages/web/sealed/suite.mjs";
import { commitment, number, transcript } from "../../web/packages/web/transport/link-agreement.mjs";
import { newID } from "../../web/packages/web/src/ids.js";

export const cloud = "https://cloud.trywink.dev";
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "*",
  "Access-Control-Expose-Headers": "ETag",
};
const base64 = bytes => Buffer.from(bytes).toString("base64");
const asBytes = bytes => new Uint8Array(bytes);

export async function computer() {
  const keys = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const host = await identity(random(32), keys.privateKey, asBytes(await crypto.subtle.exportKey("raw", keys.publicKey)), random(32));
  const channel = random(16);
  const secret = random(16);
  const expires = Date.now() + 3600000;
  const invitation = invitationId(secret);
  const tagHash = createHash("sha256").update(cloudTag(secret)).digest();
  const data = concat(u8(1), u8(1), u8(1), u8(1), channel, invitation, u64(expires), tagHash, host.publicKey, host.receivingPublicKey);
  const signed = concat(data, await host.sign(LABELS.invitation, data));
  const link = reference({ channel, hostKid: host.kid, secret });
  return new Peer({ host, channel, secret, expires, invitation, signed, link });
}

class Peer {
  constructor(fields) {
    Object.assign(this, fields);
    this.pair = createECDH("secp384r1");
    this.pair.generateKeys();
  }

  hostNonce = random(32);
  ticket = hex(random(8));
  token = hex(random(16));
  challenge = random(32);
  files = new Map();
  sent = [];
  sessions = 0;
  latest = 0;

  async exchange(step, body) {
    if (step === "claim") {
      assert.equal(body.code, "123456");
      assert.equal(body.name, "Android");
      this.claim = body;
      return { ticket: this.ticket, commitment: base64(await commitment(this.pair.getPublicKey(), this.hostNonce)) };
    }
    assert.equal(body.ticket, this.ticket);
    if (step === "nonce") {
      const { publicKey, code, name } = this.claim;
      this.deviceKey = Buffer.from(publicKey, "base64");
      this.agreed = await transcript({
        origin: cloud,
        code,
        name,
        hostKey: this.pair.getPublicKey(),
        hostNonce: this.hostNonce,
        deviceKey: this.deviceKey,
        deviceNonce: Buffer.from(body.nonce, "base64"),
      });
      this.number = await number(this.agreed);
      return {};
    }
    if (step === "peer") return { publicKey: this.pair.getPublicKey("base64"), nonce: base64(this.hostNonce) };
    assert.equal(step, "result");
    const key = hkdfSync("sha256", this.pair.computeSecret(this.deviceKey), this.agreed, "Wink Link v3 box", 32);
    const iv = random(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(key), iv);
    return { box: base64(Buffer.concat([iv, cipher.update(this.link), cipher.final(), cipher.getAuthTag()])) };
  }

  async enrol(bytes) {
    const { channel, host, invitation, secret, expires } = this;
    const enrolment = { channel, now: Date.now(), identity: host, invitations: { [hex(invitation)]: { secret, expires } } };
    assert.deepEqual(await hostChecksEnrolment(enrolment, bytes), { open: true });
    const { signing, receiving } = parsePairing("enrol", bytes);
    this.device = { kid: kid(signing), receivingPublicKey: receiving, signing };
  }

  async session(bytes) {
    const proof = parsePairing("session", bytes);
    assert.deepEqual(proof.key, this.device.kid);
    assert.deepEqual(proof.channel, this.channel);
    assert.deepEqual(proof.challenge, this.challenge);
    assert.equal(proof.origin, cloud);
    assert.ok(await verify(this.device.signing, LABELS.session, proof.signed, proof.signature));
    this.sessions++;
    return { role: "device", state: "enrolled", token: this.token, expires: this.expires };
  }

  async receive(bytes) {
    const reader = {
      kid: hex(this.host.kid),
      identity: this.host,
      channel: this.channel,
      role: "host",
      senders: { [hex(this.device.kid)]: this.device.signing },
      now: Date.now(),
      seen: [],
    };
    const opened = await openAs(reader, bytes);
    assert.ok(opened.open, opened.drop);
    const manifest = JSON.parse(opened.document);
    assert.equal(manifest.protocol, "wink/1");
    // Empty or short strings can also match random ciphertext.
    if (Buffer.byteLength(manifest.text) >= 16) assert.ok(!Buffer.from(bytes).includes(Buffer.from(manifest.text)));
    const files = [];
    for (const { file } of manifest.attachments ?? []) {
      const ciphertext = this.files.get(file.id);
      files.push(await openFile({ key: unhex(file.key), hash: unhex(file.sha256), ciphertext }));
    }
    this.sent.push({ manifest, files });
  }

  async reply(id) {
    const at = new Date().toISOString();
    await this.deliver("receipt", { id, state: "done", at, by: "Echo", reply: "Android received." }, { about: id, state: 2 });
  }

  async deliver(kind, document, extra = {}) {
    const bytes = await sealEnvelope({
      sender: this.host,
      recipients: [this.device],
      channel: this.channel,
      kind,
      id: newID(),
      document: JSON.stringify(document),
      ...extra,
    });
    this.socket.send(Buffer.from(concat(u64(++this.latest), bytes)));
  }

  connect(socket) {
    this.socket = socket;
    socket.onMessage(async data => {
      const message = JSON.parse(data);
      if (message.t === "ping") return socket.send('{"t":"pong"}');
      if (message.t !== "hello") return;
      socket.send('{"t":"host","connected":true,"since":1}');
      const handles = { captures: true, recordings: true, voice: true };
      await this.deliver("presence", { at: new Date().toISOString(), attended: true, agent: "Echo", handles });
      socket.send('{"t":"synced"}');
    });
  }

  async respond(route) {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    assert.equal(origin, cloud);
    const method = request.method();
    const json = (body, status = 200) => route.fulfill({ status, headers, json: body });
    const empty = () => route.fulfill({ status: 204, headers });
    if (method === "OPTIONS") return empty();
    if (pathname === "/") return json({ error: "unknown" }, 404);
    if (pathname.startsWith("/v2/link/")) return json(await this.exchange(pathname.slice(9), request.postDataJSON()));
    const bytes = () => asBytes(request.postDataBuffer());
    if (pathname.startsWith("/part/") && method === "PUT") {
      this.files.set(pathname.slice(6), bytes());
      return route.fulfill({ status: 200, headers: { ...headers, ETag: "local" } });
    }
    const prefix = "/v2/channels/" + hex(this.channel);
    assert.ok(pathname.startsWith(prefix + "/"));
    const path = pathname.slice(prefix.length);
    if (path === "/invitations/" + hex(this.invitation)) return route.fulfill({ headers, body: Buffer.from(this.signed) });
    if (path === "/devices") {
      await this.enrol(bytes());
      return empty();
    }
    if (path === "/session" && method === "GET") return json({ challenge: Buffer.from(this.challenge).toString("base64url") });
    if (path === "/session") return json(await this.session(bytes()));
    assert.equal(request.headers().authorization, "Bearer " + this.token);
    if (path === "/envelopes" && method === "POST") {
      await this.receive(bytes());
      return json({ expires: this.expires }, 201);
    }
    if (path === "/files" && method === "POST") {
      const id = hex(random(16));
      return json({ id, partSize: 5 * 1024 * 1024, parts: [cloud + "/part/" + id] });
    }
    if (path.endsWith("/complete")) return empty();
    if (path === "/envelopes") return json({ envelopes: [], more: false, host: { connected: true, since: 1 } });
    if (path === "/usage") return json({ media: 37, mediaLimit: 135, messages: 12, limit: 200, resetAt: this.expires });
    return json({ error: "unknown" }, 404);
  }
}
