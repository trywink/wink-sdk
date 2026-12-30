// The names, numbers and limits of docs/SEALED-FORMAT.md.
import { ascii } from "./bytes.mjs";

export const FORMAT = 1;
export const SUITE = 1;
export const MAGIC = ascii("wink");

export const LABELS = {
  envelope: "wink/sealed/1 envelope",
  channel: "wink/sealed/1 channel",
  invitation: "wink/sealed/1 invitation",
  enrol: "wink/sealed/1 enrol",
  certificate: "wink/sealed/1 certificate",
  session: "wink/sealed/1 session",
};

export const INFO = { cek: "wink/sealed/1 cek", label: "wink/sealed/1 label" };
export const PROOF_LABEL = "wink/sealed/1 enrol proof";
export const TAG_LABEL = "wink/sealed/1 cloud tag";
export const INVITATION_ID_LABEL = "wink/sealed/1 invitation id";

export const KIND = { instruction: 1, receipt: 2, entry: 3, presence: 4 };
export const STATE = { none: 0, received: 1, finished: 2 };
export const ROLE = { own: 1 };

export const LIMITS = {
  recipients: 32,
  files: 32,
  bodyMin: 256 + 16,
  bodyMax: 65536 + 16,
  documentMax: 65536 - 4,
  envelopeMax: 131072,
  labelMax: 64,
  challengeMin: 16,
  challengeMax: 255,
  originMax: 255,
  open: 20,
  followUps: 10, // Wink Cloud's own number, not the format's: the value the vectors test
  invitationLife: 24 * 3600 * 1000,
};

// Bytes, or a text, that are not of the format.
export class Malformed extends Error {}
