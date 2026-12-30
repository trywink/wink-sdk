import { sealInstruction, openDelivery, pruneSeen } from "../sealed/index.mjs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { channelStore } from "../transport/store.mjs";
import { unhex as b, hex, ascii, concat } from "../sealed/bytes.mjs";
import { identity, backend, wrap } from "../sealed/suite.mjs";
import { verify, signedMessage } from "../sealed/signature.mjs";

let checks = 0;
function check(ok, name) {
  if (!ok) throw new Error(name);
  checks++;
}

async function refuses(fn) {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
}

// The channel replaced leaves nothing but which key was its own, and the others keep all of theirs.
async function clears() {
  const names = ["https://one.example/v2/channels/a", "https://one.example/v2/channels/ab", "https://one.example/v2/channels/b"];
  const [gone, longer, other] = names.map(channelStore),
    keys = ["host", "inbox", "send:1", "flags:1"];
  for (const store of [gone, longer, other]) for (const key of keys) await store.put(key, key);
  await gone.clear("host");
  const left = async store => (await Promise.all(keys.map(key => store.get(key)))).filter(Boolean).join();
  check(
    (await left(gone)) === "host" && (await left(longer)) === keys.join() && (await left(other)) === keys.join(),
    "a channel is cleared alone",
  );
}

