// What a reader (the host, or a device) checks when it opens an envelope, in the order of docs/SEALED-FORMAT.md#opening.
// The answer is the document; or the reason it was dropped (a dropped envelope is still acknowledged); or
// { hold: 'future' }, an envelope dated further ahead than the reader's window, which the reader keeps, acknowledges,
// and tries again as its clock moves (docs/SEALED-FORMAT.md#clocks).
//
// reader: { kid (hex), role: 'host'|'device', channel (16 bytes), now (ms), xwingSeed (32 bytes),
//           senders: { <kid hex>: signing public key } — for the host, the devices it signed in and has not revoked;
//                     for a device, only the host it pinned,
//           seen: [ids it has acted on], latestForgotten: the time of the latest id it has pruned from seen (ms), or null,
//           presenceAt: the time it keeps for the presence it holds (never more than 10 minutes past its clock), or null }
// An opened presence answers presenceAt too: what the device keeps to compare the next one with.
//
// hostChecksEnrolment's host: { channel (16 bytes), now (ms), xwingSeed (32 bytes, to open the label),
//           invitations: { <id hex>: { expires, secret (16 bytes), or null once an enrolment has passed } } }

import { verify, hex, equal, hpkeOpen, aesOpen, ascii, concat, kid, sha256, hmac, u8, signingKeyProblem, receivingKeyProblem } from './suite1.mjs';
import { parseEnvelope, unpadDocument, Malformed, LABELS, INFO, READER_BEHIND, READER_AHEAD, ALLOWANCE, idTime, parseInvitation, parseReference,
  invitationId, cloudTag, parseEnrolment, PROOF_LABEL } from './formats.mjs';

const RECEIPT_STATE = { received: 1, working: 1, done: 2, failed: 2 };
// The instruction an instruction follows: what a correction or a cancellation refers to, a
// message's thread; null for any other instruction.
const followed = (d) => (d.kind === 'correction' || d.kind === 'cancellation' ? d.refersTo ?? undefined
  : d.kind === 'message' ? d.thread ?? undefined : null);

// A bundle's entries, one or more whole entries whose ids, of the id form, each come after the
// one before; the first's id is `firstId` when one is given (an entry envelope's own id).
const ID = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}$/;
const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const entriesAgree = (entries, firstId) => Array.isArray(entries) && entries.length > 0
  && entries.every((x, i) => isObject(x) && typeof x.id === 'string' && ID.test(x.id) && (i === 0 || x.id > entries[i - 1].id))
  && (firstId === undefined || entries[0].id === firstId);
const HANDLES = ['captures', 'recordings', 'voice'];

