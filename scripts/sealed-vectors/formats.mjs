// The byte formats of docs/SEALED-FORMAT.md: the envelope, and what pairing and sessions sign.
// Every integer is unsigned big-endian. Parsers are strict: anything left over, or out of range, is malformed.
// vectors.mjs does not trust these parsers alone: independent-check.mjs reads every object again from the
// document's tables, with code that shares nothing with this file.

import {
  SIZES, ascii, concat, u8, u16, u32, u64, equal, sign, hpkeSeal, aesSeal, sha256, hmac, kid,
} from './suite1.mjs';

export const FORMAT = 1;
export const MAGIC = ascii('wink');

export const LABELS = {
  envelope: 'wink/sealed/1 envelope',
  channel: 'wink/sealed/1 channel',
  invitation: 'wink/sealed/1 invitation',
  enrol: 'wink/sealed/1 enrol',
  certificate: 'wink/sealed/1 certificate',
  session: 'wink/sealed/1 session',
};
export const INFO = { cek: 'wink/sealed/1 cek', label: 'wink/sealed/1 label' };
export const PROOF_LABEL = 'wink/sealed/1 enrol proof';
export const TAG_LABEL = 'wink/sealed/1 cloud tag';
export const INVITATION_ID_LABEL = 'wink/sealed/1 invitation id';

export const KIND = { instruction: 1, receipt: 2, entry: 3, presence: 4 };
export const KIND_NAME = Object.fromEntries(Object.entries(KIND).map(([k, v]) => [v, k]));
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
// The time an id holds, as Wink Cloud judges it and as a reader does (docs/SEALED-FORMAT.md#clocks).
export const ALLOWANCE = 10 * 60 * 1000; // Wink Cloud's clock allowance, either way
export const RETENTION = 7 * 24 * 3600 * 1000; // the plan's longest time to keep
export const PLAN_KEEP = { free: 24 * 3600 * 1000, paid: RETENTION }; // how long each plan keeps what nobody collects
export const WINDOW = RETENTION + ALLOWANCE; // Wink Cloud's window behind its clock
export const MARGIN = 24 * 3600 * 1000; // how far a reader's clock may be from Wink Cloud's and lose nothing
export const READER_BEHIND = WINDOW + MARGIN; // 8 days 10 minutes
export const READER_AHEAD = ALLOWANCE + MARGIN; // 24 hours 10 minutes
// When Wink Cloud deletes an envelope nobody collected: the plan's time after it arrived, or the id's time
// plus Wink Cloud's window, whichever comes first.
export const expiresAt = (arrived, id, keep) => Math.min(arrived + keep, idTime(id) + WINDOW);

export const ID_PATTERN = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}$/;
const ID_LEN = 21;
export const ZERO_ID = new Uint8Array(ID_LEN);
export const idBytes = (id) => {
  if (id == null) return ZERO_ID;
  if (typeof id !== 'string') return id; // raw bytes, for vectors that break the rules
  return ascii(id);
};
// The time an id holds, in milliseconds; NaN when it is not a real UTC time.
export function idTime(id) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-/.exec(id);
  if (!m) return NaN;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const d = new Date(t);
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
    && d.getUTCHours() === +m[4] && d.getUTCMinutes() === +m[5] && d.getUTCSeconds() === +m[6] ? t : NaN;
}

export class Malformed extends Error {}

class Reader {
  constructor(bytes) { this.b = bytes; this.o = 0; }
  take(n) {
    if (this.o + n > this.b.length) throw new Malformed(`truncated at ${this.o}`);
    const out = this.b.subarray(this.o, this.o + n); this.o += n; return out;
  }
  u8() { return this.take(1)[0]; }
  u16() { const b = this.take(2); return (b[0] << 8) | b[1]; }
  u32() { const b = this.take(4); return ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]; }
  u64() { const b = this.take(8); return Number(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0)); }
  end() { if (this.o !== this.b.length) throw new Malformed(`${this.b.length - this.o} bytes left over`); }
}