export async function test({ keys, primitives, ...rest }) {
  await clears();
  const people = {};
  for (const v of keys.vectors) {
    const seed = b(v.ed25519Seed);
    const ed = await crypto.subtle.importKey("pkcs8", concat(b("302e020100300506032b657004220420"), seed), "Ed25519", false, ["sign"]);
    const k = (people[v.name] = await identity(b(v.mldsaSeed), ed, ed25519.getPublicKey(seed), b(v.xwingSeed)));
    check(hex(k.publicKey) === v.signingPublicKey && hex(k.kid) === v.kid && hex(k.receivingPublicKey) === v.receivingPublicKey, v.name);
  }
  for (const v of primitives.signatures) {
    const pk = v.signingPublicKey ? b(v.signingPublicKey) : people[v.signer].publicKey;
    const label = v.labelHex ? b(v.label) : v.label;
    if (v.message) check(hex(signedMessage(label, b(v.data))) === v.message, v.name);
    check((await verify(pk, label, b(v.data), b(v.signature))) === v.valid, v.name);
  }
  for (const v of [...primitives.hpke, ...primitives.hpkeRefusals]) {
    const k = people[v.recipient];
    const open = () => k.unwrap(b(v.enc), b(v.info), b(v.aad), b(v.ct));
    check(v.valid === false ? await refuses(open) : hex(await open()) === v.plaintext, v.name);
  }
  for (const v of primitives.sealRefusals) check(await refuses(() => wrap(b(v.receivingPublicKey), b(""), b(""), b(""))), v.name);
  const { files, envelopes, pairing, readers, refusals } = rest;
  const channel = b(keys.channel);
  for (const v of files.vectors) {
    const input = Uint8Array.from({ length: v.plaintextSize }, (_, i) => i % 251);
    const file = await encryptFile(input, b(v.key));
    check(hex(file.hash) === v.sha256 && file.ciphertext.length === v.ciphertextSize, v.name);
    for (const c of v.chunks) {
      const start = c.index * (files.chunk + 16);
      const data = file.ciphertext.slice(start, start + c.size);
      check(hex(nonce(c.index, c.last)) === c.nonce && hex(data.slice(0, 32)) === c.head && hex(data.slice(-32)) === c.tail, v.name);
    }
    check(equal(await openFile(file), input) && equal(await openFile(await sealFile(input)), input), v.name);
    const hash = file.hash.slice();
    hash[0] ^= 1;
    check(await refuses(() => openFile({ ...file, hash })), "wrong file digest");
    const cut = file.ciphertext.slice(0, -1);
    check(await refuses(() => openFile({ ...file, ciphertext: cut, hash: sha256(cut) })), "cut file");
  }
  for (const v of envelopes.vectors) {
    const sender = people[v.sender],
      recipients = v.recipients.map(r => people[r.name]);
    const fresh = await sealEnvelope({ ...v, sender, recipients, channel, files: v.files.map(f => ({ ...f, id: b(f.id) })) });
    for (const bytes of [b(v.envelope), fresh]) {
      const e = parseEnvelope(bytes);
      if (bytes !== fresh) check(hex(e.header) === v.header && hex(e.body) === v.body && hex(e.signature) === v.signature, v.name);
      check(await verify(sender.publicKey, LABELS.envelope, e.signed, e.signature), v.name);
      for (const [i, k] of recipients.entries()) {
        const cek = await k.unwrap(e.keys[i].enc, ascii(INFO.cek), concat(channel, ascii(e.id), k.kid), e.keys[i].wrapped);
        const padded = await aesOpen(cek, new Uint8Array(12), e.header, e.body);
        check(
          (bytes === fresh || hex(cek) === v.cek) && hex(padded) === v.padded && equal(unpadDocument(padded), ascii(v.document)),
          v.name,
        );
      }
    }
  }
  for (const [i, v] of pairing.vectors.entries()) {
    const type = ["channel", "invitation", "enrol", "certificate", "session"][i];
    const p = parsePairing(type, b(v.bytes));
    check(await verify(people[v.signer].publicKey, LABELS[type], p.signed, p.signature), v.name);
  }
  const [, inv, enrol, , session] = pairing.vectors;
  const invitation = await readInvitation(inv.reference, b(inv.bytes), inv.expires - 1);
  for (const v of envelopes.vectors) {
    if (v.kind === "instruction") {
      const sealed = await sealInstruction(
        people[v.sender],
        invitation,
        v.document,
        v.files.map(f => f.recording),
      );
      const got = await openAs(
        {
          ...readers.state,
          identity: people.host,
          role: "host",
          channel,
          kid: hex(people.host.kid),
          senders: { [hex(people[v.sender].kid)]: people[v.sender].publicKey },
        },
        sealed,
      );
      check(got.document === v.document, "device send");
    } else {
      const device = people[v.recipients[0].name];
      const open = state => openDelivery(device, invitation, b(v.envelope), { ...readers.state, ...state });
      check((await open({})).id === v.id, "device read");
      check((await open({ seen: [v.id] })).drop === "seen", "repeat");
      check((await open(pruneSeen([v.id], null, readers.state.now + 10 * 86400000))).drop === "stale", "clock rollback");
    }
  }
  const enrolled = parsePairing("enrol", await enrolment(people.page, invitation, enrol.label));
  check(
    hex(enrolled.proof) === enrol.proof &&
      hex(enrolled.tag) === enrol.tag &&
      (await verify(people.page.publicKey, LABELS.enrol, enrolled.signed, enrolled.signature)),
    "fresh enrol",
  );
  const label = await people.host.unwrap(
    enrolled.label.slice(0, 1120),
    ascii(INFO.label),
    concat(channel, people.page.kid),
    enrolled.label.slice(1120),
  );
  check(hex(label) === enrol.labelPadded, "label");
  const proof = parsePairing("session", await sessionProof(people.phone, channel, session.origin, b(session.challenge)));
  check(
    equal(proof.signed, parsePairing("session", b(session.bytes)).signed) &&
      (await verify(people.phone.publicKey, LABELS.session, proof.signed, proof.signature)),
    "fresh proof",
  );
  for (const v of pairing.origins)
    for (const development of [false, true]) {
      let origin = null;
      try {
        origin = canonicalOrigin(v.address, { development });
      } catch {}
      check(origin === (development ? v.development : v.origin), v.name);
    }
  for (const v of readers.vectors) {
    const { role, senders } = readers.readers[v.reader];
    const identity = people[v.reader];
    const got = await openAs(
      {
        ...readers.state,
        ...v.state,
        role,
        identity,
        channel,
        kid: hex(identity.kid),
        senders: Object.fromEntries(senders.map(n => [hex(people[n].kid), people[n].publicKey])),
      },
      b(v.envelope),
    );
    check(
      v.expect.open
        ? got.kind === v.expect.open &&
            (v.expect.presenceAt === undefined || got.presenceAt === v.expect.presenceAt) &&
            JSON.stringify(got.entries) === JSON.stringify(v.expect.entries)
        : v.expect.hold
          ? got.hold === v.expect.hold
          : got.drop === v.expect.drop,
      v.name + JSON.stringify(got),
    );
  }
  for (const v of readers.invitations) {
    const got = await readInvitation(v.reference, b(v.invitation), v.now);
    check(got.open === v.expect.open && got.drop === v.expect.drop, v.name);
  }
  for (const v of readers.enrolments) {
    const st = { ...readers.hostState, ...v.state };
    const invitations = Object.fromEntries(st.invitations.map(x => [x.id, { ...x, secret: x.secret && b(x.secret) }]));
    const got = await hostChecksEnrolment({ channel, identity: people.host, invitations, now: st.now }, b(v.enrolment));
    check(got.open === v.expect.open && got.drop === v.expect.drop, v.name);
  }
  for (const v of readers.lights) check(taskLight(v.held, v.task) === v.expect, v.name);
  for (const v of readers.conversations)
    check(JSON.stringify(drawnConversation(v.entries, v.receipts)) === JSON.stringify(v.drawn), v.name);
  const id = "20261216T101500Z-1234",
    impossible = "20261399T999999Z-1234";
  const presence = { attended: true, handles: { captures: true, recordings: false, voice: true } };
  for (const [kind, doc, valid] of [
    ["entry", { entries: [{ id }, { id: impossible }] }, false],
    ["entry", { id, kind: "step", about: impossible }, false],
    ["presence", { ...presence, at: "12" }, false],
    ["presence", { ...presence, at: "2026-02-29T10:15:00Z" }, false],
    ["presence", { ...presence, at: "2026-12-16T10:15:00.123Z" }, true],
  ]) {
    const bytes = await sealEnvelope({ kind, channel, id, sender: people.host, recipients: [people.phone], document: JSON.stringify(doc) });
    const got = await openDelivery(people.phone, invitation, bytes, readers.state);
    check(valid ? got.open : got.drop === "disagrees", "calendar validation");
  }
  const wire = await refusalTests(refusals, people);
  return { backend, checks, wire };
}