export function openAs(reader, bytes) {
  const drop = (reason) => ({ drop: reason });
  let e;
  try { e = parseEnvelope(bytes); } catch (err) { if (err instanceof Malformed) return drop('malformed'); throw err; }
  if (e.unsupported === 'format') return drop('malformed');
  if (e.unsupported === 'suite') return drop('unknown_suite');
  if (!equal(e.channel, reader.channel)) return drop('wrong_channel');
  const signing = reader.senders[hex(e.from)];
  if (!signing) return drop('unknown_sender');
  if (!verify(signing, LABELS.envelope, e.signed, e.signature)) return drop('bad_signature');
  const t = idTime(e.id);
  if (t < reader.now - READER_BEHIND || (reader.latestForgotten != null && t <= reader.latestForgotten)) return drop('stale');
  if (t > reader.now + READER_AHEAD) return { hold: 'future' };
  if (reader.seen.includes(e.id)) return drop('seen');
  const mine = e.to.findIndex((k) => hex(k) === reader.kid);
  if (mine < 0) return drop('not_addressed');
  if ((reader.role === 'host') !== (e.kind === 'instruction')) return drop('wrong_kind');
  let padded;
  try {
    const cek = hpkeOpen(reader.xwingSeed, e.keys[mine].enc, ascii(INFO.cek), concat(e.channel, ascii(e.id), e.to[mine]),
      e.keys[mine].wrapped);
    padded = aesOpen(cek, new Uint8Array(12), e.header, e.body);
  } catch { return drop('cannot_open'); }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(unpadDocument(padded)); } catch (err) {
    if (err instanceof Malformed) return drop('bad_padding');
    return drop('bad_document');
  }
  let d;
  try { d = JSON.parse(text); } catch { return drop('bad_document'); }
  if (typeof d !== 'object' || d === null || Array.isArray(d)) return drop('bad_document');
  if (e.kind === 'instruction') {
    const files = (d.attachments ?? []).map((a) => a?.file);
    const agree = d.id === e.id && files.length === e.files.length && files.every((f, i) => f && f.id === hex(e.files[i].id)
      && f.size === e.files[i].size) && followed(d) === e.about;
    if (!agree) return drop('disagrees');
  } else if (e.kind === 'receipt') {
    if (d.id !== e.about || RECEIPT_STATE[d.state] !== e.state) return drop('disagrees');
  } else if (e.kind === 'entry') {
    // One entry, or a bundle of them, never with a receipt in it; its thread is only inside.
    if ('entries' in d ? 'receipt' in d || !entriesAgree(d.entries, e.id) : d.id !== e.id) return drop('disagrees');
    // A step entry implies `working` for the instruction its `about` names, so it must name one.
    if (('entries' in d ? d.entries : [d]).some((x) => x.kind === 'step' && !(typeof x.about === 'string' && ID.test(x.about)))) {
      return drop('disagrees');
    }
  } else if (e.kind === 'presence') {
    if (typeof d.at !== 'string' || Number.isNaN(Date.parse(d.at)) || typeof d.attended !== 'boolean'
      || !isObject(d.handles) || !HANDLES.every((k) => typeof d.handles[k] === 'boolean')) return drop('disagrees');
    // The time kept, brought back to 10 minutes past the clock if a clock that was ahead left it further.
    const held = reader.presenceAt && Math.min(Date.parse(reader.presenceAt), reader.now + ALLOWANCE);
    if (held && !(Date.parse(d.at) > held)) return drop('older_presence');
    const keep = Math.min(Date.parse(d.at), reader.now + ALLOWANCE);
    return { open: true, kind: e.kind, document: text, presenceAt: new Date(keep).toISOString().replace('.000Z', 'Z') };
  }
  return { open: true, kind: e.kind, document: text, ...('entries' in d ? { entries: d.entries.map((x) => x.id) } : {}) };
}

// A task's light while the host is connected, from what a device holds about it in the order it got it: receipts
// ({ receipt: state, about }) and step entries ({ step: text, about }). A step entry is a `working` receipt there; a
// later one never lowers what an earlier said, and a final one replaces anything.
const RANK = { received: 1, working: 2, done: 3, failed: 3 };
export function taskLight(held, task) {
  let state = null;
  for (const x of held) {
    if (x.about !== task) continue;
    const said = 'step' in x ? 'working' : x.receipt;
    if (state === null || RANK[said] >= RANK[state]) state = said;
  }
  return state === null ? 'pending' : RANK[state] === 3 ? 'finished' : state === 'working' ? 'green' : 'yellow';
}

// The order a device draws a conversation in: its entries in the order of their ids, and
// the answer of each receipt (`reply` of `done`, `reason` of `failed`) that no `reply` or `reason` entry gives, at the
// receipt's `at`, after the entries of that second. A run of `step` entries with the same text and the same `at`, each
// about a different instruction, is drawn once (a step said of several ids); a step said again is drawn again. Returns
// what is drawn, in order: an entry's id, or `answer:<id>` for a receipt's answer about that id.
export function drawnConversation(entries, receipts) {
  const es = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const closed = new Set(es.filter((e) => e.kind === 'reply' || e.kind === 'reason').map((e) => e.about));
  const answers = receipts.filter((r) => (r.state === 'done' ? r.reply : r.state === 'failed' ? r.reason : undefined) !== undefined
    && !closed.has(r.id)).map((r) => ({ answer: r.id, at: Date.parse(r.at) })).sort((a, b) => a.at - b.at);
  const items = [];
  for (const e of es) {
    while (answers.length && answers[0].at < Date.parse(e.at)) items.push(answers.shift());
    items.push(e);
  }
  items.push(...answers);
  const out = [];
  let run = null;
  for (const x of items) {
    if (x.kind === 'step' && run && run.text === x.text && run.at === x.at && !run.abouts.has(x.about)) { run.abouts.add(x.about); continue; }
    run = x.kind === 'step' ? { text: x.text, at: x.at, abouts: new Set([x.about]) } : null;
    out.push(x.answer !== undefined ? `answer:${x.answer}` : x.id);
  }
  return out;
}

