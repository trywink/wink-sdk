// The envelope of docs/SEALED-FORMAT.md: how one is written, and how its bytes are read.
import { ascii, concat, equal, fixed, hex, random, u32, u64, u8 } from "./bytes.mjs";
import { ByteReader, readU32 } from "./byte-reader.mjs";
import { FORMAT, INFO, KIND, LABELS, LIMITS, MAGIC, Malformed, SUITE } from "./format.mjs";
import { ID_PATTERN, idBytes } from "./ids.mjs";
import { SIZES } from "./keys.mjs";
import { wrap } from "./suite.mjs";
import { aesSeal } from "./web-crypto.mjs";

const KIND_NAMES = Object.fromEntries(Object.entries(KIND).map(([name, number]) => [number, name]));
// What AES-GCM adds to what it seals.
const TAG = SIZES.tag;
const WRAPPED_KEY = 32 + TAG;

// The document inside: its length (u32), its bytes, and zeros to the next multiple of 256.

const paddedLength = length => Math.max(256, Math.ceil((4 + length) / 256) * 256);

export function padDocument(document) {
  if (document.length > LIMITS.documentMax) throw new Error("document too large");
  const padded = new Uint8Array(paddedLength(document.length));
  padded.set(u32(document.length), 0);
  padded.set(document, 4);
  return padded;
}

// Refuses padding that is not zeros, or longer than the minimum.
export function unpadDocument(padded) {
  if (padded.length % 256 !== 0 || padded.length < 256) throw new Malformed("padding");
  const length = readU32(padded);
  const end = 4 + length;
  if (end > padded.length) throw new Malformed("length");
  if (padded.length !== paddedLength(length)) throw new Malformed("padding longer than needed");
  if (padded.subarray(end).some(byte => byte !== 0)) throw new Malformed("padding is not zeros");
  return padded.subarray(4, end);
}

// Reading.

export function parseEnvelope(bytes) {
  if (bytes.length > LIMITS.envelopeMax) throw new Malformed("too large");
  const reader = new ByteReader(bytes);
  if (!equal(reader.take(4), MAGIC)) throw new Malformed("magic");
  const format = reader.u8();
  const suite = reader.u8();
  if (format !== FORMAT) return { format, suite, unsupported: "format" };
  if (suite !== SUITE) return { format, suite, unsupported: "suite" };
  const kind = reader.u8();
  const state = reader.u8();
  const channel = reader.take(16);
  const id = reader.id();
  const about = reader.optionalID();
  const from = reader.take(16);
  const to = readRecipients(reader);
  const files = readFiles(reader);
  const keys = to.map(() => ({ enc: reader.take(SIZES.enc), wrapped: reader.take(WRAPPED_KEY) }));
  const bodyLength = reader.u32();
  const headerEnd = reader.offset;
  if (bodyLength > LIMITS.bodyMax) throw new Malformed("body too large");
  if (bodyLength < LIMITS.bodyMin || (bodyLength - TAG) % 256 !== 0) throw new Malformed("body length");
  const body = reader.take(bodyLength);
  const signature = reader.take(SIZES.signature);
  reader.end();
  const name = KIND_NAMES[kind];
  checkFields({ name, state, about, to, files });
  return {
    format,
    suite,
    kind: name,
    state,
    channel,
    id,
    about,
    from,
    to,
    files,
    keys,
    bodyLength,
    body,
    signature,
    header: bytes.subarray(0, headerEnd),
    signed: bytes.subarray(0, headerEnd + bodyLength),
  };
}

function readRecipients(reader) {
  const count = reader.u8();
  if (count < 1 || count > LIMITS.recipients) throw new Malformed("recipient count");
  return Array.from({ length: count }, () => reader.take(16));
}

function readFiles(reader) {
  const count = reader.u8();
  if (count > LIMITS.files) throw new Malformed("file count");
  return Array.from({ length: count }, () => {
    const id = reader.take(16);
    const size = reader.u64();
    const flags = reader.u8();
    if (flags > 1) throw new Malformed("file flags");
    return { id, size, recording: flags === 1 };
  });
}

// A receipt names its instruction; an instruction may name the one it follows; an entry's
// thread and a presence travel only inside what is sealed.
function checkFields({ name, state, about, to, files }) {
  if (!name) throw new Malformed("kind");
  const isReceipt = name === "receipt";
  const isInstruction = name === "instruction";
  const isAboutRight = isReceipt ? about !== null : isInstruction || about === null;
  if (!isAboutRight) throw new Malformed("about");
  const isStateRight = isReceipt ? state === 1 || state === 2 : state === 0;
  if (!isStateRight) throw new Malformed("state");
  if (!isInstruction && files.length) throw new Malformed("files on a kind that has none");
  if (new Set(to.map(hex)).size !== to.length) throw new Malformed("a recipient twice");
  if (new Set(files.map(file => hex(file.id))).size !== files.length) throw new Malformed("a file twice");
}

// The id an answer names: the 21 bytes at offset 24 when they are there and have the id's form.
export function answerId(bytes) {
  if (bytes.length < 45) return null;
  const id = String.fromCharCode(...bytes.subarray(24, 45));
  return ID_PATTERN.test(id) ? id : null;
}

// Writing.

export async function sealEnvelope({ kind, state = 0, channel, id, about = null, sender, recipients, files = [], document }) {
  if (!Object.hasOwn(KIND, kind) || !Number.isInteger(state) || state < 0 || state > 2) throw new Malformed("kind or state");
  if (kind === "instruction" && recipients.length !== 1) throw new Malformed("instruction recipient");
  const isCounted = recipients.length > 0 && recipients.length <= LIMITS.recipients && files.length <= LIMITS.files;
  if (!id || !isCounted) throw new Malformed("header");
  const padded = padDocument(ascii(document));
  const contentKey = random(32);
  const header = [
    MAGIC,
    u8(FORMAT),
    u8(SUITE),
    u8(KIND[kind]),
    u8(state),
    fixed(channel, 16),
    idBytes(id),
    idBytes(about),
    sender.kid,
    u8(recipients.length),
    ...recipients.map(recipient => fixed(recipient.kid, 16)),
    u8(files.length),
    ...files.map(fileFields),
  ];
  for (const { kid, receivingPublicKey } of recipients)
    header.push(await wrap(receivingPublicKey, ascii(INFO.cek), concat(channel, idBytes(id), kid), contentKey));
  const additionalData = concat(...header, u32(padded.length + TAG));
  // The key is new for each envelope, so its nonce is always zero.
  const body = await aesSeal(contentKey, new Uint8Array(12), additionalData, padded);
  const message = concat(additionalData, body);
  const bytes = concat(message, await sender.sign(LABELS.envelope, message));
  parseEnvelope(bytes);
  return bytes;
}

function fileFields({ id, size, recording }) {
  if (!Number.isSafeInteger(size) || size < TAG) throw new Malformed("file size");
  return concat(fixed(id, 16), u64(size), u8(recording ? 1 : 0));
}
