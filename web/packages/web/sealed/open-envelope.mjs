// What a reader (the host, or a device) checks when it opens an envelope, in the order of docs/SEALED-FORMAT.md#opening.
// The answer is the document; or the reason it was dropped (a dropped envelope is still acknowledged); or
// { hold: 'future' }, an envelope dated further ahead than the reader's window, which the reader keeps, acknowledges,
// and tries again as its clock moves (docs/SEALED-FORMAT.md#clocks).
//
// reader: { kid (hex), role: 'host'|'device', channel (16 bytes), now (ms), identity,
//           senders: { <kid hex>: signing public key } — for the host, the devices it signed in and has not revoked;
//                     for a device, only the host it pinned,
//           seen: [ids it has acted on], latestForgotten: the time of the latest id it has pruned from seen (ms), or null,
//           presenceAt: the time it keeps for the presence it holds (never more than 10 minutes past its clock), or null }
// An opened presence answers presenceAt too: what the device keeps to compare the next one with.
import { ascii, concat, equal, hex } from "./bytes.mjs";
import { parseEnvelope, unpadDocument } from "./envelope.mjs";
import { INFO, LABELS, LIMITS, Malformed } from "./format.mjs";
import { ALLOWANCE, READER_AHEAD, READER_BEHIND, idTime, isID } from "./ids.mjs";
import { kid } from "./keys.mjs";
import { verify } from "./signature.mjs";
import { aesOpen } from "./web-crypto.mjs";

const RECEIPT_STATE = { received: 1, working: 1, done: 2, failed: 2 };
const HANDLES = ["captures", "recordings", "voice"];

const drop = reason => ({ drop: reason });
const isObject = value => typeof value === "object" && value !== null && !Array.isArray(value);

export async function openAs(reader, given) {
  if (given.length > LIMITS.envelopeMax) return drop("malformed");
  const envelope = parsed(given.slice());
  if (!envelope || envelope.unsupported === "format") return drop("malformed");
  if (envelope.unsupported === "suite") return drop("unknown_suite");
  const senderProblem = await checkSender(reader, envelope);
  if (senderProblem) return drop(senderProblem);

  const { id, kind } = envelope;
  const time = idTime(id);
  const isForgotten = reader.latestForgotten != null && time <= reader.latestForgotten;
  if (time < reader.now - READER_BEHIND || isForgotten) return { drop: "stale", id, from: hex(envelope.from) };
  if (time > reader.now + READER_AHEAD) return { hold: "future", id, from: hex(envelope.from) };
  if (reader.seen.includes(id)) return drop("seen");
  const recipient = envelope.to.findIndex(to => hex(to) === reader.kid);
  if (recipient < 0) return drop("not_addressed");
  if ((reader.role === "host") !== (kind === "instruction")) return drop("wrong_kind");

  const opened = await openBody(reader, envelope, recipient);
  if (opened.drop) return opened;
  const { text, document } = opened;
  if (!AGREES[kind](document, envelope)) return drop("disagrees");
  if (kind === "presence") {
    const presenceAt = newerPresence(reader, document);
    return presenceAt ? { open: true, id, kind, document: text, presenceAt } : drop("older_presence");
  }
  const isBundle = kind === "entry" && "entries" in document;
  return { open: true, id, kind, document: text, ...(isBundle ? { entries: document.entries.map(entry => entry.id) } : {}) };
}

// Null when the bytes are not an envelope.
function parsed(bytes) {
  try {
    return parseEnvelope(bytes);
  } catch (error) {
    if (error instanceof Malformed) return null;
    throw error;
  }
}

async function checkSender(reader, { channel, from, signed, signature }) {
  if (!equal(channel, reader.channel)) return "wrong_channel";
  const signingKey = reader.senders[hex(from)];
  if (!signingKey || !equal(kid(signingKey), from)) return "unknown_sender";
  return (await verify(signingKey, LABELS.envelope, signed, signature)) ? null : "bad_signature";
}

// The document as text and as it reads, or why it is dropped.
async function openBody({ identity }, { channel, id, to, keys, header, body }, recipient) {
  let padded;
  try {
    const { enc, wrapped } = keys[recipient];
    const contentKey = await identity.unwrap(enc, ascii(INFO.cek), concat(channel, ascii(id), to[recipient]), wrapped);
    padded = await aesOpen(contentKey, new Uint8Array(12), header, body);
  } catch {
    return drop("cannot_open");
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(unpadDocument(padded));
    const document = JSON.parse(text);
    return isObject(document) ? { text, document } : drop("bad_document");
  } catch (error) {
    return drop(error instanceof Malformed ? "bad_padding" : "bad_document");
  }
}

// Whether a document says what its envelope does, for each kind.
const AGREES = {
  instruction(document, { id, about, files }) {
    const attachments = document.attachments ?? [];
    if (!Array.isArray(attachments) || attachments.length !== files.length) return false;
    const areFilesRight = files.every((file, index) => {
      const said = attachments[index]?.file;
      return said && said.id === hex(file.id) && said.size === file.size;
    });
    return document.id === id && areFilesRight && followed(document) === about;
  },

  receipt: (document, { about, state }) =>
    document.id === about && typeof document.state === "string" && RECEIPT_STATE[document.state] === state,

  // One entry, or a bundle of them, never with a receipt in it; its thread is only inside.
  entry(document, { id }) {
    const isBundle = "entries" in document;
    if (isBundle ? "receipt" in document || !isInOrder(document.entries, id) : document.id !== id) return false;
    // A step entry implies `working` for the instruction its `about` names, so it must name one.
    const entries = isBundle ? document.entries : [document];
    return entries.every(entry => entry.kind !== "step" || isID(entry.about));
  },

  presence: ({ at, attended, handles }) =>
    isUTC(at) && typeof attended === "boolean" && isObject(handles) && HANDLES.every(kind => typeof handles[kind] === "boolean"),
};

// The instruction an instruction follows: what a correction or a cancellation refers to, a message's thread; null for any
// other instruction, and undefined when it does not say.
function followed({ kind, refersTo, thread }) {
  if (kind === "correction" || kind === "cancellation") return refersTo ?? undefined;
  return kind === "message" ? (thread ?? undefined) : null;
}

// A bundle's entries, one or more whole entries whose ids, of the id form, each come after the
// one before; the first's id is the envelope's own.
function isInOrder(entries, firstID) {
  if (!Array.isArray(entries) || !entries.length) return false;
  const isNext = (entry, index) => isObject(entry) && isID(entry.id) && (index === 0 || entry.id > entries[index - 1].id);
  return entries.every(isNext) && entries[0].id === firstID;
}

function isUTC(text) {
  if (typeof text !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(text)) return false;
  const time = Date.parse(text);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === text.slice(0, 19);
}

// The time to keep for a presence, or null when the one held is newer. Both are brought back to 10 minutes past the
// clock, if a clock that was ahead left them further.
function newerPresence({ now, presenceAt }, { at }) {
  const latest = now + ALLOWANCE;
  const held = presenceAt && Math.min(Date.parse(presenceAt), latest);
  const time = Date.parse(at);
  if (held != null && !(time > held)) return null;
  return new Date(Math.min(time, latest)).toISOString().replace(".000Z", "Z");
}