import { equal } from "../sealed/bytes.mjs";
import { aesOpen } from "../sealed/web-crypto.mjs";
import { sha256 } from "@noble/hashes/sha2.js";
import { signingKeyProblem, receivingKeyProblem } from "../sealed/keys.mjs";
import { Malformed, LABELS, INFO } from "../sealed/format.mjs";
import { parseEnvelope, sealEnvelope, unpadDocument } from "../sealed/envelope.mjs";
import { sessionProof, enrolment, parsePairing } from "../sealed/pairing.mjs";
import { canonicalOrigin } from "../sealed/origin.mjs";
import { openAs } from "../sealed/open-envelope.mjs";
import { readInvitation, hostChecksEnrolment } from "../sealed/open-pairing.mjs";
import { taskLight, drawnConversation } from "../sealed/conversation.mjs";
import { encryptFile, openFile, nonce, sealFile } from "../sealed/files.mjs";
import { deviceIdentity, forgetIdentity } from "../sealed/storage.mjs";

export async function persistence() {
  const [a, other] = await Promise.all([deviceIdentity("channel"), deviceIdentity("channel")]);
  check(equal(a.kid, other.kid), "two tabs");
  const msg = ascii("restart");
  check(await verify(a.publicKey, LABELS.session, msg, await a.sign(LABELS.session, msg)), "stored signature");
  const ct = await wrap(a.receivingPublicKey, msg, msg, msg);
  check(equal(await a.unwrap(ct.slice(0, 1120), msg, msg, ct.slice(1120)), msg), "stored receiving key");
  const gone = await deviceIdentity("gone");
  await forgetIdentity("gone");
  check(!equal((await deviceIdentity("gone")).kid, gone.kid), "forgotten");
  return hex(a.kid) + hex(sha256(a.receivingPublicKey));
}

