// What pairs a device and opens its sessions (docs/SEALED-FORMAT.md): the reference, the invitation, the enrolment, the
// certificate and the proof of a session.
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base32, unbase32 } from "./base32.mjs";
import { ByteReader } from "./byte-reader.mjs";
import { ascii, concat, fixed, u8 } from "./bytes.mjs";
import { FORMAT, INFO, INVITATION_ID_LABEL, LABELS, LIMITS, Malformed, PROOF_LABEL, ROLE, SUITE, TAG_LABEL } from "./format.mjs";
import { SIZES } from "./keys.mjs";
import { canonicalOrigin, isASCII } from "./origin.mjs";
import { wrap } from "./suite.mjs";

const REFERENCE_START = "WINK1-";
const REFERENCE_LENGTH = REFERENCE_START.length + 77;
// A device's label is padded to 64 bytes before it is sealed, so every sealed label is 1,200 bytes.
const SEALED_LABEL = SIZES.enc + LIMITS.labelMax + SIZES.tag;

export const invitationId = secret => sha256(concat(ascii(INVITATION_ID_LABEL), u8(0), secret)).slice(0, 16);
export const cloudTag = secret => hmac(sha256, secret, ascii(TAG_LABEL)).slice(0, 16);

// Of the invitation's secret, the channel, the invitation's id and the device's two public keys.
export const enrolProof = (secret, { channel, invitation, signing, receiving }) =>
  hmac(sha256, secret, concat(ascii(PROOF_LABEL), u8(0), channel, invitation, signing, receiving));

// The reference, what the person carries from the computer.

export const reference = ({ channel, hostKid, secret }) => REFERENCE_START + base32(concat(channel, hostKid, secret));

export function parseReference(text) {
  if (!text.startsWith(REFERENCE_START) || text.length !== REFERENCE_LENGTH) throw new Malformed("reference");
  const bytes = unbase32(text.slice(REFERENCE_START.length));
  if (bytes.length !== 48) throw new Malformed("reference");
  return { channel: bytes.subarray(0, 16), hostKid: bytes.subarray(16, 32), secret: bytes.subarray(32, 48) };
}

// Reading.

const readID = reader => reader.take(16);
const readKeys = reader => ({ signing: reader.take(SIZES.signingPublicKey), receiving: reader.take(SIZES.receivingPublicKey) });

// The fields of each type, in the order of their bytes.
const FIELDS = {
  channel: readKeys,
  invitation: reader => ({
    role: reader.u8(),
    uses: reader.u8(),
    channel: readID(reader),
    id: readID(reader),
    expires: reader.u64(),
    tagHash: reader.take(32),
    hostSigning: reader.take(SIZES.signingPublicKey),
    hostReceiving: reader.take(SIZES.receivingPublicKey),
  }),
  enrol: reader => ({
    channel: readID(reader),
    invitation: readID(reader),
    tag: readID(reader),
    ...readKeys(reader),
    proof: reader.take(32),
    label: reader.take(SEALED_LABEL),
  }),
  certificate: reader => ({
    role: reader.u8(),
    channel: readID(reader),
    device: readID(reader),
    issued: reader.u64(),
    ...readKeys(reader),
  }),
  session: reader => ({
    channel: readID(reader),
    key: readID(reader),
    origin: String.fromCharCode(...reader.take(reader.u8())),
    challenge: reader.take(reader.u8()),
  }),
};

// A pairing object always ends in one signature over all preceding bytes.
export function parsePairing(type, bytes) {
  const reader = new ByteReader(bytes);
  if (reader.u8() !== FORMAT) return { unsupported: "format" };
  if (reader.u8() !== SUITE) return { unsupported: "suite" };
  if (!Object.hasOwn(FIELDS, type)) throw new Malformed("type");
  const fields = FIELDS[type](reader);
  checkFields(type, fields);
  const signed = bytes.subarray(0, reader.offset);
  const signature = reader.take(SIZES.signature);
  reader.end();
  return { ...fields, signed, signature };
}

function checkFields(type, { role, uses, origin, challenge }) {
  if (type === "session" && (!origin || challenge.length < LIMITS.challengeMin || !isASCII(origin))) throw new Malformed("session");
  if ((type === "invitation" || type === "certificate") && role !== ROLE.own) throw new Malformed("role");
  if (type === "invitation" && uses !== 1) throw new Malformed("uses");
}

// Writing.

async function signed(type, signer, ...fields) {
  const message = concat(u8(FORMAT), u8(SUITE), ...fields);
  return concat(message, await signer.sign(LABELS[type], message));
}

export async function enrolment(device, { channel, secret, hostReceiving }, label) {
  const { publicKey, receivingPublicKey, kid } = device;
  const invitation = invitationId(fixed(secret, 16));
  const proof = enrolProof(secret, { channel, invitation, signing: publicKey, receiving: receivingPublicKey });
  const sealedLabel = await wrap(hostReceiving, ascii(INFO.label), concat(fixed(channel, 16), kid), padLabel(label));
  const tag = cloudTag(secret);
  return signed("enrol", device, channel, invitation, tag, publicKey, receivingPublicKey, proof, sealedLabel);
}

export function padLabel(label) {
  const bytes = ascii(label);
  if (bytes.length > LIMITS.labelMax || bytes.includes(0)) throw new Error("a label of at most 64 bytes, without U+0000");
  const padded = new Uint8Array(LIMITS.labelMax);
  padded.set(bytes);
  return padded;
}

export function sessionProof(device, channel, address, challenge, options) {
  const origin = ascii(canonicalOrigin(address, options));
  const isChallenge = challenge.length >= LIMITS.challengeMin && challenge.length <= LIMITS.challengeMax;
  if (origin.length > LIMITS.originMax || !isChallenge) throw new Malformed("session");
  return signed("session", device, fixed(channel, 16), device.kid, u8(origin.length), origin, u8(challenge.length), challenge);
}