const readId = (r, { optional }) => {
  const b = r.take(ID_LEN);
  if (equal(b, ZERO_ID)) { if (optional) return null; throw new Malformed('id missing'); }
  const s = Buffer.from(b).toString('latin1');
  if (!ID_PATTERN.test(s) || Number.isNaN(idTime(s))) throw new Malformed(`bad id ${JSON.stringify(s)}`);
  return s;
};

// ── The body's plaintext: u32 length, the document, zeros to the next multiple of 256 ─────────────────────────

export function padDocument(documentBytes, { total } = {}) {
  const n = 4 + documentBytes.length;
  total ??= Math.max(256, Math.ceil(n / 256) * 256);
  if (documentBytes.length > LIMITS.documentMax) throw new Error('document too large');
  const out = new Uint8Array(total);
  out.set(u32(documentBytes.length), 0);
  out.set(documentBytes, 4);
  return out;
}

// Refuses padding that is not zeros, or longer than the minimum.
export function unpadDocument(padded) {
  if (padded.length % 256 !== 0 || padded.length < 256) throw new Malformed('padding');
  const n = ((padded[0] << 24) >>> 0) + (padded[1] << 16) + (padded[2] << 8) + padded[3];
  if (4 + n > padded.length) throw new Malformed('length');
  if (padded.length !== Math.max(256, Math.ceil((4 + n) / 256) * 256)) throw new Malformed('padding longer than needed');
  if (padded.subarray(4 + n).some((x) => x !== 0)) throw new Malformed('padding is not zeros');
  return padded.subarray(4, 4 + n);
}

// ── Envelope ──────────────────────────────────────────────────────────────────────────────────────────────

// The low level: every field as given, in range or not, so that vectors can break one rule at a time.
// keys: the 1,168-byte blocks, concatenated; padded: the plaintext body, sealed under cek; L: the length field.
export function assemble({ magic = MAGIC, format = FORMAT, suite = 1, kind, state = 0, channel, id, about = null, from,
  to, files = [], keys, padded, cek, L, extra = new Uint8Array(0), signer, hedge }) {
  const header0 = concat(magic, u8(format), u8(suite), u8(kind), u8(state), channel, idBytes(id), idBytes(about), from,
    u8(to.length), ...to, u8(files.length), ...files.map((f) => concat(f.id, u64(f.size), u8(f.flags ?? (f.recording ? 1 : 0)))));
  const bodyLength = padded.length + 16;
  const header = concat(header0, keys, u32(L ?? bodyLength));
  const body = aesSeal(cek, new Uint8Array(12), header, padded);
  const signed = concat(header, body);
  const signature = sign(signer, LABELS.envelope, signed, { hedge });
  return { bytes: concat(signed, signature, extra), header, padded, body, signature };
}

// recipients: [{ kid, receivingPublicKey, eseed, aadKid? }]; files: [{ id (16 bytes), size, recording }].
export function sealEnvelope({ suite = 1, kind, state = 0, channel, id, about = null, sender, recipients, files = [],
  document, cek, hedge, padded }) {
  const wraps = recipients.map((r) => hpkeSeal(r.receivingPublicKey, ascii(INFO.cek),
    concat(channel, idBytes(id), r.aadKid ?? r.kid), cek, r.eseed));
  padded ??= padDocument(document);
  const out = assemble({ suite, kind: KIND[kind], state, channel, id, about, from: sender.kid,
    to: recipients.map((r) => r.kid), files, keys: concat(...wraps.map((w) => concat(w.enc, w.ct))), padded, cek,
    signer: sender, hedge });
  return { ...out, wraps };
}