// What a device checks of the invitation it fetched with a reference (docs/SEALED-FORMAT.md#the-invitation), in order.
export function readInvitation(referenceText, bytes, now) {
  const drop = (reason) => ({ drop: reason });
  let ref, inv;
  try { ref = parseReference(referenceText); } catch { return drop('bad_reference'); }
  try { inv = parseInvitation(bytes); } catch (err) { if (err instanceof Malformed) return drop('malformed'); throw err; }
  if (inv.unsupported) return drop(inv.unsupported === 'suite' ? 'unknown_suite' : 'malformed');
  if (inv.role !== 1 || inv.uses !== 1) return drop('malformed');
  if (!equal(inv.channel, ref.channel)) return drop('wrong_channel');
  if (!equal(kid(inv.hostSigning), ref.hostKid)) return drop('wrong_host');
  if (signingKeyProblem(inv.hostSigning) || receivingKeyProblem(inv.hostReceiving)) return drop('bad_key');
  if (!verify(inv.hostSigning, LABELS.invitation, inv.signed, inv.signature)) return drop('bad_signature');
  if (!equal(inv.id, invitationId(ref.secret)) || !equal(inv.tagHash, sha256(cloudTag(ref.secret)))) return drop('wrong_secret');
  if (now >= inv.expires) return drop('expired');
  return { open: true };
}

// What the host checks of an enrolment before it signs the certificate (docs/SEALED-FORMAT.md#the-enrolment), in
// order, never trusting Wink Cloud's.
export function hostChecksEnrolment(host, bytes) {
  const drop = (reason) => ({ drop: reason });
  let p;
  try { p = parseEnrolment(bytes); } catch (err) { if (err instanceof Malformed) return drop('malformed'); throw err; }
  if (p.unsupported) return drop(p.unsupported === 'suite' ? 'unknown_suite' : 'malformed');
  if (!equal(p.channel, host.channel)) return drop('wrong_channel');
  const inv = host.invitations[hex(p.invitation)];
  if (!inv) return drop('unknown_invitation');
  if (host.now >= inv.expires) return drop('expired');
  if (!inv.secret) return drop('used');
  const proof = hmac(sha256, inv.secret, concat(ascii(PROOF_LABEL), u8(0), p.channel, p.invitation, p.signing, p.receiving));
  if (!equal(proof, p.proof)) return drop('bad_proof');
  if (signingKeyProblem(p.signing) || receivingKeyProblem(p.receiving)) return drop('bad_key');
  if (!verify(p.signing, LABELS.enrol, p.signed, p.signature)) return drop('bad_signature');
  // The label: it opens to 64 bytes; with its zeros at the end dropped, it is UTF-8 with no zero left.
  let padded;
  try {
    padded = hpkeOpen(host.xwingSeed, p.label.subarray(0, 1120), ascii(INFO.label), concat(p.channel, kid(p.signing)),
      p.label.subarray(1120));
  } catch { return drop('bad_label'); }
  let n = padded.length; while (n > 0 && padded[n - 1] === 0) n--;
  if (padded.subarray(0, n).includes(0)) return drop('bad_label');
  try { new TextDecoder('utf-8', { fatal: true }).decode(padded.subarray(0, n)); } catch { return drop('bad_label'); }
  return { open: true };
}