async function refusalTests({ vectors, channel, state }, people) {
  let asserted = 0,
    parsedOnly = 0,
    skipped = 0;
  const types = {
    "POST /devices": "enrol",
    "POST /v2/channels": "channel",
    "POST /session": "session",
    "POST /invitations": "invitation",
    "POST /devices/<id>/certificate": "certificate",
  };
  for (const v of vectors) {
    if (typeof v.body !== "string") {
      skipped++;
      continue;
    }
    const type = types[v.group] ?? "envelope";
    const error = v.expect.error;
    let p;
    const bytes = concat(b(v.body), new Uint8Array(v.zeros ?? 0));
    try {
      p = type === "envelope" ? parseEnvelope(bytes) : parsePairing(type, bytes);
    } catch (e) {
      if (!(e instanceof Malformed)) throw e;
      // Authentication precedes parsing at the relay.
      if (error === "unauthorized") {
        skipped++;
        continue;
      }
      check(["malformed", "too_large"].includes(error), v.name);
      asserted++;
      continue;
    }
    check(!["malformed", "too_large"].includes(error), v.name);
    const current = { ...state, ...v.state };
    if (p.unsupported) check(error === "unsupported_" + p.unsupported, v.name);
    else if (error === "bad_key") check(signingKeyProblem(p.signing) || receivingKeyProblem(p.receiving), v.name);
    else if (error === "wrong_channel") check(hex(p.channel) !== channel, v.name);
    else if (error === "wrong_origin") check(p.origin && !current.origins.includes(p.origin), v.name);
    else if (error === "bad_challenge") {
      const match = current.challenges.find(c => c.challenge === hex(p.challenge));
      check(!match || match.used || current.now > match.issued + 120000, v.name);
    } else if (error === "wrong_keys") {
      const host = type === "invitation";
      const party = host ? people.host : Object.values(people).find(k => hex(k.kid) === v.path);
      check(
        party &&
          (!equal(host ? p.hostSigning : p.signing, party.publicKey) ||
            !equal(host ? p.hostReceiving : p.receiving, party.receivingPublicKey)),
        v.name,
      );
    } else if (error === "wrong_sender") check(!equal(p.from, people[v.session].kid), v.name);
    else if (error === "wrong_id") {
      if (type === "certificate") check(hex(p.device) !== v.path, v.name);
      else {
        const held = current.envelopes.find(e => e.id === v.path);
        check(held ? p.id === v.path && p.about !== (held.about ?? null) : p.id !== v.path, v.name);
      }
    } else if (error === "bad_signature" || v.expect.status < 300) {
      const signer = p.from ?? p.key;
      const pk = signer
        ? Object.values(people).find(k => equal(k.kid, signer))?.publicKey
        : ["channel", "enrol"].includes(type)
          ? p.signing
          : people.host.publicKey;
      check(pk && (await verify(pk, LABELS[type], p.signed, p.signature)) === (error !== "bad_signature"), v.name);
    } else if (error === "bad_recipient" || (error === "unknown" && v.group === "POST /envelopes")) {
      // Well signed, and refused for what it says: whom it is for, or a task that another device sent.
      const party = name => people[name] && hex(people[name].kid);
      const enrolled = current.devices.filter(d => d.state === "enrolled").map(d => party(d.name));
      const to = p.to.map(hex);
      if (error === "unknown") check(party(current.envelopes.find(e => e.id === p.about).sender) !== hex(p.from), v.name);
      else check(to.length !== 1 || !(v.session === "host" ? enrolled : [party("host")]).includes(to[0]), v.name);
      check(await verify(people[v.session].publicKey, LABELS.envelope, p.signed, p.signature), v.name);
    } else {
      parsedOnly++;
      continue;
    }
    asserted++;
  }
  check(asserted >= 140, "refusal and acceptance coverage");
  return { asserted, parsedOnly, skipped };
}