export function parseEnvelope(bytes) {
  const r = new Reader(bytes);
  if (!equal(r.take(4), MAGIC)) throw new Malformed('magic');
  const format = r.u8();
  const suite = r.u8();
  if (format !== FORMAT) return { format, suite, unsupported: 'format' };
  if (suite !== 1) return { format, suite, unsupported: 'suite' };
  const kind = r.u8();
  const state = r.u8();
  const channel = r.take(16);
  const id = readId(r, { optional: false });
  const about = readId(r, { optional: true });
  const from = r.take(16);
  const nTo = r.u8();
  if (nTo < 1 || nTo > LIMITS.recipients) throw new Malformed('recipient count');
  const to = Array.from({ length: nTo }, () => r.take(16));
  const nFiles = r.u8();
  if (nFiles > LIMITS.files) throw new Malformed('file count');
  const files = Array.from({ length: nFiles }, () => {
    const fid = r.take(16); const size = r.u64(); const flags = r.u8();
    if (flags > 1) throw new Malformed('file flags');
    return { id: fid, size, recording: flags === 1 };
  });
  const keys = to.map(() => ({ enc: r.take(SIZES.enc), wrapped: r.take(48) }));
  const bodyLength = r.u32();
  const headerEnd = r.o;
  if (bodyLength > LIMITS.bodyMax) throw new Malformed('body too large');
  if (bodyLength < LIMITS.bodyMin || (bodyLength - 16) % 256 !== 0) throw new Malformed('body length');
  const body = r.take(bodyLength);
  const signature = r.take(SIZES.signature);
  r.end();
  if (!KIND_NAME[kind]) throw new Malformed('kind');
  const name = KIND_NAME[kind];
  // A receipt names its instruction; an instruction may name the one it follows; an entry's
  // thread and a presence travel only inside what is sealed.
  if (name === 'receipt' ? about === null : (name !== 'instruction' && about !== null)) throw new Malformed('about');
  if (name === 'receipt' ? !(state === 1 || state === 2) : state !== 0) throw new Malformed('state');
  if (name !== 'instruction' && nFiles !== 0) throw new Malformed('files on a kind that has none');
  const seen = new Set(to.map((k) => Buffer.from(k).toString('hex')));
  if (seen.size !== to.length) throw new Malformed('a recipient twice');
  const fseen = new Set(files.map((f) => Buffer.from(f.id).toString('hex')));
  if (fseen.size !== files.length) throw new Malformed('a file twice');
  return {
    format, suite, kind: name, state, channel, id, about, from, to, files, keys, bodyLength, body, signature,
    header: bytes.subarray(0, headerEnd), signed: bytes.subarray(0, headerEnd + bodyLength),
  };
}

// The id an answer names: the 21 bytes at offset 24 when they are there and have the id's form.
export function answerId(bytes) {
  if (bytes.length < 45) return null;
  const s = Buffer.from(bytes.subarray(24, 45)).toString('latin1');
  return ID_PATTERN.test(s) ? s : null;
}

// ── Pairing and sessions ──────────────────────────────────────────────────────────────────────────────────

export function channelRequest(host, hostReceiving, suite = 1) {
  const data = concat(u8(FORMAT), u8(suite), host.publicKey, hostReceiving.publicKey);
  return concat(data, sign(host, LABELS.channel, data));
}

export function parseChannelRequest(bytes) {
  const r = new Reader(bytes);
  const format = r.u8(); const suite = r.u8();
  if (format !== FORMAT) return { format, suite, unsupported: 'format' };
  if (suite !== 1) return { format, suite, unsupported: 'suite' };
  const out = { format, suite, hostSigning: r.take(SIZES.signingPublicKey), hostReceiving: r.take(SIZES.receivingPublicKey) };
  out.signed = bytes.subarray(0, r.o);
  out.signature = r.take(SIZES.signature);
  r.end();
  return out;
}

export const invitationId = (secret) => sha256(concat(ascii(INVITATION_ID_LABEL), u8(0), secret)).slice(0, 16);
export const cloudTag = (secret) => hmac(sha256, secret, ascii(TAG_LABEL)).slice(0, 16);

export function invitation({ host, hostReceiving, channel, secret, expires, role = ROLE.own, uses = 1, suite = 1,
  signer = host }) {
  const data = concat(u8(FORMAT), u8(suite), u8(role), u8(uses), channel, invitationId(secret), u64(expires),
    sha256(cloudTag(secret)), host.publicKey, hostReceiving.publicKey);
  return concat(data, sign(signer, LABELS.invitation, data));
}

