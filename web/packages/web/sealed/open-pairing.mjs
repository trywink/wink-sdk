// What each side checks of the other's part of a pairing, in the order of docs/SEALED-FORMAT.md. The answer has `open`, or
// the reason in `drop`.
import { sha256 } from "@noble/hashes/sha2.js";
import { ascii, concat, equal, hex } from "./bytes.mjs";
import { INFO, LABELS, LIMITS, Malformed, ROLE } from "./format.mjs";
import { SIZES, kid, receivingKeyProblem, signingKeyProblem } from "./keys.mjs";
import { cloudTag, enrolProof, invitationId, parsePairing, parseReference } from "./pairing.mjs";
import { verify } from "./signature.mjs";

const drop = reason => ({ drop: reason });

// What a device checks of the invitation it fetched with a reference (docs/SEALED-FORMAT.md#the-invitation).
export async function readInvitation(referenceText, bytes, now = Date.now()) {
  if (bytes.length > LIMITS.envelopeMax) return drop("malformed");
  const copy = bytes.slice();
  let reference;
  try {
    reference = parseReference(referenceText);
  } catch {
    return drop("bad_reference");
  }
  const invitation = parsed("invitation", copy);
  if (invitation.drop) return invitation;
  const { role, uses, channel, id, expires, tagHash, hostSigning, hostReceiving, signed, signature } = invitation;
  const { secret } = reference;
  if (role !== ROLE.own || uses !== 1) return drop("malformed");
  if (!equal(channel, reference.channel)) return drop("wrong_channel");
  if (!equal(kid(hostSigning), reference.hostKid)) return drop("wrong_host");
  if (signingKeyProblem(hostSigning) || receivingKeyProblem(hostReceiving)) return drop("bad_key");
  if (!(await verify(hostSigning, LABELS.invitation, signed, signature))) return drop("bad_signature");
  if (!equal(id, invitationId(secret)) || !equal(tagHash, sha256(cloudTag(secret)))) return drop("wrong_secret");
  if (now >= expires) return drop("expired");
  return { open: true, hostSigning, hostReceiving, channel, secret };
}

// What the host checks of an enrolment before it signs the certificate (docs/SEALED-FORMAT.md#the-enrolment), never
// trusting Wink Cloud's.
//
// host: { channel (16 bytes), now (ms), identity,
//         invitations: { <id hex>: { expires, secret (16 bytes), or null once an enrolment has passed } } }
export async function hostChecksEnrolment(host, bytes) {
  if (bytes.length > LIMITS.envelopeMax) return drop("malformed");
  const enrolment = parsed("enrol", bytes.slice());
  if (enrolment.drop) return enrolment;
  const { channel, signing, receiving, signed, signature } = enrolment;
  if (!equal(channel, host.channel)) return drop("wrong_channel");
  const invitation = host.invitations[hex(enrolment.invitation)];
  if (!invitation) return drop("unknown_invitation");
  if (host.now >= invitation.expires) return drop("expired");
  if (!invitation.secret) return drop("used");
  if (!equal(enrolProof(invitation.secret, enrolment), enrolment.proof)) return drop("bad_proof");
  if (signingKeyProblem(signing) || receivingKeyProblem(receiving)) return drop("bad_key");
  if (!(await verify(signing, LABELS.enrol, signed, signature))) return drop("bad_signature");
  return (await hasLabel(host, enrolment)) ? { open: true } : drop("bad_label");
}

function parsed(type, bytes) {
  try {
    const fields = parsePairing(type, bytes);
    if (!fields.unsupported) return fields;
    return drop(fields.unsupported === "suite" ? "unknown_suite" : "malformed");
  } catch (error) {
    if (error instanceof Malformed) return drop("malformed");
    throw error;
  }
}

// The label: it opens to 64 bytes; with its zeros at the end dropped, it is UTF-8 with no zero left.
async function hasLabel({ identity }, { channel, signing, label }) {
  try {
    const ciphertext = label.subarray(0, SIZES.enc);
    const padded = await identity.unwrap(ciphertext, ascii(INFO.label), concat(channel, kid(signing)), label.subarray(SIZES.enc));
    const length = padded.findLastIndex(byte => byte !== 0) + 1;
    const written = padded.subarray(0, length);
    new TextDecoder("utf-8", { fatal: true }).decode(written);
    return !written.includes(0);
  } catch {
    return false;
  }
}