export function parseInvitation(bytes) {
  const r = new Reader(bytes);
  const format = r.u8(); const suite = r.u8();
  if (format !== FORMAT) return { format, suite, unsupported: 'format' };
  if (suite !== 1) return { format, suite, unsupported: 'suite' };
  const out = { format, suite, role: r.u8(), uses: r.u8(), channel: r.take(16), id: r.take(16), expires: r.u64(),
    tagHash: r.take(32), hostSigning: r.take(SIZES.signingPublicKey), hostReceiving: r.take(SIZES.receivingPublicKey) };
  out.signed = bytes.subarray(0, r.o);
  out.signature = r.take(SIZES.signature);
  r.end();
  return out;
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
// Strict: upper case only, no padding, and the unused low bits of the last character zero.
export function unbase32(text) {
  let bits = 0, value = 0; const out = [];
  for (const c of text) {
    const v = B32.indexOf(c); if (v < 0) throw new Malformed('base32');
    value = ((value << 5) | v) & 0xffff; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) throw new Malformed('base32: unused bits not zero');
  return Uint8Array.from(out);
}

export const reference = ({ channel, hostKid, secret }) => 'WINK1-' + base32(concat(channel, hostKid, secret));
export function parseReference(text) {
  if (!text.startsWith('WINK1-') || text.length !== 6 + 77) throw new Malformed('reference');
  const b = unbase32(text.slice(6));
  if (b.length !== 48) throw new Malformed('reference');
  return { channel: b.subarray(0, 16), hostKid: b.subarray(16, 32), secret: b.subarray(32, 48) };
}

export const enrolProof = ({ secret, channel, invitation: inv, device, deviceReceiving }) =>
  hmac(sha256, secret, concat(ascii(PROOF_LABEL), u8(0), channel, inv, device.publicKey, deviceReceiving.publicKey));

// A device's label is padded to 64 bytes before it is sealed, so every sealed label is 1,200 bytes.
export const SEALED_LABEL = SIZES.enc + LIMITS.labelMax + 16;
export function padLabel(label) {
  const b = ascii(label);
  if (b.length > LIMITS.labelMax || b.includes(0)) throw new Error('a label of at most 64 bytes, without U+0000');
  const out = new Uint8Array(LIMITS.labelMax); out.set(b); return out;
}
export function unpadLabel(padded) {
  if (padded.length !== LIMITS.labelMax) throw new Malformed('label length');
  let n = padded.length; while (n > 0 && padded[n - 1] === 0) n--;
  return new TextDecoder('utf-8', { fatal: true }).decode(padded.subarray(0, n));
}

export function enrolment({ channel, secret, device, deviceReceiving, hostReceiving, label, labelBytes, labelEseed,
  suite = 1, tag, proof, signer = device }) {
  const inv = invitationId(secret);
  proof ??= enrolProof({ secret, channel, invitation: inv, device, deviceReceiving });
  tag ??= cloudTag(secret);
  const w = hpkeSeal(hostReceiving.publicKey, ascii(INFO.label), concat(channel, device.kid), labelBytes ?? padLabel(label ?? ''),
    labelEseed ?? new Uint8Array(64));
  const sealedLabel = concat(w.enc, w.ct);
  const data = concat(u8(FORMAT), u8(suite), channel, inv, tag, device.publicKey, deviceReceiving.publicKey, proof,
    sealedLabel);
  return { bytes: concat(data, sign(signer, LABELS.enrol, data)), proof, tag, invitationId: inv, sealedLabel };
}

export function parseEnrolment(bytes) {
  const r = new Reader(bytes);
  const format = r.u8(); const suite = r.u8();
  if (format !== FORMAT) return { format, suite, unsupported: 'format' };
  if (suite !== 1) return { format, suite, unsupported: 'suite' };
  const out = { format, suite, channel: r.take(16), invitation: r.take(16), tag: r.take(16),
    signing: r.take(SIZES.signingPublicKey), receiving: r.take(SIZES.receivingPublicKey), proof: r.take(32) };
  out.label = r.take(SEALED_LABEL);
  out.signed = bytes.subarray(0, r.o);
  out.signature = r.take(SIZES.signature);
  r.end();
  out.device = kid(out.signing);
  return out;
}

export function certificate({ host, channel, device, deviceReceiving, issued, role = ROLE.own, suite = 1, deviceKid,
  signer = host }) {
  const data = concat(u8(FORMAT), u8(suite), u8(role), channel, deviceKid ?? device.kid, u64(issued), device.publicKey,
    deviceReceiving.publicKey);
  return concat(data, sign(signer, LABELS.certificate, data));
}

export function parseCertificate(bytes) {
  const r = new Reader(bytes);
  const format = r.u8(); const suite = r.u8();
  if (format !== FORMAT) return { format, suite, unsupported: 'format' };
  if (suite !== 1) return { format, suite, unsupported: 'suite' };
  const out = { format, suite, role: r.u8(), channel: r.take(16), device: r.take(16), issued: r.u64(),
    signing: r.take(SIZES.signingPublicKey), receiving: r.take(SIZES.receivingPublicKey) };
  out.signed = bytes.subarray(0, r.o);
  out.signature = r.take(SIZES.signature);
  r.end();
  return out;
}

// The origin a party signs, from the cloud address it is configured with: the ASCII serialization of RFC 6454, section
// 6.2 (WHATWG URL's origin for http and https). Throws on an address that is not an absolute https URL, or http to a
// local host (localhost, 127.0.0.0/8, ::1), or, in a development build only, http to an address of the
// local network; or that carries a user name or password.
export const isLocalHost = (hostname) => hostname === 'localhost' || hostname === '[::1]'
  || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
// The local network: RFC 1918 (10/8, 172.16/12, 192.168/16), IPv4 link-local (169.254/16), IPv6 unique-local
// (fc00::/7) and names under .local (mDNS). Not 100.64/10, not IPv6 link-local (fe80::/10).
export function isLocalNetwork(hostname) {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (hostname.startsWith('[')) return /^\[f[cd][0-9a-f]{2}:/.test(hostname); // as WHATWG writes it: lower case, no leading zeros
  return hostname.endsWith('.local') && hostname.length > '.local'.length;
}
// One spelling per address, in both builds and for both schemes: the five rules of
// docs/SEALED-FORMAT.md#the-address-that-is-signed. Rules 1, 2 and 4 read the address as written, before any URL parser
// and with ASCII-only tests; rule 3 compares it with the host the parser gives, and rule 5 judges the address's 16
// bytes. WHATWG and Foundation do not rewrite the same spellings, so a spelling either would rewrite, or only one would
// take, is refused.
const ASCII = /^[\x00-\x7f]*$/;
const OCTET = '(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])';
function checkSpelling(address) {
  // 1. The text: no space, control character or backslash; `://` after the scheme; no user name or password.
  if (/[\x00-\x20\x7f\\]/.test(address)) throw new Malformed('a space, a control character or a backslash');
  const m = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(address);
  if (!m) throw new Malformed('not <scheme>://');
  if (m[1].includes('@')) throw new Malformed('a user name or password');
  const host = m[1].startsWith('[') ? m[1].slice(0, m[1].indexOf(']') + 1) : m[1].replace(/:[^:]*$/, '');
  // 2. The host as written: an IPv6 address in brackets of hexadecimal digits and colons only, each group one to four
  //    digits (Darwin's inet_pton takes more), or a name of ASCII
  //    letters, digits, `-`, `_` and `.` and characters outside ASCII; no trailing dot.
  if (host.startsWith('[') ? !/^\[[0-9A-Fa-f:]+\]$/.test(host) || host.slice(1, -1).split(':').some((g) => g.length > 4)
    : /[\x00-\x2c\x2f\x3a-\x40\x5b-\x5e\x60\x7b-\x7f]/.test(host)) {
    throw new Malformed('a character a host may not have');
  }
  if (host.endsWith('.')) throw new Malformed('a trailing dot');
  // 4. A host not in brackets whose last label is a number to a URL parser (ASCII digits, or 0x and hexadecimal
  //    digits) is an IPv4 address, and only four decimal numbers from 0 to 255 with no leading zeros may spell it.
  if (!host.startsWith('[')) {
    const last = host.slice(host.lastIndexOf('.') + 1);
    if ((/^[0-9]+$/.test(last) || /^0[xX][0-9A-Fa-f]*$/.test(last))
      && !new RegExp(`^${OCTET}(\\.${OCTET}){3}$`).test(host)) {
      throw new Malformed('an IPv4 address not written as four decimal numbers');
    }
  }
  return host;
}
// An IPv6 address of hexadecimal groups (no dotted part: rule 2) to its 16 bytes.
function ipv6Bytes(text) {
  const [head, tail] = text.includes('::') ? text.split('::') : [text, null];
  const h = head ? head.split(':') : []; const t = tail ? tail.split(':') : [];
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) throw new Malformed('an IPv6 address');
  const out = new Uint8Array(16);
  groups.forEach((g, i) => { const n = parseInt(g, 16); out[2 * i] = n >> 8; out[2 * i + 1] = n & 0xff; });
  return out;
}
export function canonicalOrigin(address, { development = false } = {}) {
  const written = checkSpelling(address);
  let u;
  try { u = new URL(address); } catch { throw new Malformed('not an absolute URL'); }
  // 3. A host written with characters outside ASCII is, lower-cased and label for label (split at the ASCII dot), the
  //    host the parser gives, except that a label written outside ASCII may be its xn-- A-label. So fullwidth
  //    letters and digits and ideographic full stops, which a parser maps to ASCII, are refused.
  if (!written.startsWith('[') && !ASCII.test(written)) {
    const w = written.toLowerCase().split('.'); const p = u.hostname.split('.');
    if (w.length !== p.length || w.some((x, i) => (ASCII.test(x) ? x !== p[i] : !p[i].startsWith('xn--')))) {
      throw new Malformed('a host the parser does not keep as written');
    }
  }
  // 5. No IPv4-mapped IPv6 address (::ffff:0:0/96), judged on the address's 16 bytes, however it was written.
  if (u.hostname.startsWith('[')) {
    const b = ipv6Bytes(u.hostname.slice(1, -1));
    if (b.subarray(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) throw new Malformed('an IPv4-mapped IPv6 address');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Malformed('not http or https');
  if (u.protocol === 'http:' && !isLocalHost(u.hostname) && !(development && isLocalNetwork(u.hostname))) {
    throw new Malformed(development ? 'http to a host neither local nor of the local network' : 'http to a host that is not local');
  }
  if (u.username || u.password) throw new Malformed('a user name or password');
  return u.origin;
}

export function sessionProof({ key, channel, origin, challenge, suite = 1, kidOverride, signer = key }) {
  const o = ascii(origin);
  if (o.length < 1 || o.length > LIMITS.originMax) throw new Error('origin');
  if (challenge.length < LIMITS.challengeMin || challenge.length > LIMITS.challengeMax) throw new Error('challenge');
  const data = concat(u8(FORMAT), u8(suite), channel, kidOverride ?? key.kid, u8(o.length), o, u8(challenge.length),
    challenge);
  return concat(data, sign(signer, LABELS.session, data));
}

export function parseSessionProof(bytes) {
  const r = new Reader(bytes);
  const format = r.u8(); const suite = r.u8();
  if (format !== FORMAT) return { format, suite, unsupported: 'format' };
  if (suite !== 1) return { format, suite, unsupported: 'suite' };
  const out = { format, suite, channel: r.take(16), key: r.take(16) };
  const no = r.u8();
  if (no < 1) throw new Malformed('origin length');
  out.origin = Buffer.from(r.take(no)).toString('latin1');
  const n = r.u8();
  if (n < LIMITS.challengeMin) throw new Malformed('challenge length');
  out.challenge = r.take(n);
  out.signed = bytes.subarray(0, r.o);
  out.signature = r.take(SIZES.signature);
  r.end();
  return out;
}
