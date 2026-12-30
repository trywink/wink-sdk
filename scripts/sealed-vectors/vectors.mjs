#!/usr/bin/env node
// The test vectors of docs/SEALED-FORMAT.md.
//
//   node vectors.mjs generate [--out <dir>]   writes the vector files (default: docs/vectors/sealed-1/)
//   node vectors.mjs check [--dir <dir>]      reads them back and checks them: against this tool's own code (noble),
//                                             against Node's OpenSSL and hpke-js (crosscheck.mjs), and each reader
//                                             vector through reader-check.mjs; then runs independent-check.mjs, which
//                                             reads every object again from the document's tables with code that shares
//                                             nothing with this tool.
//
// Everything is deterministic: the seeds and the randomness are testBytes(<label>), so a second run writes the
// same bytes.

import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from './suite1.mjs';
import * as F from './formats.mjs';
import { openAs, readInvitation, hostChecksEnrolment, taskLight, drawnConversation } from './reader-check.mjs';
import { crossCheck } from './crosscheck.mjs';
import { independentCheck } from './independent-check.mjs';
import { thawed } from './frozen.mjs';

const { hex, unhex, ascii, concat, testBytes } = S;
const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIR = resolve(here, '../../docs/vectors/sealed-1');

const T = (name, n = 32) => testBytes(`wink/sealed/1 test ${name}`, n);
const utf8 = (s) => new TextEncoder().encode(s);
const fromUtf8 = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b);
const ms = (iso) => Date.parse(iso);

// ── The parties ───────────────────────────────────────────────────────────────────────────────────────────

const PARTY_NAMES = ['host', 'phone', 'page', 'pending', 'revoked', 'stranger', 'newcomer'];

function parties() {
  const out = {};
  for (const name of PARTY_NAMES) {
    const seeds = { mldsa: T(`${name} ml-dsa-65`), ed25519: T(`${name} ed25519`), xwing: T(`${name} x-wing`) };
    out[name] = { name, seeds, signing: S.signingKey(seeds.mldsa, seeds.ed25519), receiving: S.receivingKey(seeds.xwing) };
  }
  return out;
}

const CHANNEL = T('channel', 16);

// Crafted keys, for the vectors of what is refused where a key enters and of Ed25519's edge cases.
const FIELD_P = (1n << 255n) - 19n;
const ED_IDENTITY = S.leBytes(1n); // the identity point: small order
const ED_ORDER8 = unhex('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05');
const X25519_ORDER8 = S.leBytes(S.X25519_LOW_ORDER[3]);
// A key whose Ed25519 half is the identity, with the half every message verifies under the cofactorless equation:
// R = the identity, S = 0. rEncoding lets R be written non-canonically.
function trivialEd25519(party, rEncoding = ED_IDENTITY) {
  const publicKey = concat(party.signing.publicKey.subarray(0, 1952), ED_IDENTITY);
  return { ...party.signing, publicKey, kid: S.kid(publicKey), ed25519Half: () => concat(rEncoding, new Uint8Array(32)) };
}
// The same party's signing key with another Ed25519 half (the signature's Ed25519 half then does not verify; these
// keys are refused before any signature is checked).
function withEd25519(party, edPublic) {
  const publicKey = concat(party.signing.publicKey.subarray(0, 1952), edPublic);
  return { ...party.signing, publicKey, kid: S.kid(publicKey) };
}
const edNotCanonical = () => S.leBytes(FIELD_P + 3n); // y = p + 3: decodes only if y is reduced first
const edNotTorsionFree = (party) => S.EdPoint.fromBytes(party.signing.publicKey.subarray(1952)).add(S.EdPoint.fromBytes(ED_ORDER8)).toBytes();
const withX25519 = (party, u) => ({ ...party.receiving, publicKey: concat(party.receiving.publicKey.subarray(0, 1184), u) });
function withBadModulus(party) {
  const publicKey = Uint8Array.from(party.receiving.publicKey);
  publicKey[0] = 0xff; publicKey[1] |= 0x0f; // the first 12-bit coefficient is 4095, not below q = 3329
  return { ...party.receiving, publicKey };
}
const OTHER_CHANNEL = T('other channel', 16);
const NOW = ms('2026-12-16T10:30:00Z');
const ORIGIN = 'https://cloud.example';
const PLATFORM_ORIGIN = 'https://cloud.platform.example'; // the same service at its platform's address
// A configured cloud address, and the origin a party signs for it (its ASCII bytes) in a release build and in
// a development build, or null when that build refuses the address. Written out, not computed: check()
// puts each through canonicalOrigin, and the independent check through its own reading.
const ORIGIN_TABLE = [
  ['already in its form', 'https://cloud.example', 'https://cloud.example'],
  ['an upper-case host', 'https://Cloud.EXAMPLE', 'https://cloud.example'],
  ['an upper-case scheme', 'HTTPS://cloud.example', 'https://cloud.example'],
  ['the default port written out', 'https://cloud.example:443', 'https://cloud.example'],
  ['a trailing slash', 'https://cloud.example/', 'https://cloud.example'],
  ['a path, a query and a fragment', 'https://cloud.example/v2/channels?x=1#y', 'https://cloud.example'],
  ['a port that is not the default', 'https://cloud.example:8443/', 'https://cloud.example:8443'],
  ['http with its default port', 'http://127.0.0.1:80/', 'http://127.0.0.1'],
  ['the local runtime', 'http://localhost:8787', 'http://localhost:8787'],
  ['http to another loopback address', 'http://127.0.0.2:8787/', 'http://127.0.0.2:8787'],
  ['an internationalized host, to its A-label', 'https://Bücher.example/', 'https://xn--bcher-kva.example'],
  ['an IPv6 literal, in RFC 5952\'s form', 'https://[2001:DB8:0:0::1]:443/', 'https://[2001:db8::1]'],
  ['the IPv6 loopback with a port', 'http://[::1]:8787', 'http://[::1]:8787'],
  ['https to an address of the local network', 'https://192.168.1.10:8443', 'https://192.168.1.10:8443'],
  ['http to 192.168/16: a development build only', 'http://192.168.1.10:8787', null, 'http://192.168.1.10:8787'],
  ['http to 10/8: a development build only', 'http://10.0.0.5:8787/', null, 'http://10.0.0.5:8787'],
  ['http to 172.16/12: a development build only', 'http://172.20.1.2:8787', null, 'http://172.20.1.2:8787'],
  ['http to IPv4 link-local: a development build only', 'http://169.254.10.20:8787', null, 'http://169.254.10.20:8787'],
  ['http to an IPv6 unique-local address: a development build only', 'http://[FD12:3456::1]:8787', null, 'http://[fd12:3456::1]:8787'],
  ['http to a .local name: a development build only', 'http://Studio.local:8787/', null, 'http://studio.local:8787'],
  ['no scheme', 'cloud.example', null],
  ['another scheme', 'wss://cloud.example', null],
  ['a user name and password', 'https://user:pass@cloud.example', null],
  ['http to Wink Cloud that is not local', 'http://cloud.example', null],
  ['http to 172.32.0.1, outside 172.16/12', 'http://172.32.0.1:8787', null],
  ['http to the shared address space 100.64/10', 'http://100.101.102.103:8787', null],
  ['http to an IPv6 link-local address', 'http://[fe80::1]:8787', null],
  // One spelling per address: what a URL parser would rewrite is refused in both builds, whatever the scheme.
  ['an IPv4 address as one decimal number', 'http://3232235786:8787', null],
  ['an IPv4 address in octal', 'http://0300.0250.1.10:8787', null],
  ['an IPv4 address in hexadecimal, over https too', 'https://0xC0A8010A', null],
  ['an IPv4 address of three numbers', 'http://192.168.266:8787', null],
  ['an IPv4 address with a leading zero', 'http://192.168.01.10:8787', null],
  ['an IPv4 address with a trailing dot', 'http://192.168.1.10.:8787', null],
  ['an IPv4 address percent-encoded', 'http://%31%39%32.168.1.10:8787', null],
  ['an IPv4 address in fullwidth digits', 'http://\uff11\uff19\uff12.\uff11\uff16\uff18.\uff11.\uff11\uff10:8787', null],
  ['the loopback in a short form', 'http://127.1:8787', null],
  ['an IPv4-mapped IPv6 address', 'http://[::ffff:192.168.1.10]:8787', null],
  ['a .local name with a trailing dot', 'http://studio.local.:8787', null],
  ['any name with a trailing dot, over https too', 'https://cloud.example./', null],
  ['0.0.0.0', 'http://0.0.0.0:8787', null],
  ['no slashes after the scheme', 'http:192.168.1.10:8787', null],
  ['one slash after the scheme', 'http:/192.168.1.10:8787', null],
  ['backslashes for the slashes', 'http:\\\\192.168.1.10:8787', null],
  ['spaces around the address', ' http://192.168.1.10:8787 ', null],
  // A row that only one rule refuses, for each rule of docs/SEALED-FORMAT.md#the-address-that-is-signed (the others
  // above are refused by more than one).
  ['a tab inside the host (rule 1 alone)', 'https://re\tlay.example', null],
  ['a backslash after the host (rule 1 alone)', 'https://cloud.example\\v2', null],
  ['no slashes after the scheme, over https (rule 1 alone)', 'https:cloud.example', null],
  ['a percent sign in a name (rule 2 alone)', 'https://rel%61y.example', null],
  ['fullwidth letters in a name (rule 3 alone)', 'https://\uff52\uff45\uff4c\uff41\uff59.example', null],
  ['an ideographic full stop in a .local name (rule 3 alone)', 'http://studio\u3002local:8787', null],
  ['an ideographic full stop after a label outside ASCII (rule 3\'s label count alone)', 'https://b\u00fccher\u3002example', null],
  ['ideographic full stops in an IPv4 address', 'http://192\u3002168\u30021\u300210:8787', null],
  ['fullwidth digits in one label of an IPv4 address', 'http://\uff11\uff19\uff12.168.1.10:8787', null],
  ['an IPv4-mapped IPv6 address, over https (rule 5 alone)', 'https://[::ffff:c0a8:10a]', null],
  ['a port with a sign', 'http://192.168.1.10:+80', null],
  ['an IPv6 address whose first 96 bits are zero: hexadecimal, never dotted', 'https://[::c0a8:10a]', 'https://[::c0a8:10a]'],
  ['the same address with its zero groups written out', 'https://[0:0:0:0:0:0:C0A8:010A]', 'https://[::c0a8:10a]'],
  ['an IPv6 address with a dotted part (rule 2 alone)', 'https://[::1.2.3.4]', null],
  ['an IPv4-mapped IPv6 address with a dotted part, over https', 'https://[::ffff:192.168.1.10]', null],
  ['an IPv4-mapped IPv6 address written in full (rule 5 alone, on its bytes)', 'https://[0:0:0:0:0:ffff:c0a8:10a]', null],
  ['a name outside ASCII whose last label is a number (rule 4)', 'https://b\u00fccher.10', null],
  ['a brace in a name (rule 2 alone)', 'https://re{lay.example', null],
  ['a double quote in a name (rule 2 alone)', 'https://re"lay.example', null],
  ['a backquote in a name (rule 2 alone)', 'https://re`lay.example', null],
  ['an internationalized host in upper case', 'https://B\u00dcCHER.Example', 'https://xn--bcher-kva.example'],
  ['an IPv4 address in hexadecimal with an upper-case X (rule 4)', 'https://0XC0A8010A', null],
  ['a last label of 0x alone (rule 4)', 'https://cloud.0x', null],
  ['an IPv6 group of five digits (rule 2)', 'https://[00001::1]', null],
].map(([name, address, origin, development = origin]) => ({ name, address, origin, development }));

// ── Generate ──────────────────────────────────────────────────────────────────────────────────────────────

function fileVectors() {
  const pattern = (n) => Uint8Array.from({ length: n }, (_, i) => i % 251);
  const specs = [
    { name: 'empty', size: 0 },
    { name: 'capture', size: 1000 },
    { name: 'two chunks', size: S.CHUNK + 1000 },
  ];
  return specs.map(({ name, size }) => {
    const key = T(`file ${name} key`);
    const plain = pattern(size);
    const sealed = S.sealFile(key, plain);
    return {
      name, key: hex(key), plaintext: 'byte i is i mod 251', plaintextSize: size,
      ciphertextSize: sealed.ciphertext.length, sha256: hex(sealed.sha256),
      chunks: sealed.chunks.map((c, i) => ({
        index: i, last: i === sealed.chunks.length - 1, nonce: hex(S.chunkNonce(i, i === sealed.chunks.length - 1)),
        size: c.length, head: hex(c.subarray(0, 32)), tail: hex(c.subarray(Math.max(0, c.length - 32))),
      })),
      ...(sealed.ciphertext.length <= 4096 ? { ciphertext: hex(sealed.ciphertext) } : {}),
      _id: T(`file ${name} id`, 16), _sealed: sealed,
    };
  });
}

const instructionDocument = (id, attachments = []) => JSON.stringify({
  protocol: 'wink/1', id, createdAt: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}Z`,
  kind: 'instruction', text: 'The badge is cut at the top; give it a little more room.', attachments,
  app: { bundleId: 'com.example.app', name: 'Example', version: '1.0', build: '42' },
});
// A correction, a cancellation or a message: an instruction that follows another.
const followUpDocument = (id, fields) => JSON.stringify({ protocol: 'wink/1', id,
  createdAt: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}Z`, ...fields });
const attachment = (f, id, name = 'capture.heic') => ({ name, contentType: 'image/heic', size: f.plaintextSize,
  file: { id: hex(id), key: f.key, sha256: f.sha256, size: f.ciphertextSize } });

// A thread entry of the agent's in the task of the envelope vectors.
const entryDocument = (id, kind, text) => ({ id, thread: '20261216T101500Z-3f2a',
  at: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}Z`,
  by: 'My agent', kind, text, ...(kind === 'step' ? { about: '20261216T101500Z-3f2a' } : {}) });

function envelopeSpecs(P, files) {
  const capture = files.find((f) => f.name === 'capture');
  return [
    { name: 'instruction from the phone, with a capture', kind: 'instruction', id: '20261216T101500Z-3f2a',
      sender: 'phone', recipients: ['host'], document: instructionDocument('20261216T101500Z-3f2a', [attachment(capture, capture._id)]),
      files: [{ id: capture._id, size: capture.ciphertextSize, recording: false }] },
    { name: 'receipt: received', kind: 'receipt', state: 1, id: '20261216T101502Z-0001',
      about: '20261216T101500Z-3f2a', sender: 'host', recipients: ['phone'],
      document: JSON.stringify({ id: '20261216T101500Z-3f2a', state: 'received', at: '2026-12-16T10:15:02Z', by: 'My agent' }) },
    { name: 'receipt: done', kind: 'receipt', state: 2, id: '20261216T102310Z-0002', about: '20261216T101500Z-3f2a',
      sender: 'host', recipients: ['phone'],
      document: JSON.stringify({ id: '20261216T101500Z-3f2a', state: 'done', at: '2026-12-16T10:23:10Z', by: 'My agent',
        reply: 'More room above the badge; the top inset is now 12 points.' }) },
    { name: 'cancellation from the phone, following its task', kind: 'instruction', id: '20261216T102500Z-c4c4',
      about: '20261216T101500Z-3f2a', sender: 'phone', recipients: ['host'],
      document: followUpDocument('20261216T102500Z-c4c4', { kind: 'cancellation', refersTo: '20261216T101500Z-3f2a',
        text: 'Leave it: the badge is fine as it is.' }) },
    { name: 'question to two devices', kind: 'entry', id: '20261216T101900Z-a1b2',
      sender: 'host', recipients: ['phone', 'page'],
      document: JSON.stringify({ id: '20261216T101900Z-a1b2', thread: '20261216T101500Z-3f2a', at: '2026-12-16T10:19:00Z',
        by: 'My agent', kind: 'question', text: '¿Qué significa «auto»?', options: ['Solo la primera vez', 'Siempre'],
        multiple: false }) },
    { name: 'presence: not attended', kind: 'presence', id: '20261216T101530Z-00aa', sender: 'host',
      recipients: ['phone', 'page'],
      document: JSON.stringify({ at: '2026-12-16T10:15:30Z', agent: 'My agent', attended: false,
        reason: 'Every agent of the channel is busy (8 of 8).', handles: { captures: true, recordings: true, voice: false } }) },
    // Several entries the agent said, in one envelope.
    { name: 'bundle: two steps and a note, to the phone', kind: 'entry', id: '20261216T102001Z-a1c0', sender: 'host',
      recipients: ['phone'], document: JSON.stringify({ entries: [
        entryDocument('20261216T102001Z-a1c0', 'step', 'Reading the badge\'s layout.'),
        entryDocument('20261216T102002Z-a1c1', 'step', 'Raising the top inset to 12 points.'),
        entryDocument('20261216T102002Z-a1c2', 'note', 'The same badge is on the settings screen; I left that one.')] }) },
  ];
}

// spec: { name, kind, state, id, about, sender, recipients: [names], files, document, channel, suite, padded, aadKid, signer }
function seal(P, spec, overrides = {}) {
  const s = { ...spec, ...overrides };
  const cek = T(`cek ${s.name}`);
  const recipients = s.recipients.map((r) => ({ name: r, kid: P[r].signing.kid,
    receivingPublicKey: P[r].receiving.publicKey, eseed: T(`eseed ${s.name} ${r}`, 64),
    ...(s.aadKid ? { aadKid: P[s.aadKid].signing.kid } : {}) }));
  const sender = s.signer ? { ...P[s.signer].signing, kid: P[s.sender].signing.kid } : P[s.sender].signing;
  const out = F.sealEnvelope({ kind: s.kind, state: s.state ?? 0, channel: s.channel ?? CHANNEL, id: s.id,
    about: s.about ?? null, sender, recipients, files: s.files ?? [], document: utf8(s.document),
    cek, suite: s.suite ?? 1, padded: s.padded });
  return { s, cek, recipients, out };
}

// ML-DSA-65's hint h is the last ω + k = 55 + 6 bytes; FIPS 204's HintBitUnpack refuses non-zero padding and indices
// out of order. One vector of each, on the phone's deterministic signature.
function mldsaHintVectors(sig, data) {
  const OMEGA = 55, K = 6, hOff = 3309 - (OMEGA + K);
  const h = sig.subarray(hOff, 3309);
  const out = [];
  const base = { signer: 'phone', label: F.LABELS.envelope, data: hex(data), valid: false };
  const used = h[OMEGA + K - 1];
  if (used < OMEGA) {
    const b = Uint8Array.from(sig); b[hOff + OMEGA - 1] = 1;
    out.push({ ...base, name: `S12: ML-DSA-65 hint padding byte set (${used} of 55 hints used)`, signature: hex(b) });
  }
  let prev = 0;
  for (let i = 0; i < K; i++) {
    const end = h[OMEGA + i];
    if (end - prev >= 2) {
      const b = Uint8Array.from(sig); const a = hOff + prev; [b[a], b[a + 1]] = [b[a + 1], b[a]];
      out.push({ ...base, name: `S13: two hint indices of polynomial ${i} swapped`, signature: hex(b) });
      break;
    }
    prev = end;
  }
  if (out.length !== 2) throw new Error('the signature has no room for S12 or S13');
  return out;
}

function generate(dir) {
  const P = parties();
  const files = fileVectors();
  const meta = (file) => ({ protocol: 'wink/sealed/1', suite: 1, file,
    generator: 'scripts/sealed-vectors: node vectors.mjs generate' });

  const keys = { ...meta('keys'), channel: hex(CHANNEL), vectors: PARTY_NAMES.map((n) => ({
    name: n, mldsaSeed: hex(P[n].seeds.mldsa), ed25519Seed: hex(P[n].seeds.ed25519),
    signingPublicKey: hex(P[n].signing.publicKey), kid: hex(P[n].signing.kid),
    xwingSeed: hex(P[n].seeds.xwing), receivingPublicKey: hex(P[n].receiving.publicKey) })) };

  // Primitives: the hybrid signature on its own, and one HPKE wrap with every intermediate value.
  const data = utf8('A task for the agent.');
  const sigDet = S.sign(P.phone.signing, F.LABELS.envelope, data);
  const sigHedged = S.sign(P.phone.signing, F.LABELS.envelope, data, { hedge: T('hedge', 32) });
  const flip = (b, i) => { const c = Uint8Array.from(b); c[i] ^= 1; return c; };
  // The same Ed25519 half with S + L in place of S: accepted by a lax verifier, refused in suite 1.
  const sPlusL = Uint8Array.from(sigDet);
  sPlusL.set(S.leBytes(S.leNumber(sigDet.subarray(3309 + 32)) + S.ED_L), 3309 + 32);
  const signatures = [
    { name: 'deterministic', signer: 'phone', label: F.LABELS.envelope, data: hex(data),
      message: hex(S.signedMessage(F.LABELS.envelope, data)), signature: hex(sigDet), valid: true },
    { name: 'hedged (ML-DSA-65 with rnd = testBytes(hedge)); verifies the same', signer: 'phone',
      label: F.LABELS.envelope, data: hex(data), signature: hex(sigHedged), valid: true },
    { name: 'ML-DSA-65 half changed', signer: 'phone', label: F.LABELS.envelope, data: hex(data),
      signature: hex(flip(sigDet, 100)), valid: false },
    { name: 'Ed25519 half changed', signer: 'phone', label: F.LABELS.envelope, data: hex(data),
      signature: hex(flip(sigDet, 3309 + 10)), valid: false },
    { name: 'S11: Ed25519 S not reduced (S + L)', signer: 'phone', label: F.LABELS.envelope, data: hex(data),
      signature: hex(sPlusL), valid: false },
    ...mldsaHintVectors(sigDet, data),
    { name: 'S14: Ed25519 key of small order (the identity), Ed25519 half = identity ‖ 0, ML-DSA-65 half valid',
      signer: 'phone', signingPublicKey: hex(trivialEd25519(P.phone).publicKey), label: F.LABELS.envelope, data: hex(data),
      signature: hex(S.sign(trivialEd25519(P.phone), F.LABELS.envelope, data)), valid: false },
    { name: 'S15: as S14, R written non-canonically (y = p + 1)', signer: 'phone',
      signingPublicKey: hex(trivialEd25519(P.phone).publicKey), label: F.LABELS.envelope, data: hex(data),
      signature: hex(S.sign(trivialEd25519(P.phone, S.leBytes(FIELD_P + 1n)), F.LABELS.envelope, data)), valid: false },
    { name: 'a context over 255 bytes: refused, not an error', signer: 'phone', label: hex(new Uint8Array(256)),
      labelHex: true, data: hex(data), signature: hex(sigDet), valid: false },
    { name: 'another label', signer: 'phone', label: F.LABELS.session, data: hex(data),
      signature: hex(sigDet), valid: false },
  ];
  const wrapInfo = ascii(F.INFO.cek);
  const wrapAad = concat(CHANNEL, ascii('20261216T101500Z-3f2a'), P.host.signing.kid);
  const wrapCek = T('cek instruction from the phone, with a capture');
  const w = S.hpkeSeal(P.host.receiving.publicKey, wrapInfo, wrapAad, wrapCek, T('eseed instruction from the phone, with a capture host', 64));
  const hpke = [{ name: 'the instruction\'s key, wrapped for the host', recipient: 'host', kem: '0x647a', kdf: '0x0001',
    aead: '0x0002', mode: '0x00', info: hex(wrapInfo), aad: hex(wrapAad), plaintext: hex(wrapCek),
    eseed: hex(T('eseed instruction from the phone, with a capture host', 64)), enc: hex(w.enc),
    sharedSecret: hex(w.sharedSecret), key: hex(w.key), baseNonce: hex(w.baseNonce), ct: hex(w.ct) }];
  // A ct_X of low order, sealed with ss_X = 0: X-Wing draft-11, section 5.5, alone would open each; suite 1
  // refuses them.
  const mseed = T('low order mseed');
  const goodX = S.x25519.getPublicKey(T('low order x25519 secret'));
  const crafted = (ctX, ssX) => S.hpkeSealCraftedX(P.host.receiving.publicKey, wrapInfo, wrapAad, wrapCek, mseed, ctX, ssX);
  const hpkeRefusals = [
    { name: 'K0: built by hand with an ordinary ct_X (shows the builder is X-Wing); opens', ...(() => {
      const c = crafted(goodX, S.x25519.getSharedSecret(T('low order x25519 secret'), P.host.receiving.publicKey.subarray(1184)));
      return { enc: hex(c.enc), ct: hex(c.ct) }; })(), valid: true },
    ...Object.entries({ 'u = 0': 0n, 'u = 1': 1n, 'u of order 8 (a)': S.X25519_LOW_ORDER[3], 'u of order 8 (b)': S.X25519_LOW_ORDER[4],
      'u = p - 1': FIELD_P - 1n, 'u = p (0, not reduced)': FIELD_P }).map(([n, u]) => {
      const c = crafted(S.leBytes(u), new Uint8Array(32));
      return { name: `K4: ct_X of low order, ${n}, sealed with ss_X = 0`, enc: hex(c.enc), ct: hex(c.ct), valid: false };
    }),
  ].map((x) => ({ recipient: 'host', info: hex(wrapInfo), aad: hex(wrapAad), plaintext: hex(wrapCek), ...x }));
  const sealRefusals = [
    { name: 'the host\'s key with its X25519 half = 0', receivingPublicKey: hex(withX25519(P.host, new Uint8Array(32)).publicKey) },
    { name: 'the host\'s key with its X25519 half of order 8', receivingPublicKey: hex(withX25519(P.host, X25519_ORDER8).publicKey) },
    { name: 'the host\'s key with an ML-KEM-768 coefficient of 4095', receivingPublicKey: hex(withBadModulus(P.host).publicKey) },
  ].map((x) => ({ ...x, valid: false }));
  const primitives = { ...meta('primitives'), signatures, hpke, hpkeRefusals, sealRefusals };

  const sealed = envelopeSpecs(P, files).map((spec) => seal(P, spec));
  const envelopes = { ...meta('envelopes'), channel: hex(CHANNEL), vectors: sealed.map(({ s, cek, recipients, out }) => ({
    name: s.name, kind: s.kind, state: s.state ?? 0, id: s.id, about: s.about ?? null, sender: s.sender,
    files: (s.files ?? []).map((f) => ({ id: hex(f.id), size: f.size, recording: f.recording })),
    recipients: recipients.map((r, i) => ({ name: r.name, kid: hex(r.kid), eseed: hex(r.eseed),
      enc: hex(out.wraps[i].enc), wrapped: hex(out.wraps[i].ct) })),
    document: s.document, cek: hex(cek), padded: hex(out.padded), header: hex(out.header), body: hex(out.body),
    signature: hex(out.signature), envelope: hex(out.bytes) })) };

  const filesOut = { ...meta('files'), chunk: S.CHUNK, vectors: files.map(({ _id, _sealed, ...f }) => ({ ...f, id: hex(_id) })) };

  // Pairing and sessions.
  const secret = T('invitation secret', 16);
  const expires = ms('2026-12-17T10:00:00Z');
  const inv = F.invitation({ host: P.host.signing, hostReceiving: P.host.receiving, channel: CHANNEL, secret, expires });
  const ref = F.reference({ channel: CHANNEL, hostKid: P.host.signing.kid, secret });
  const enr = F.enrolment({ channel: CHANNEL, secret, device: P.page.signing, deviceReceiving: P.page.receiving,
    hostReceiving: P.host.receiving, label: 'Chrome on the Mac · localhost:5173', labelEseed: T('label eseed', 64) });
  const issued = ms('2026-12-16T10:05:00Z');
  const cert = F.certificate({ host: P.host.signing, channel: CHANNEL, device: P.page.signing,
    deviceReceiving: P.page.receiving, issued });
  const challenge = T('challenge', 32);
  const pairing = { ...meta('pairing'), channel: hex(CHANNEL), vectors: [
    { name: 'channel request', signer: 'host', bytes: hex(F.channelRequest(P.host.signing, P.host.receiving)) },
    { name: 'invitation', signer: 'host', secret: hex(secret), invitationId: hex(F.invitationId(secret)),
      tag: hex(F.cloudTag(secret)), tagHash: hex(S.sha256(F.cloudTag(secret))),
      role: 1, uses: 1, expires, bytes: hex(inv), reference: ref },
    { name: 'enrolment', signer: 'page', invitationId: hex(enr.invitationId), tag: hex(enr.tag), proof: hex(enr.proof),
      label: 'Chrome on the Mac · localhost:5173', labelPadded: hex(F.padLabel('Chrome on the Mac · localhost:5173')),
      labelEseed: hex(T('label eseed', 64)),
      sealedLabel: hex(enr.sealedLabel), bytes: hex(enr.bytes) },
    { name: 'certificate', signer: 'host', device: 'page', role: 1, issued, bytes: hex(cert) },
    { name: 'session proof', signer: 'phone', origin: ORIGIN, challenge: hex(challenge),
      bytes: hex(F.sessionProof({ key: P.phone.signing, channel: CHANNEL, origin: ORIGIN, challenge })) },
  ], origins: ORIGIN_TABLE };

  const refusals = { ...meta('refusals'), ...cloudVectors(P, files, sealed) };
  const readers = { ...meta('readers'), ...readerVectors(P, files, sealed) };

  mkdirSync(dir, { recursive: true });
  const all = { keys, primitives, envelopes, files: filesOut, pairing, refusals, readers };
  for (const [name, value] of Object.entries(all)) {
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(value, null, 1) + '\n');
  }
  return Object.keys(all);
}

// A long run of zeros at the end is written as a count, not as bytes: the value is the hex, then that many zeros.
function packed(bytes) {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  const zeros = bytes.length - end > 4096 ? bytes.length - end : 0;
  return { body: hex(bytes.subarray(0, bytes.length - zeros)), ...(zeros ? { zeros } : {}) };
}

// ── Wink Cloud's vectors: a channel as Wink Cloud holds it, and requests it must answer ─────────────────────

function cloudVectors(P, files, sealed) {
  const capture = files.find((f) => f.name === 'capture');
  const byName = (n) => sealed.find((x) => x.s.name === n);
  const instruction = byName('instruction from the phone, with a capture');
  const receipt = byName('receipt: received');
  const entry = byName('question to two devices');
  const presence = byName('presence: not attended');
  const recFile = T('file recording id', 16);
  const earlierFile = T('file earlier id', 16);
  const pageFile = T('file of the page id', 16);
  const namedFile = T('file named id', 16);
  const EARLIER = '20261216T090000Z-beef';
  const earlier = seal(P, { ...instruction.s, name: 'earlier', id: EARLIER, document: instructionDocument(EARLIER),
    files: [{ id: earlierFile, size: 3000, recording: false }] });
  const sha = (b) => hex(S.sha256(b));
  const filler = (i, state, sender = 'phone') => ({ id: `20261216T08${String(i).padStart(2, '0')}00Z-00${String(i).padStart(2, '0')}`,
    sender, kind: 'instruction', state, sha256: sha(T(`filler ${i}`)), files: [] });

  // Pairing state Wink Cloud holds: one invitation, three challenges.
  const secret = T('cloud invitation secret', 16);
  const invId = F.invitationId(secret);
  const challenge = (n) => T(`cloud challenge ${n}`, 32);

  const state = {
    channel: hex(CHANNEL), now: NOW, origins: [ORIGIN, PLATFORM_ORIGIN], host: 'host', active: true,
    limits: { open: F.LIMITS.open, followUps: F.LIMITS.followUps, devices: 50, fileMax: 12_000_000, keep: F.PLAN_KEEP.paid },
    caps: {},
    devices: [{ name: 'phone', state: 'enrolled' }, { name: 'page', state: 'enrolled' },
      { name: 'pending', state: 'pending' }, { name: 'revoked', state: 'revoked' }],
    files: [
      { id: hex(capture._id), sender: 'phone', size: capture.ciphertextSize, complete: true, recording: false, namedBy: null },
      { id: hex(T('file incomplete id', 16)), sender: 'phone', size: 5000, complete: false, recording: false, namedBy: null },
      { id: hex(recFile), sender: 'phone', size: 20000, complete: true, recording: true, namedBy: null },
      { id: hex(earlierFile), sender: 'phone', size: 3000, complete: true, recording: false, namedBy: EARLIER },
      { id: hex(pageFile), sender: 'page', size: 3000, complete: true, recording: false, namedBy: null },
      { id: hex(namedFile), sender: 'phone', size: 3000, complete: true, recording: false, namedBy: '20261216T080000Z-0000' },
    ],
    envelopes: [
      { id: EARLIER, sender: 'phone', kind: 'instruction', state: 'waiting', sha256: sha(earlier.out.bytes), files: [hex(earlierFile)],
        n: 5, expires: ms('2026-12-23T09:10:00Z') },
      { ...filler(0, 'finished'), files: [hex(namedFile)] },
    ],
    invitations: [{ id: hex(invId), expires: NOW + 3600 * 1000, used: false, tagHash: hex(S.sha256(F.cloudTag(secret))) }],
    challenges: [
      { challenge: hex(challenge(1)), issued: NOW - 30 * 1000, used: false },
      { challenge: hex(challenge(2)), issued: NOW - 30 * 1000, used: true },
      { challenge: hex(challenge(3)), issued: NOW - 3 * 60 * 1000, used: false },
    ],
  };

  const mutate = (bytes, fn) => { const c = Uint8Array.from(bytes); fn(c); return c; };
  const plain = (spec) => ({ ...spec, files: [] });
  const ins = (name, over) => seal(P, { ...instruction.s, name, ...over }).out.bytes;
  const keysOf = (x) => concat(...x.out.wraps.map((wr) => concat(wr.enc, wr.ct)));
  const insKeys = keysOf(instruction);
  // An instruction from the phone, assembled field by field, to break one layout rule at a time.
  const raw = (name, over = {}) => F.assemble({ kind: 1, channel: CHANNEL, id: '20261216T102000Z-0bad', from: P.phone.signing.kid,
    to: [P.host.signing.kid], files: [], keys: insKeys, padded: F.padDocument(utf8(instructionDocument('20261216T102000Z-0bad'))),
    cek: T(`cek ${name}`), signer: P.phone.signing, ...over }).bytes;
  const fileEntry = (i) => ({ id: T(`file many ${i}`, 16), size: 100, recording: false });

  const v = [];
  const add = (group, name, request, x, expect) => v.push({ group, name, ...request, ...(x.state ? { state: x.state } : {}),
    ...(x.bytes ? packed(x.bytes) : {}), ...(x.json ? { json: x.json } : {}), expect });
  const post = (name, session, bytes, expect, st) => add('POST /envelopes', name, { request: 'POST /envelopes', session },
    { bytes, state: st }, expect);
  const ok = instruction.out.bytes;

  // POST /envelopes, in the order of the checks. The number a name begins with is the place of its check in the list of
  // docs/SEALED-FORMAT.md#what-wink-cloud-checks.
  // `expires` is the earlier of the plan's time after arrival and the id's time plus the window (7 days 10 minutes).
  const freshId = '20261216T102500Z-3f2a';
  const freshTask = (name, over = {}) => ins(name, { id: freshId,
    document: instruction.s.document.replace(instruction.s.id, freshId), ...over });
  const fresh = freshTask('fresh');
  const tooOld = { status: 422, error: 'id_too_old' };
  post('14: paid task with only 6 days 23 hours 55 minutes left', 'phone', ok, tooOld);
  for (const [plan, keep] of Object.entries(F.PLAN_KEEP)) {
    const expires = ms('2026-12-23T10:25:00Z');
    const limits = { ...state.limits, keep };
    post(`14: ${plan} task at the retention boundary`, 'phone', ok, { status: 201, expires }, { limits, now: expires - keep });
    post(`14: ${plan} task one millisecond short`, 'phone', ok, tooOld, { limits, now: expires - keep + 1 });
  }
  post('accepted: receipt', 'host', receipt.out.bytes, { status: 201, expires: ms('2026-12-23T10:25:02Z') });
  // One envelope of the host's goes to one installation; the format still has room for more.
  post('10: an entry to two devices', 'host', entry.out.bytes, { status: 400, error: 'bad_recipient' });
  post('10: a presence to two devices', 'host', presence.out.bytes, { status: 400, error: 'bad_recipient' });
  post('accepted on the free plan: expires 24 hours after it arrived', 'phone', ok, { status: 201, expires: ms('2026-12-17T10:30:00Z') },
    { limits: { ...state.limits, keep: F.PLAN_KEEP.free } });
  post('repeat of an envelope Wink Cloud has: same answer, its number and expires included, nothing new', 'phone', earlier.out.bytes,
    { status: 200, n: 5, expires: ms('2026-12-23T09:10:00Z'), counted: true });
  post('1: no session', null, ok, { status: 401, error: 'unauthorized' });
  post('1: a token of another channel', { key: 'phone', channel: 'other' }, ok, { status: 401, error: 'unauthorized' });
  post('2: a revoked device', 'revoked', ins('r', { files: [], sender: 'revoked' }), { status: 403, error: 'revoked' });
  post('2: a device the host has not signed in', 'pending', ins('p', { files: [], sender: 'pending' }), { status: 403, error: 'not_enrolled' });
  post('2: an account that is not active', 'phone', fresh, { status: 403, error: 'inactive' }, { active: false });
  post('3: over the size of an envelope', 'phone', concat(ok, new Uint8Array(F.LIMITS.envelopeMax + 1 - ok.length)), { status: 413, error: 'too_large' });
  const bodyAt = instruction.out.header.length - 4;
  const bigBody = concat(ok.subarray(0, bodyAt), S.u32(65536 + 256 + 16), new Uint8Array(65536 + 256 + 16), new Uint8Array(S.SIZES.signature));
  post('6: a body over 64 KiB (L = 65808)', 'phone', bigBody, { status: 413, error: 'too_large' });
  post('4: not an envelope (magic)', 'phone', mutate(ok, (c) => { c[0] = 0x57; }), { status: 400, error: 'malformed' });
  post('4: format 2', 'phone', mutate(ok, (c) => { c[4] = 2; }), { status: 400, error: 'unsupported_format' });
  post('5: suite 2', 'phone', mutate(ok, (c) => { c[5] = 2; }), { status: 400, error: 'unsupported_suite' });
  post('5: suite 0', 'phone', raw('s0', { suite: 0 }), { status: 400, error: 'unsupported_suite' });
  post('5: suite 255', 'phone', raw('s255', { suite: 255 }), { status: 400, error: 'unsupported_suite' });
  const malformed = { status: 400, error: 'malformed' };
  post('6: truncated', 'phone', ok.subarray(0, ok.length - 1), malformed);
  post('6: a byte after the signature', 'phone', raw('extra', { extra: new Uint8Array(1) }), malformed);
  post('6: kind 0', 'phone', raw('k0', { kind: 0 }), malformed);
  post('6: kind 5', 'phone', raw('k5', { kind: 5 }), malformed);
  post('6: no recipient', 'phone', raw('r0', { to: [], keys: new Uint8Array(0) }), malformed);
  post('6: 33 recipients', 'phone', raw('r33', { to: Array.from({ length: 33 }, (_, i) => T(`kid ${i}`, 16)),
    keys: concat(...Array.from({ length: 33 }, () => insKeys)) }), malformed);
  post('6: 33 files', 'phone', raw('f33', { files: Array.from({ length: 33 }, (_, i) => fileEntry(i)) }), malformed);
  post('6: a file on a receipt', 'host', F.assemble({ kind: 2, state: 1, channel: CHANNEL, id: '20261216T102000Z-0bad',
    about: '20261216T101500Z-3f2a', from: P.host.signing.kid, to: [P.phone.signing.kid], files: [fileEntry(0)], keys: insKeys,
    padded: F.padDocument(utf8('{}')), cek: T('cek fr'), signer: P.host.signing }).bytes, malformed);
  post('6: an instruction with a state', 'phone', raw('st1', { state: 1 }), malformed);
  post('6: a receipt with state 3', 'host', F.assemble({ kind: 2, state: 3, channel: CHANNEL, id: '20261216T102000Z-0bad',
    about: '20261216T101500Z-3f2a', from: P.host.signing.kid, to: [P.phone.signing.kid], keys: insKeys,
    padded: F.padDocument(utf8('{}')), cek: T('cek st3'), signer: P.host.signing }).bytes, malformed);
  post('6: an entry with an about (its thread travels inside only)', 'host', F.assemble({ kind: 3, channel: CHANNEL,
    id: '20261216T102000Z-0bad', about: '20261216T101500Z-3f2a', from: P.host.signing.kid, to: [P.phone.signing.kid], keys: insKeys,
    padded: F.padDocument(utf8('{}')), cek: T('cek ea'), signer: P.host.signing }).bytes, malformed);
  post('6: an instruction whose about is not an id', 'phone', raw('ab', { about: '20261332T101500Z-3f2a' }), malformed);
  post('6: a presence with an about', 'host', F.assemble({ kind: 4, channel: CHANNEL, id: '20261216T102000Z-0bad',
    about: '20261216T101500Z-3f2a', from: P.host.signing.kid, to: [P.phone.signing.kid], keys: insKeys,
    padded: F.padDocument(utf8('{}')), cek: T('cek pa'), signer: P.host.signing }).bytes, malformed);
  post('6: a receipt with no about', 'host', F.assemble({ kind: 2, state: 1, channel: CHANNEL, id: '20261216T102000Z-0bad',
    from: P.host.signing.kid, to: [P.phone.signing.kid], keys: insKeys, padded: F.padDocument(utf8('{}')), cek: T('cek na'),
    signer: P.host.signing }).bytes, malformed);
  post('6: an id of zeros', 'phone', raw('z', { id: null }), malformed);
  post('6: an id in upper-case hex', 'phone', raw('uc', { id: '20261216T102000Z-0BAD' }), malformed);
  post('6: an id that is not a date', 'phone', raw('nd', { id: '20261332T102000Z-0bad' }), malformed);
  post('6: a recipient twice', 'phone', raw('rr', { to: [P.host.signing.kid, P.host.signing.kid], keys: concat(insKeys, insKeys) }), malformed);
  post('6: a file twice', 'phone', raw('ff', { files: [fileEntry(0), fileEntry(0)] }), malformed);
  post('6: file flags 2', 'phone', raw('fl', { files: [{ ...fileEntry(0), flags: 2 }] }), malformed);
  post('6: L not 16 more than a multiple of 256 (L = 273)', 'phone', raw('l273', { L: 273 }), malformed);
  post('6: L under 272 (L = 16)', 'phone', raw('l16', { L: 16 }), malformed);
  post('7: another channel', 'phone', ins('c', { channel: OTHER_CHANNEL }), { status: 400, error: 'wrong_channel' });
  post('8: sent as another device', 'page', ok, { status: 403, error: 'wrong_sender' });
  post('9: a device sending a receipt', 'phone', seal(P, { ...receipt.s, name: 'k', sender: 'phone', recipients: ['host'] }).out.bytes, { status: 403, error: 'kind_not_allowed' });
  post('9: the host sending an instruction', 'host', seal(P, { ...plain(instruction.s), name: 'hi', sender: 'host', recipients: ['phone'] }).out.bytes, { status: 403, error: 'kind_not_allowed' });
  post('10: a device writing to another device', 'phone', ins('d', { recipients: ['page'] }), { status: 400, error: 'bad_recipient' });
  post('10: a device naming the host and another device', 'phone', ins('d2', { recipients: ['host', 'page'] }), { status: 400, error: 'bad_recipient' });
  post('10: the host writing to a device not signed in', 'host', seal(P, { ...entry.s, name: 'h', recipients: ['phone', 'pending'] }).out.bytes, { status: 400, error: 'bad_recipient' });
  post('10: the host writing to a revoked device', 'host', seal(P, { ...entry.s, name: 'hr', recipients: ['phone', 'revoked'] }).out.bytes, { status: 400, error: 'bad_recipient' });
  post('10: the host writing to a stranger', 'host', seal(P, { ...entry.s, name: 'hs', recipients: ['stranger'] }).out.bytes, { status: 400, error: 'bad_recipient' });
  const sigBad = { status: 400, error: 'bad_signature' };
  post('11: header changed: the id', 'phone', mutate(ok, (c) => { c[8 + 16 + 20] = 0x62; }), sigBad);
  post('11: header changed: a file\'s size', 'phone', mutate(ok, (c) => { c[83 + 16 + 1 + 16 + 7] ^= 1; }), sigBad);
  post('11: body changed', 'phone', mutate(ok, (c) => { c[bodyAt + 4 + 5] ^= 1; }), sigBad);
  post('11: ML-DSA-65 half of the signature changed', 'phone', mutate(ok, (c) => { c[c.length - S.SIZES.signature + 7] ^= 1; }), sigBad);
  post('11: Ed25519 half of the signature changed', 'phone', mutate(ok, (c) => { c[c.length - 7] ^= 1; }), sigBad);
  post('11: signed by a key the host did not sign in, under a device\'s id', 'phone', ins('s', { signer: 'stranger' }), sigBad);
  post('12: an id older than the window', 'phone', ok, { status: 400, error: 'bad_time' }, { now: ms('2026-12-23T10:25:01Z') });
  post('14: a task at the old edge of the freshness window', 'phone', ok, tooOld, { now: ms('2026-12-23T10:25:00Z') });
  post('12: an id 6 minutes ahead (a device 6 minutes fast): accepted', 'phone', ok,
    { status: 201, expires: ms('2026-12-23T10:09:00Z') }, { now: ms('2026-12-16T10:09:00Z') });
  post('12: an id further ahead than the allowance', 'phone', ins('fut', { id: '20261216T104001Z-0fff', files: [],
    document: instructionDocument('20261216T104001Z-0fff') }), { status: 400, error: 'bad_time' });
  post('12: an id the channel has, other bytes', 'phone', ins('i', { id: EARLIER, files: [], document: instructionDocument(EARLIER) }), { status: 409, error: 'id_taken' });
  post('12: an id another sender holds', 'page', ins('ip', { sender: 'page', id: EARLIER, files: [], document: instructionDocument(EARLIER) }), { status: 409, error: 'id_taken' });
  const badFile = { status: 400, error: 'bad_file' };
  post('13: a file Wink Cloud does not have', 'phone', ins('f1', { files: [{ id: T('nope', 16), size: 10, recording: false }] }), badFile);
  post('13: a file of another size', 'phone', ins('f2', { files: [{ id: capture._id, size: capture.ciphertextSize + 1, recording: false }] }), badFile);
  post('13: a file not yet complete', 'phone', ins('f3', { files: [{ id: T('file incomplete id', 16), size: 5000, recording: false }] }), badFile);
  post('13: a recording not marked as one', 'phone', ins('f4', { files: [{ id: recFile, size: 20000, recording: false }] }), badFile);
  post('13: marked as a recording, uploaded as none', 'phone', ins('f5', { files: [{ id: capture._id, size: capture.ciphertextSize, recording: true }] }), badFile);
  post('13: a file another device uploaded', 'phone', ins('f6', { files: [{ id: pageFile, size: 3000, recording: false }] }), badFile);
  post('13: a file another envelope names', 'phone', ins('f7', { files: [{ id: earlierFile, size: 3000, recording: false }] }), badFile);
  const dayOpens = ms('2026-12-17T00:00:00Z');
  const monthOpens = ms('2027-01-01T00:00:00Z');
  const open19 = [...Array.from({ length: 19 }, (_, i) => filler(i + 1, ['waiting', 'delivered', 'received'][i % 3])),
    ...Array.from({ length: 5 }, (_, i) => filler(30 + i, 'finished')), filler(40, 'waiting', 'page')];
  post('14: 19 open (waiting, delivered, received), 5 finished, 1 of another device: accepted', 'phone', fresh, { status: 201 },
    { envelopes: open19 });
  post('14: 20 open: too many open', 'phone', ok, { status: 429, error: 'too_many_open' },
    { envelopes: [...open19, filler(20, 'received')] });
  // A follow-up of an open task of its own device is not counted.
  const open20 = [...open19, filler(20, 'received')];
  const follow = (name, about, over = {}) => ins(name, { id: '20261216T102600Z-f011', about, files: [],
    document: followUpDocument('20261216T102600Z-f011', { kind: 'cancellation', refersTo: about, text: 'Stop.' }), ...over });
  post('14: 20 open, a cancellation of one of them: accepted, not counted', 'phone', follow('fo1', filler(1).id),
    { status: 201, counted: false }, { envelopes: open20 });
  post('14: over the day cap, a follow-up of an open task: accepted, not counted', 'phone', follow('fo2', EARLIER),
    { status: 201, counted: false }, { caps: { day: dayOpens } });
  post('14: 20 open, a follow-up of a finished task: counted, too many open', 'phone', follow('fo3', filler(30).id),
    { status: 429, error: 'too_many_open' }, { envelopes: open20 });
  // A task's conversation belongs to the device that sent it: from another one, its id is unknown.
  post('14: 20 open, a follow-up of another device\'s open task: unknown, not too many open', 'phone', follow('fo4', filler(40).id),
    { status: 404, error: 'unknown' }, { envelopes: open20 });
  post('14: 20 open, a follow-up of an id Wink Cloud does not hold: counted, too many open', 'phone',
    follow('fo5', '20261216T070000Z-0000'), { status: 429, error: 'too_many_open' }, { envelopes: open20 });
  post('14: 20 open, a follow-up of a follow-up: counted, too many open', 'phone', follow('fo6', filler(41).id),
    { status: 429, error: 'too_many_open' }, { envelopes: [...open20, { ...filler(41, 'waiting'), counted: false }] });
  // A withdrawn instruction is no longer held: its record is neither open nor followed. A message on a
  // withdrawn task is refused before anything is counted, until the task's expires.
  const withdrawn = { ...filler(42, 'waiting'), withdrawn: true };
  post('14: 19 open and 1 withdrawn: accepted', 'phone', fresh, { status: 201, counted: true }, { envelopes: [...open19, withdrawn] });
  post('14: 20 open, a follow-up of a withdrawn task: refused as withdrawn, not too many open', 'phone', follow('fo8', withdrawn.id),
    { status: 410, error: 'withdrawn' }, { envelopes: [...open20, withdrawn] });
  post('14: over the day cap, a follow-up of a withdrawn task: refused as withdrawn, not over the cap', 'phone',
    follow('fo8b', withdrawn.id), { status: 410, error: 'withdrawn' }, { envelopes: [...state.envelopes, withdrawn], caps: { day: dayOpens } });
  post('14: a message on a withdrawn task past its expires: the record is gone, and it is a task, counted', 'phone',
    follow('fo8c', withdrawn.id), { status: 201, counted: true },
    { envelopes: [...state.envelopes, { ...withdrawn, expires: NOW }] });
  post('14: a message on a withdrawn follow-up: a task, counted (no instruction follows a follow-up)', 'phone',
    follow('fo8d', filler(43).id), { status: 201, counted: true },
    { envelopes: [...state.envelopes, { ...filler(43, 'waiting'), counted: false, withdrawn: true }] });
  post('14: 19 tasks and 5 follow-ups open: a new task is accepted and counted', 'phone', fresh, { status: 201, counted: true },
    { envelopes: [...open19, ...Array.from({ length: 5 }, (_, i) => ({ ...filler(50 + i, 'delivered'), counted: false }))] });
  // Ten follow-ups per task go uncounted; from the eleventh, an extra
  // follow-up: counted against the caps as a send, and nothing more (not held to the open limit, not open, not followed).
  const withFollowUps = (n) => [{ ...state.envelopes[0], followUps: n }, state.envelopes[1]];
  post('14: the tenth follow-up of a task: accepted, not counted', 'phone', follow('fo9', EARLIER),
    { status: 201, counted: false }, { envelopes: withFollowUps(9) });
  post('14: a follow-up of a task with nine, from another device of the channel: unknown', 'page',
    follow('fo10', EARLIER, { sender: 'page' }), { status: 404, error: 'unknown' }, { envelopes: withFollowUps(9) });
  post('14: the eleventh follow-up of a task: an extra follow-up, accepted and counted', 'phone', follow('fo11', EARLIER),
    { status: 201, counted: true }, { envelopes: withFollowUps(10) });
  post('14: the eleventh follow-up of a task, over the day cap', 'phone', follow('fo11', EARLIER),
    { status: 429, error: 'over_cap', cap: 'day', retryAt: dayOpens }, { envelopes: withFollowUps(10), caps: { day: dayOpens } });
  post('14: the eleventh follow-up of a task, its sender with 20 open: not held to the open limit, counted', 'phone',
    follow('fo11', EARLIER), { status: 201, counted: true }, { envelopes: [...withFollowUps(10), ...open20] });
  const page20 = Array.from({ length: 20 }, (_, i) => filler(60 + i, 'waiting', 'page'));
  post('14: a follow-up of a task with ten, from another device with 20 open: unknown, not too many open', 'page',
    follow('fo13', EARLIER, { sender: 'page' }), { status: 404, error: 'unknown' }, { envelopes: [...withFollowUps(10), ...page20] });
  post('14: a follow-up of a task with ten, from another device, the task\'s sender with 20 open: unknown', 'page',
    follow('fo13', EARLIER, { sender: 'page' }), { status: 404, error: 'unknown' }, { envelopes: [...withFollowUps(10), ...open20] });
  const extra = { ...filler(43, 'waiting'), about: EARLIER, extra: true };
  post('14: 19 open tasks and an extra follow-up waiting: the extra is not open, a new task is accepted', 'phone', fresh,
    { status: 201, counted: true }, { envelopes: [...open19, extra] });
  post('14: 20 open, a cancellation of an extra follow-up: nothing follows an extra, so a task: too many open', 'phone',
    follow('fo14', extra.id), { status: 429, error: 'too_many_open' }, { envelopes: [...open20, extra] });
  post('14: the eleventh follow-up of a task, over the month cap', 'phone', follow('fo11', EARLIER),
    { status: 429, error: 'over_cap', cap: 'month', retryAt: monthOpens }, { envelopes: withFollowUps(10), caps: { month: monthOpens } });
  // A finished task is followed by nothing, whatever its count: a message on it is a task, held to the open limit.
  const finished10 = { ...state.envelopes[0], state: 'finished', followUps: 10 };
  post('14: 20 open, a message on a finished task that had ten follow-ups: a task, too many open', 'phone',
    follow('fo16', EARLIER), { status: 429, error: 'too_many_open' }, { envelopes: [finished10, ...open20] });
  post('14: a message on another device\'s finished task, that task\'s sender with 20 open: unknown',
    'page', follow('fo17', EARLIER, { sender: 'page' }), { status: 404, error: 'unknown' },
    { envelopes: [{ ...state.envelopes[0], state: 'finished' }, ...open20] });
  // A repeat answers as the first time, `counted` included, and is not taken again (no cap, no count).
  const fuBytes = follow('fo18', EARLIER);
  const heldFollowUp = { id: '20261216T102600Z-f011', sender: 'phone', kind: 'instruction', state: 'waiting', sha256: sha(fuBytes),
    files: [], about: EARLIER, counted: false, n: 8, expires: ms('2026-12-23T10:26:00Z') };
  post('repeat of a follow-up: counted false, as the first time', 'phone', fuBytes,
    { status: 200, n: 8, counted: false }, { envelopes: [...withFollowUps(10), heldFollowUp] });
  post('repeat of an extra follow-up, over the day cap: counted true, as the first time, and not refused', 'phone', fuBytes,
    { status: 200, n: 8, counted: true },
    { envelopes: [...withFollowUps(10), { ...heldFollowUp, counted: true, extra: true }], caps: { day: dayOpens } });
  post('14: a follow-up naming a recording, over the recordings cap: its recording counts', 'phone',
    follow('fo7', EARLIER, { files: [{ id: recFile, size: 20000, recording: true }] }),
    { status: 429, error: 'over_cap', cap: 'recordings', retryAt: monthOpens }, { caps: { recordings: monthOpens } });
  post('14: over the day\'s sends', 'phone', fresh, { status: 429, error: 'over_cap', cap: 'day', retryAt: dayOpens }, { caps: { day: dayOpens } });
  post('14: over the month\'s sends', 'phone', fresh, { status: 429, error: 'over_cap', cap: 'month', retryAt: monthOpens }, { caps: { month: monthOpens } });
  post('14: over the month\'s recordings', 'phone', freshTask('rec', { files: [{ id: recFile, size: 20000, recording: true }] }),
    { status: 429, error: 'over_cap', cap: 'recordings', retryAt: monthOpens }, { caps: { recordings: monthOpens } });
  // When several caps hold, the refusal names the one that opens last: a client back at the day's `retryAt`
  // would be refused again by the month's. Of caps that open at once, recordings.
  post('14: over the day\'s and the month\'s sends: the month is named, as it opens last', 'phone', fresh,
    { status: 429, error: 'over_cap', cap: 'month', retryAt: monthOpens }, { caps: { day: dayOpens, month: monthOpens } });
  post('14: a recording over the day\'s sends and the month\'s recordings: the recordings are named, as they open last', 'phone',
    freshTask('rec2', { files: [{ id: recFile, size: 20000, recording: true }] }),
    { status: 429, error: 'over_cap', cap: 'recordings', retryAt: monthOpens }, { caps: { day: dayOpens, recordings: monthOpens } });
  post('14: a recording over the month\'s sends and recordings, which open at once: the recordings are named', 'phone',
    freshTask('rec3', { files: [{ id: recFile, size: 20000, recording: true }] }),
    { status: 429, error: 'over_cap', cap: 'recordings', retryAt: monthOpens }, { caps: { month: monthOpens, recordings: monthOpens } });
  post('14: a task with no recording, with the recordings used up: accepted', 'phone', fresh, { status: 201 }, { caps: { recordings: monthOpens } });
  post('14: the host is not counted', 'host', receipt.out.bytes, { status: 201 }, { caps: { day: dayOpens } });

  // PUT /envelopes/<id> and DELETE /envelopes/<id>.
  const replacement = (name, over = {}) => seal(P, { ...instruction.s, name, id: EARLIER,
    document: instructionDocument(EARLIER), files: [{ id: earlierFile, size: 3000, recording: false }], ...over }).out.bytes;
  const put = (name, session, path, bytes, expect, st) => add('PUT /envelopes/<id>', name,
    { request: 'PUT /envelopes/<id>', session, path }, { bytes, state: st }, expect);
  put('accepted: the replacement names the file of the one it replaces; the number and expires of the one it replaces', 'phone',
    EARLIER, replacement('put ok'), { status: 200, n: 5, expires: ms('2026-12-23T09:10:00Z') });
  // The host's backlog after a replacement: a follow-up posted while its task waited
  // comes after the task, replaced or not. Wink Cloud that numbers the replacement anew gives the follow-up first.
  const waitingFollowUp = { id: '20261216T091000Z-f0f0', sender: 'phone', kind: 'instruction', state: 'waiting',
    sha256: sha(T('waiting follow-up')), files: [], about: EARLIER, counted: false, n: 7, expires: ms('2026-12-23T09:20:00Z') };
  const handedEarlier = { ...filler(0, 'delivered'), n: 4, expires: ms('2026-12-23T08:10:00Z') };
  add('PUT then GET /envelopes', 'a task replaced after a follow-up naming it: the host gets the task, then the follow-up',
    { request: 'PUT /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'GET /envelopes', session: 'host', after: 4 } },
    { bytes: replacement('put ok'), state: { envelopes: [handedEarlier, state.envelopes[0], waitingFollowUp] } },
    { status: 200, n: 5, expires: ms('2026-12-23T09:10:00Z'), backlog: [EARLIER, waitingFollowUp.id] });
  add('PUT then GET /envelopes', 'a task replaced while a later task waits: the replacement keeps its place before it',
    { request: 'PUT /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'GET /envelopes', session: 'host', after: 4 } },
    { bytes: replacement('put ok'), state: { envelopes: [handedEarlier, state.envelopes[0],
      { ...filler(9, 'waiting'), n: 6, expires: ms('2026-12-23T08:20:00Z') }] } },
    { status: 200, n: 5, expires: ms('2026-12-23T09:10:00Z'), backlog: [EARLIER, filler(9).id] });
  // The order holds past a withdrawn instruction: the host is never handed it.
  add('DELETE then GET /envelopes', 'an instruction withdrawn between a task and its follow-up: the host is handed the task, then the follow-up',
    { request: 'DELETE /envelopes/<id>', session: 'phone', path: filler(8).id, then: { request: 'GET /envelopes', session: 'host', after: 4 } },
    { state: { envelopes: [handedEarlier, state.envelopes[0],
      { ...filler(8, 'waiting'), n: 6, expires: ms('2026-12-23T08:20:00Z') }, waitingFollowUp] } },
    { status: 204, backlog: [EARLIER, waitingFollowUp.id] });
  // Wink Cloud's two guards: the host's backlog starts at its lowest waiting instruction
  // whatever `after` says, and an acknowledgement deletes nothing that was never handed to it.
  add('GET /envelopes', 'the host\'s after past an instruction still waiting (taken from its own posts): it is handed all the same, first',
    { request: 'GET /envelopes', session: 'host', after: 6, limit: 32 },
    { state: { envelopes: [handedEarlier, state.envelopes[0], waitingFollowUp] } },
    { status: 200, handed: [EARLIER, waitingFollowUp.id], more: false });
  add('POST /acks then GET /envelopes', 'the host acknowledges past what it was handed: only what it was handed is deleted',
    { request: 'POST /acks', session: 'host', upTo: 7, then: { request: 'GET /envelopes', session: 'host', after: 4, limit: 32 } },
    { state: { envelopes: [handedEarlier, state.envelopes[0], waitingFollowUp] } },
    { status: 204, then: { status: 200, handed: [EARLIER, waitingFollowUp.id], more: false } });
  // An acknowledgement deletes what was handed up to `upTo`, that number included, and nothing above it: Wink Cloud whose
  // acknowledgements delete nothing, or stop one short or go one past, hands something else here.
  add('POST /acks then GET /envelopes', 'the host acknowledges up to 5 with 4 and 5 delivered, 6 delivered and 7 waiting: from 0 it is then handed 6 and 7',
    { request: 'POST /acks', session: 'host', upTo: 5, then: { request: 'GET /envelopes', session: 'host', after: 0, limit: 32 } },
    { state: { envelopes: [handedEarlier, { ...state.envelopes[0], state: 'delivered' },
      { ...filler(1, 'delivered'), n: 6, expires: ms('2026-12-23T08:20:00Z') }, waitingFollowUp] } },
    { status: 204, then: { status: 200, handed: [filler(1).id, waitingFollowUp.id], more: false } });
  // A device's guard: the phone was handed 1 and 2 (its mark is 2) and acknowledged them; the host then said 3
  // (the agent's question) and 4 (its done receipt). The phone takes 5, the `n` of its own post, as its `after` and its
  // `upTo`. With no guard it is handed nothing and its acknowledgement deletes 3 and 4 unseen.
  const toPhone = (i, kind, n, waiting = ['phone']) => ({ id: `20261216T09${String(i).padStart(2, '0')}00Z-d0${String(i).padStart(2, '0')}`,
    sender: 'host', kind, sha256: sha(T(`to the phone ${i}`)), files: [], about: null, n, waiting, expires: ms('2026-12-23T09:00:00Z') });
  const question = toPhone(3, 'entry', 3); const done = toPhone(4, 'receipt', 4);
  add('GET /envelopes', 'a device\'s after past its mark (taken from its own post): it is handed from its mark all the same',
    { request: 'GET /envelopes', session: 'phone', after: 5, limit: 32 },
    { state: { envelopes: [question, done], marks: { phone: 2 } } },
    { status: 200, handed: [question.id, done.id], more: false });
  add('POST /acks then GET /envelopes', 'a device acknowledges past its mark: nothing above the mark is taken, and it is then handed 3 and 4',
    { request: 'POST /acks', session: 'phone', upTo: 5, then: { request: 'GET /envelopes', session: 'phone', after: 2, limit: 32 } },
    { state: { envelopes: [question, done], marks: { phone: 2 } } },
    { status: 204, then: { status: 200, handed: [question.id, done.id], more: false } });
  add('POST /acks then GET /envelopes', 'a device acknowledges up to 3 with its mark at 4: 3 is taken off it, 4 is handed again',
    { request: 'POST /acks', session: 'phone', upTo: 3, then: { request: 'GET /envelopes', session: 'phone', after: 0, limit: 32 } },
    { state: { envelopes: [question, done], marks: { phone: 4 } } },
    { status: 204, then: { status: 200, handed: [done.id], more: false } });
  add('POST /acks then GET /envelopes', 'a device whose mark Wink Cloud lost (an eviction): its acknowledgement takes nothing, and it is handed from its lowest',
    { request: 'POST /acks', session: 'phone', upTo: 4, then: { request: 'GET /envelopes', session: 'phone', after: 4, limit: 32 } },
    { state: { envelopes: [question, done] } },
    { status: 204, then: { status: 200, handed: [question.id, done.id], more: false } });
  add('GET then POST /acks then GET /envelopes', 'a device whose mark was lost is handed 3 and 4, which raises it; it acknowledges 4: both are taken',
    { request: 'GET /envelopes', session: 'phone', after: 0, limit: 32,
      then: { request: 'POST /acks', session: 'phone', upTo: 4, then: { request: 'GET /envelopes', session: 'phone', after: 4, limit: 32 } } },
    { state: { envelopes: [question, done] } },
    { status: 200, handed: [question.id, done.id], more: false, then: { status: 204, then: { status: 200, handed: [], more: false } } });
  add('GET then POST /acks then GET /envelopes', 'a device whose mark was lost asks with limit 1: it is handed 3, its mark rises to 3, not 4, and its ack of 5 takes 3 only',
    { request: 'GET /envelopes', session: 'phone', after: 0, limit: 1,
      then: { request: 'POST /acks', session: 'phone', upTo: 5, then: { request: 'GET /envelopes', session: 'phone', after: 3, limit: 32 } } },
    { state: { envelopes: [question, done] } },
    { status: 200, handed: [question.id], more: true, then: { status: 204, then: { status: 200, handed: [done.id], more: false } } });
  // The mark is the highest number handed, so an answer from below it never lowers it: the phone, its mark at
  // 4, asks from 0 with limit 1 and is handed 3; its acknowledgement of 4 then takes 3 and 4.
  add('GET then POST /acks then GET /envelopes', 'a device handed 3 from below its mark of 4: the mark stays at 4, and its ack of 4 takes both',
    { request: 'GET /envelopes', session: 'phone', after: 0, limit: 1,
      then: { request: 'POST /acks', session: 'phone', upTo: 4, then: { request: 'GET /envelopes', session: 'phone', after: 0, limit: 32 } } },
    { state: { envelopes: [question, done], marks: { phone: 4 } } },
    { status: 200, handed: [question.id], more: true, then: { status: 204, then: { status: 200, handed: [], more: false } } });
  add('POST /acks then GET /envelopes', 'the phone\'s acknowledgement takes nothing off an earlier envelope to the page, which is still handed it',
    { request: 'POST /acks', session: 'phone', upTo: 4, then: { request: 'GET /envelopes', session: 'page', after: 0, limit: 32 } },
    { state: { envelopes: [toPhone(3, 'entry', 3, ['page']), done], marks: { phone: 4 } } },
    { status: 204, then: { status: 200, handed: [toPhone(3).id], more: false } });
  // What a repeat meets: only an instruction leaves a stub. The host's entry to the phone, sent again while the
  // cloud still holds it (an acknowledgement above the phone's mark took nothing), is a repeat (200, as the first
  // time); once the phone has acknowledged it, nothing of it is kept, and the same bytes are a new envelope (201).
  const entryAlone = seal(P, { ...entry.s, name: 'question to the phone alone', recipients: ['phone'] }).out.bytes;
  const heldEntry = { id: entry.s.id, sender: 'host', kind: 'entry', sha256: sha(entryAlone), files: [], about: null, n: 3,
    waiting: ['phone'], expires: ms('2026-12-23T10:29:00Z') };
  add('POST /acks then POST /envelopes', 'the host\'s entry sent again while the phone has still to acknowledge it: a repeat, as the first time',
    { request: 'POST /acks', session: 'phone', upTo: 3, then: { request: 'POST /envelopes', session: 'host', ...packed(entryAlone) } },
    { state: { envelopes: [heldEntry], marks: { phone: 2 } } },
    { status: 204, then: { status: 200, n: 3, expires: ms('2026-12-23T10:29:00Z') } });
  add('POST /acks then POST /envelopes', 'the host\'s entry sent again once the phone acknowledged it: nothing was kept, so it is new',
    { request: 'POST /acks', session: 'phone', upTo: 3, then: { request: 'POST /envelopes', session: 'host', ...packed(entryAlone) } },
    { state: { envelopes: [heldEntry], marks: { phone: 3 } } },
    { status: 204, then: { status: 201, expires: ms('2026-12-23T10:29:00Z') } });
  // A presence replaces the one its device waits for whose id is earlier. One
  // sent again after a later one (its answer was lost) replaces nothing: both wait, and the reader keeps the later.
  const heldPresence = (id, device = 'phone') => ({ id, sender: 'host', kind: 'presence', sha256: sha(T(`presence ${id}`)), files: [],
    about: null, n: 3, waiting: [device], expires: ms('2026-12-23T10:25:00Z') });
  const laterP = heldPresence('20261216T102000Z-00ab'), earlierP = heldPresence('20261216T101000Z-00a9');
  const pageP = heldPresence('20261216T101000Z-00a9', 'page');
  const toPhoneAlone = seal(P, { ...presence.s, name: 'presence to the phone alone', recipients: ['phone'] }).out.bytes;
  add('POST then GET /envelopes', 'a presence sent again after a later one: taken, it replaces nothing, and the phone is handed both',
    { request: 'POST /envelopes', session: 'host', ...packed(toPhoneAlone), then: { session: 'phone', after: 0, limit: 32 } },
    { state: { envelopes: [laterP] } },
    { status: 201, then: { status: 200, handed: [laterP.id, presence.s.id], more: false } });
  add('POST then GET /envelopes', 'a presence later than the one the phone waits for: it replaces it',
    { request: 'POST /envelopes', session: 'host', ...packed(toPhoneAlone), then: { session: 'phone', after: 0, limit: 32 } },
    { state: { envelopes: [earlierP] } },
    { status: 201, then: { status: 200, handed: [presence.s.id], more: false } });
  add('POST then GET /envelopes', 'a later presence to the phone alone: the page keeps the one it waits for',
    { request: 'POST /envelopes', session: 'host', ...packed(toPhoneAlone), then: { session: 'page', after: 0, limit: 32 } },
    { state: { envelopes: [pageP] } },
    { status: 201, then: { status: 200, handed: [pageP.id], more: false } });
  // `limit=0` hands nothing, so delivers nothing: the instruction still waits, and a replacement is still taken.
  for (const [limit, expect] of [[0, { status: 200, handed: [], more: true, then: { status: 200, n: 5 } }],
    [1, { status: 200, handed: [EARLIER], more: true, then: { status: 409, error: 'not_waiting' } }]]) {
    add('GET then PUT /envelopes', limit === 0
      ? 'the host asks with limit=0: nothing handed, nothing delivered, and a replacement of the waiting instruction is taken'
      : 'the host asks with limit=1: the waiting instruction is handed, so delivered, and a replacement is refused',
    { request: 'GET /envelopes', session: 'host', after: 4, limit,
      then: { request: 'PUT /envelopes/<id>', session: 'phone', path: EARLIER, ...packed(replacement('put ok')) } },
    { state: { envelopes: [handedEarlier, state.envelopes[0], waitingFollowUp] } }, expect);
  }
  // A replacement of a task keeps its count of follow-ups: ten, a replacement, and the next is an extra follow-up.
  const next = follow('fo12', EARLIER);
  add('PUT then POST /envelopes', 'a task with ten follow-ups replaced: the next follow-up is still an extra one, counted',
    { request: 'PUT /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'POST /envelopes', session: 'phone', ...packed(next) } },
    { bytes: replacement('put ok'), state: { envelopes: withFollowUps(10) } },
    { status: 200, n: 5, then: { status: 201, counted: true } });
  add('PUT then POST /envelopes', 'a task with nine follow-ups replaced: the next is the tenth, not counted',
    { request: 'PUT /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'POST /envelopes', session: 'phone', ...packed(next) } },
    { bytes: replacement('put ok'), state: { envelopes: withFollowUps(9) } },
    { status: 200, n: 5, then: { status: 201, counted: false } });
  // A replaced extra follow-up stays one: an instruction naming it is a task, held to its sender's open limit.
  add('PUT then POST /envelopes', 'an extra follow-up replaced stays extra: an instruction naming it, its sender with 20 open: too many open',
    { request: 'PUT /envelopes/<id>', session: 'phone', path: '20261216T102600Z-f011',
      then: { request: 'POST /envelopes', session: 'phone', ...packed(ins('fo19', { id: '20261216T102700Z-f012', about: '20261216T102600Z-f011',
        files: [], document: followUpDocument('20261216T102700Z-f012', { kind: 'cancellation', refersTo: '20261216T102600Z-f011', text: 'Stop.' }) })) } },
    { bytes: follow('fx-put', EARLIER), state: { envelopes: [...withFollowUps(10), ...open20,
      { id: '20261216T102600Z-f011', sender: 'phone', kind: 'instruction', state: 'waiting', sha256: sha(T('an extra')), files: [],
        about: EARLIER, counted: true, extra: true, n: 7, expires: ms('2026-12-23T09:20:00Z') }] } },
    { status: 200, n: 7, then: { status: 429, error: 'too_many_open' } });
  // A replaced follow-up stays a follow-up: nothing follows it, so an instruction naming it is a task.
  const fu = { id: '20261216T102600Z-f011', sender: 'phone', kind: 'instruction', state: 'waiting', sha256: sha(T('a follow-up')),
    files: [], about: EARLIER, counted: false, n: 7, expires: ms('2026-12-23T09:20:00Z') };
  const naming = ins('fo15', { id: '20261216T102700Z-f012', about: fu.id, files: [],
    document: followUpDocument('20261216T102700Z-f012', { kind: 'cancellation', refersTo: fu.id, text: 'Stop.' }) });
  add('PUT then POST /envelopes', 'a follow-up replaced stays a follow-up: an instruction naming it is a task, counted',
    { request: 'PUT /envelopes/<id>', session: 'phone', path: fu.id, then: { request: 'POST /envelopes', session: 'phone', ...packed(naming) } },
    { bytes: follow('fu-put', EARLIER), state: { envelopes: [...state.envelopes, fu] } },
    { status: 200, n: 7, then: { status: 201, counted: true } });
  put('1: no session', null, EARLIER, replacement('put ok'), { status: 401, error: 'unauthorized' });
  put('11: signature changed', 'phone', EARLIER, mutate(replacement('put ok'), (c) => { c[c.length - 7] ^= 1; }), sigBad);
  put('an id other than the path\'s', 'phone', '20261216T101500Z-3f2a', replacement('put ok'), { status: 400, error: 'wrong_id' });
  put('12: an id Wink Cloud does not hold', 'phone', '20261216T101500Z-3f2a', ok, { status: 404, error: 'unknown' });
  put('12: an id another sender holds', 'page', EARLIER, replacement('put page', { sender: 'page', files: [] }), { status: 404, error: 'unknown' });
  put('12: once delivered', 'phone', EARLIER, replacement('put ok'), { status: 409, error: 'not_waiting' },
    { envelopes: [{ ...state.envelopes[0], state: 'delivered' }] });
  put('a replacement that follows another task than the one it replaces', 'phone', EARLIER,
    replacement('put about', { about: '20261216T080100Z-0001' }), { status: 400, error: 'wrong_id' });
  put('13: a file another envelope names', 'phone', EARLIER, replacement('put named', { files: [{ id: namedFile, size: 3000, recording: false }] }), badFile);
  // A replacement that names a recording when the one it replaces named none counts as a recording.
  const withRec = (name) => replacement(name, { files: [{ id: earlierFile, size: 3000, recording: false },
    { id: recFile, size: 20000, recording: true }] });
  put('14: a replacement that adds a recording, under the recordings cap: accepted', 'phone', EARLIER, withRec('put rec'),
    { status: 200 });
  put('14: a replacement that adds a recording, over the recordings cap', 'phone', EARLIER, withRec('put rec'),
    { status: 429, error: 'over_cap', cap: 'recordings', retryAt: monthOpens }, { caps: { recordings: monthOpens } });
  put('14: a replacement of one that already named a recording, over the recordings cap: accepted', 'phone', EARLIER,
    withRec('put rec'), { status: 200 }, { caps: { recordings: monthOpens },
      envelopes: [{ ...state.envelopes[0], files: [hex(earlierFile), hex(recFile)] }, state.envelopes[1]],
      files: state.files.map((f) => (f.id === hex(recFile) ? { ...f, namedBy: EARLIER } : f)) });
  put('12: a withdrawn instruction', 'phone', EARLIER, replacement('put ok'), { status: 404, error: 'unknown' },
    { envelopes: [{ ...state.envelopes[0], withdrawn: true }, state.envelopes[1]] });
  const del = (name, session, path, expect, st) => add('DELETE /envelopes/<id>', name, { request: 'DELETE /envelopes/<id>', session, path }, { state: st }, expect);
  del('accepted: withdrawn', 'phone', EARLIER, { status: 204 });
  del('an id Wink Cloud does not hold', 'phone', '20261216T101500Z-3f2a', { status: 404, error: 'unknown' });
  del('an id another sender holds', 'page', EARLIER, { status: 404, error: 'unknown' });
  del('once delivered', 'phone', EARLIER, { status: 409, error: 'not_waiting' }, { envelopes: [{ ...state.envelopes[0], state: 'delivered' }] });
  del('withdrawn already: a retry whose first answer was lost reads 404 as done', 'phone', EARLIER,
    { status: 404, error: 'unknown' }, { envelopes: [{ ...state.envelopes[0], withdrawn: true }, state.envelopes[1]] });
  // A task's withdrawal withdraws every instruction naming it, whichever device sent it, extra
  // follow-ups included; a follow-up's withdrawal withdraws it alone, and a task naming a follow-up stays.
  const pageFollowUp = { ...waitingFollowUp, id: '20261216T091500Z-f0f1', sender: 'page', sha256: sha(T('page follow-up')), n: 8 };
  const extraFollowUp = { ...waitingFollowUp, id: '20261216T092000Z-f0f2', sha256: sha(T('extra follow-up')), counted: true,
    extra: true, n: 9 };
  const namesFollowUp = { ...waitingFollowUp, id: '20261216T092500Z-f0f3', sha256: sha(T('names a follow-up')),
    about: waitingFollowUp.id, counted: true, n: 10 };
  const between = { ...filler(9, 'waiting'), n: 6, expires: ms('2026-12-23T08:20:00Z') };
  add('DELETE then GET /envelopes', 'a task withdrawn with a follow-up from each device and an extra follow-up: the host is handed only the task between',
    { request: 'DELETE /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'GET /envelopes', session: 'host', after: 4 } },
    { state: { envelopes: [handedEarlier, state.envelopes[0], between, waitingFollowUp, pageFollowUp, extraFollowUp] } },
    { status: 204, backlog: [between.id] });
  add('DELETE then GET /envelopes', 'a follow-up withdrawn alone: its task, the other follow-ups and a task naming it are handed',
    { request: 'DELETE /envelopes/<id>', session: 'phone', path: waitingFollowUp.id, then: { request: 'GET /envelopes', session: 'host', after: 4 } },
    { state: { envelopes: [handedEarlier, state.envelopes[0], between, waitingFollowUp, pageFollowUp, extraFollowUp, namesFollowUp] } },
    { status: 204, backlog: [EARLIER, between.id, pageFollowUp.id, extraFollowUp.id, namesFollowUp.id] });
  const sentFollowUp = follow('fo20', EARLIER);
  const keptFollowUp = { ...waitingFollowUp, id: '20261216T102600Z-f011', sha256: sha(sentFollowUp) };
  add('DELETE then POST /envelopes', 'a follow-up withdrawn with its task, sent again: a repeat, answered as the first time',
    { request: 'DELETE /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'POST /envelopes', session: 'phone', ...packed(sentFollowUp) } },
    { state: { envelopes: [state.envelopes[0], keptFollowUp] } }, { status: 204, then: { status: 200, counted: false } });
  add('DELETE then POST /envelopes', 'a message sent after its task was withdrawn: refused as withdrawn',
    { request: 'DELETE /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'POST /envelopes', session: 'phone', ...packed(follow('fo21', EARLIER)) } },
    {}, { status: 204, then: { status: 410, error: 'withdrawn' } });
  add('DELETE then DELETE /envelopes/<id>', 'a follow-up withdrawn with its task, then withdrawn by its sender: 404, done',
    { request: 'DELETE /envelopes/<id>', session: 'phone', path: EARLIER, then: { request: 'DELETE /envelopes/<id>', session: 'phone', path: waitingFollowUp.id } },
    { state: { envelopes: [state.envelopes[0], waitingFollowUp] } }, { status: 204, then: { status: 404, error: 'unknown' } });

  // GET /files/<id> and DELETE /files/<id>: from a recipient (the host) of the envelope that names the file,
  // or of its stub once acknowledged; a repeated DELETE is 204. The bytes need storage;
  // these are the answers.
  const fid = hex(earlierFile);
  const delivered = [{ ...state.envelopes[0], state: 'delivered' }, state.envelopes[1]];
  const stubbed = [{ ...state.envelopes[0], state: 'received', stub: true }, state.envelopes[1]];
  const gone = state.files.filter((f) => f.id !== fid);
  const file = (method, name, session, path, expect, st) => add(`${method} /files/<id>`, name,
    { request: `${method} /files/<id>`, session, path }, { state: st }, expect);
  const unknown = { status: 404, error: 'unknown' };
  file('GET', 'the host, while the envelope that names it is held: answered', 'host', fid, { status: 200 }, { envelopes: delivered });
  file('GET', 'a device: unknown', 'phone', fid, unknown, { envelopes: delivered });
  file('GET', 'the host, once the file is deleted: unknown', 'host', fid, unknown, { envelopes: delivered, files: gone });
  file('GET', 'the host, from the stub of what it acknowledged: answered', 'host', fid, { status: 200 }, { envelopes: stubbed });
  file('GET', 'the host, from a stub past its expires: unknown', 'host', fid, unknown,
    { envelopes: stubbed, now: ms('2026-12-23T09:10:00Z') });
  file('DELETE', 'the host, while the envelope that names it is held', 'host', fid, { status: 204 }, { envelopes: delivered });
  file('DELETE', 'the host again, the file gone, the envelope held', 'host', fid, { status: 204 },
    { envelopes: delivered, files: gone });
  file('DELETE', 'the host again, the file gone, from the stub', 'host', fid, { status: 204 },
    { envelopes: stubbed, files: gone });
  file('DELETE', 'a device: unknown', 'phone', fid, unknown, { envelopes: stubbed, files: gone });
  file('DELETE', 'the host, from a stub past its expires: unknown', 'host', fid, unknown,
    { envelopes: stubbed, files: gone, now: ms('2026-12-23T09:10:00Z') });
  file('DELETE', 'the host, a file of a withdrawn instruction: unknown', 'host', fid, unknown,
    { envelopes: [{ ...state.envelopes[0], withdrawn: true }, state.envelopes[1]], files: gone });
  file('DELETE', 'the host, a file no envelope names: unknown', 'host', hex(capture._id), unknown);
  add('POST /acks then GET /files/<id>', 'the host acknowledges a task before it downloads its file: the file is answered from the stub',
    { request: 'POST /acks', session: 'host', upTo: 5, then: { request: 'GET /files/<id>', path: fid } },
    { state: { envelopes: delivered } }, { status: 204, then: { status: 200 } });
  add('POST /acks then DELETE /files/<id>', 'the host acknowledges a task, then deletes its file: 204 from the stub',
    { request: 'POST /acks', session: 'host', upTo: 5, then: { request: 'DELETE /files/<id>', path: fid } },
    { state: { envelopes: delivered, files: gone } }, { status: 204, then: { status: 204 } });

  // GET /socket: the token in the subprotocol list. Tokens are Wink Cloud's own; these
  // have its form, a payload and a MAC in base64url joined by a dot.
  const token = (name) => `${Buffer.from(T(`token ${name}`, 48)).toString('base64url')}.${Buffer.from(T(`token mac ${name}`, 32)).toString('base64url')}`;
  const tokens = [
    { token: token('phone'), party: 'phone', channel: 'this', expires: NOW + 3600 * 1000 },
    { token: token('host'), party: 'host', channel: 'this', expires: NOW + 3600 * 1000 },
    { token: token('pending'), party: 'pending', channel: 'this', expires: NOW + 3600 * 1000 },
    { token: token('revoked'), party: 'revoked', channel: 'this', expires: NOW + 3600 * 1000 },
    { token: token('expired'), party: 'phone', channel: 'this', expires: NOW },
    { token: token('other'), party: 'phone', channel: 'other', expires: NOW + 3600 * 1000 },
  ];
  state.tokens = tokens;
  const sock = (name, value, expect, st) => add('GET /socket', name, { request: 'GET /socket',
    ...(value === null ? {} : { headers: { 'Sec-WebSocket-Protocol': value } }) }, { state: st }, expect);
  const opened = { status: 101, protocol: 'wink.v2' };
  const offer = (t) => `wink.v2, wink.token.${t}`;
  sock('accepted: a device\'s token, as a browser offers it; the answer names wink.v2 alone', offer(token('phone')), opened);
  sock('accepted: the host\'s token', offer(token('host')), opened);
  sock('accepted: a pending device\'s token (it waits for its certificate)', offer(token('pending')), opened);
  sock('accepted: the token first, no space after the comma', `wink.token.${token('phone')},wink.v2`, opened);
  sock('accepted: spaces and a tab around the values', ` wink.v2 ,\twink.token.${token('phone')} `, opened);
  const malformedOffer = { status: 400, error: 'malformed' };
  sock('no subprotocol header', null, malformedOffer);
  sock('wink.v2 alone, no token', 'wink.v2', malformedOffer);
  sock('a token without wink.v2', `wink.token.${token('phone')}`, malformedOffer);
  sock('two tokens', `wink.v2, wink.token.${token('phone')}, wink.token.${token('host')}`, malformedOffer);
  sock('wink.v2 twice', `wink.v2, wink.v2, wink.token.${token('phone')}`, malformedOffer);
  sock('a third value', `wink.v2, wink.token.${token('phone')}, chat`, malformedOffer);
  sock('another version in place of wink.v2', `wink.v3, wink.token.${token('phone')}`, malformedOffer);
  sock('an empty value', `wink.v2, , wink.token.${token('phone')}`, malformedOffer);
  const unauthorized = { status: 401, error: 'unauthorized' };
  sock('a token Wink Cloud did not make', offer(token('stranger')), unauthorized);
  sock('an empty token', 'wink.v2, wink.token.', unauthorized);
  sock('a token that has expired', offer(token('expired')), unauthorized);
  sock('a token of another channel', offer(token('other')), unauthorized);
  sock('the token in another case (tokens are compared as bytes)', offer(token('phone').toUpperCase()), unauthorized);
  sock('a revoked device\'s token', offer(token('revoked')), { status: 403, error: 'revoked' });
  // A pending device that lapsed is gone to every request; its token (up to an hour old) opens nothing.
  sock('a pending device\'s token once the device lapsed', offer(token('pending')), { status: 403, error: 'not_enrolled' },
    { devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW - 1 } : d)) });

  // POST /session.
  const proof = (name, over = {}) => F.sessionProof({ key: P[name].signing, channel: CHANNEL, origin: ORIGIN, challenge: challenge(1), ...over });
  const ses = (name, bytes, expect, st) => add('POST /session', name, { request: 'POST /session' }, { bytes, state: st }, expect);
  ses('accepted: a device', proof('phone'), { status: 200, role: 'device', state: 'enrolled' });
  ses('accepted: the host', proof('host'), { status: 200, role: 'host', state: 'enrolled' });
  ses('accepted: a device waiting for its certificate', proof('pending'), { status: 200, role: 'device', state: 'pending' });
  ses('a pending device that lapsed: no device of the channel', proof('pending'), { status: 403, error: 'unknown_key' },
    { devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW - 1 } : d)) });
  ses('accepted: the platform\'s address, which Wink Cloud also serves', proof('phone', { origin: PLATFORM_ORIGIN }),
    { status: 200, role: 'device', state: 'enrolled' });
  const local = { origins: ['http://localhost:8787', 'http://127.0.0.1:8787'] };
  ses('accepted: the local runtime at 127.0.0.1, serving localhost too', proof('phone', { origin: 'http://127.0.0.1:8787' }),
    { status: 200, role: 'device', state: 'enrolled' }, local);
  ses('too many attempts from this address', proof('phone'), { status: 429, error: 'rate_limited', retryAt: NOW + 60000 }, { sessionRetryAt: NOW + 60000 });
  ses('truncated', proof('phone').subarray(0, 100), malformed);
  ses('suite 2', mutate(proof('phone'), (c) => { c[1] = 2; }), { status: 400, error: 'unsupported_suite' });
  ses('another channel', proof('phone', { channel: OTHER_CHANNEL }), { status: 400, error: 'wrong_channel' });
  ses('accepted: a local runtime serving the local network too', proof('phone', { origin: 'http://192.168.1.10:8787' }),
    { status: 200, role: 'device', state: 'enrolled' }, { origins: ['http://localhost:8787', 'http://192.168.1.10:8787'] });
  ses('another origin', proof('phone', { origin: 'https://elsewhere.example' }), { status: 401, error: 'wrong_origin' });
  // The origin is compared as bytes: any other form of it is refused, never put in form for the party.
  for (const [what, origin, st] of [['an upper-case host', 'https://Cloud.example'], ['an upper-case scheme', 'HTTPS://cloud.example'],
    ['the default port written out', 'https://cloud.example:443'], ['a trailing slash', 'https://cloud.example/'],
    ['a path', 'https://cloud.example/v2/channels'], ['another port', 'https://cloud.example:8443'],
    ['the local runtime with a trailing slash', 'http://localhost:8787/', local]]) {
    ses(`origin not in its one form: ${what}`, proof('phone', { origin }), { status: 401, error: 'wrong_origin' }, st);
  }
  ses('a challenge Wink Cloud did not give', proof('phone', { challenge: T('cloud challenge unknown', 32) }), { status: 401, error: 'bad_challenge' });
  ses('a challenge already used', proof('phone', { challenge: challenge(2) }), { status: 401, error: 'bad_challenge' });
  ses('a challenge more than two minutes old', proof('phone', { challenge: challenge(3) }), { status: 401, error: 'bad_challenge' });
  ses('a key the channel does not have', proof('stranger'), { status: 403, error: 'unknown_key' });
  ses('a revoked device', proof('revoked'), { status: 403, error: 'revoked' });
  ses('signed by another key', proof('phone', { signer: P.stranger.signing }), { status: 401, error: 'bad_signature' });

  // POST /devices.
  const enrol = (device, over = {}) => F.enrolment({ channel: CHANNEL, secret, device: P[device].signing,
    deviceReceiving: P[device].receiving, hostReceiving: P.host.receiving, ...over }).bytes;
  const dev = (name, bytes, expect, st, pathChannel) => add('POST /devices', name,
    { request: 'POST /devices', ...(pathChannel ? { pathChannel: hex(pathChannel) } : {}) }, { bytes, state: st }, expect);
  dev('accepted', enrol('newcomer'), { status: 202 });
  dev('a channel Wink Cloud does not have', enrol('newcomer'), { status: 404, error: 'unknown_channel' }, null, OTHER_CHANNEL);
  dev('truncated', enrol('newcomer').subarray(0, 200), malformed);
  dev('another channel than the path\'s', enrol('newcomer', { channel: OTHER_CHANNEL }), { status: 400, error: 'wrong_channel' });
  dev('an invitation Wink Cloud does not have', enrol('newcomer', { secret: T('another secret', 16) }), { status: 404, error: 'unknown' });
  dev('the invitation\'s id without its tag', enrol('newcomer', { tag: T('guessed tag', 16) }), { status: 403, error: 'bad_tag' });
  dev('an expired invitation', enrol('newcomer'), { status: 410, error: 'expired' },
    { invitations: [{ ...state.invitations[0], expires: NOW - 1 }] });
  dev('an invitation already used', enrol('newcomer'), { status: 410, error: 'used' },
    { invitations: [{ ...state.invitations[0], used: true }] });
  dev('not signed by the key it brings', enrol('newcomer', { signer: P.stranger.signing }), { status: 400, error: 'bad_signature' });
  dev('a key the channel already has', enrol('page'), { status: 409, error: 'device_exists' });
  // Wink Cloud's ceiling: the channel holds three, pending and enrolled; the revoked one is not counted.
  dev('the channel at Wink Cloud\'s ceiling of devices, a pending one counted', enrol('newcomer'),
    { status: 429, error: 'too_many_devices' }, { limits: { ...state.limits, devices: 3 } });
  dev('one under the ceiling, a revoked device not counted', enrol('newcomer'), { status: 202 },
    { limits: { ...state.limits, devices: 4 } });
  dev('the ceiling reached only with a lapsed pending device Wink Cloud still keeps: not counted', enrol('newcomer'), { status: 202 },
    { limits: { ...state.limits, devices: 3 }, devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW - 1 } : d)) });
  dev('the ceiling reached with a pending device whose `expires` is still ahead: counted', enrol('newcomer'),
    { status: 429, error: 'too_many_devices' },
    { limits: { ...state.limits, devices: 3 }, devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW + 60000 } : d)) });
  // A lapsed pending device is gone to every request, even while Wink Cloud still keeps it.
  const lapsedPending = { devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW - 1 } : d)) };
  dev('the key of a pending device that lapsed: it enrols again', enrol('pending'), { status: 202 }, lapsedPending);
  dev('the ceiling reached with a pending device whose `expires` is now: lapsed, not counted', enrol('newcomer'), { status: 202 },
    { limits: { ...state.limits, devices: 3 }, devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW } : d)) });
  dev('the key of a pending device not yet lapsed: the channel has it', enrol('pending'), { status: 409, error: 'device_exists' },
    { devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW + 60000 } : d)) });
  const badKey = { status: 400, error: 'bad_key' };
  const newcomer = P.newcomer;
  dev('a signing key whose Ed25519 half is of small order (its signature passes a library alone: S14)',
    F.enrolment({ channel: CHANNEL, secret, device: trivialEd25519(newcomer), deviceReceiving: newcomer.receiving,
      hostReceiving: P.host.receiving }).bytes, badKey);
  dev('a signing key whose Ed25519 half is not canonical', enrol('newcomer', { device: withEd25519(newcomer, edNotCanonical()) }), badKey);
  dev('a signing key whose Ed25519 half is not torsion-free', enrol('newcomer', { device: withEd25519(newcomer, edNotTorsionFree(newcomer)) }), badKey);
  dev('a receiving key whose X25519 half is of order 8', enrol('newcomer', { deviceReceiving: withX25519(newcomer, X25519_ORDER8) }), badKey);
  dev('a receiving key with an ML-KEM-768 coefficient of 4095', enrol('newcomer', { deviceReceiving: withBadModulus(newcomer) }), badKey);

  // POST <cloud>/v2/channels.
  const chr = (name, bytes, expect) => add('POST /v2/channels', name, { request: 'POST /v2/channels' }, { bytes }, expect);
  const request = (host = P.host.signing, receiving = P.host.receiving) => F.channelRequest(host, receiving);
  chr('accepted', request(), { status: 201 });
  chr('truncated', request().subarray(0, 100), malformed);
  chr('suite 2', mutate(request(), (c) => { c[1] = 2; }), { status: 400, error: 'unsupported_suite' });
  chr('a signing key whose Ed25519 half is of small order (its signature passes a library alone: S14)', request(trivialEd25519(P.host)), badKey);
  chr('a signing key whose Ed25519 half is not canonical', request(withEd25519(P.host, edNotCanonical())), badKey);
  chr('a signing key whose Ed25519 half is not torsion-free', request(withEd25519(P.host, edNotTorsionFree(P.host))), badKey);
  chr('a receiving key whose X25519 half is 0', request(undefined, withX25519(P.host, new Uint8Array(32))), badKey);
  chr('a receiving key whose X25519 half is of order 8', request(undefined, withX25519(P.host, X25519_ORDER8)), badKey);
  chr('a receiving key with an ML-KEM-768 coefficient of 4095', request(undefined, withBadModulus(P.host)), badKey);
  chr('not signed by the key it brings', request({ ...P.host.signing, mldsaSecret: P.phone.signing.mldsaSecret }), sigBad);

  // POST /devices/<id>/certificate.
  const certFor = (device, over = {}) => F.certificate({ host: P.host.signing, channel: CHANNEL, device: P[device].signing,
    deviceReceiving: P[device].receiving, issued: NOW, ...over });
  const crt = (name, session, path, bytes, expect, st) => add('POST /devices/<id>/certificate', name,
    { request: 'POST /devices/<id>/certificate', session, path: hex(P[path].signing.kid) }, { bytes, state: st }, expect);
  crt('accepted', 'host', 'pending', certFor('pending'), { status: 200 });
  crt('no session', null, 'pending', certFor('pending'), { status: 401, error: 'unauthorized' });
  crt('from a device', 'phone', 'pending', certFor('pending'), { status: 403, error: 'not_host' });
  crt('truncated', 'host', 'pending', certFor('pending').subarray(0, 300), malformed);
  crt('another channel', 'host', 'pending', certFor('pending', { channel: OTHER_CHANNEL }), { status: 400, error: 'wrong_channel' });
  crt('a device other than the path\'s', 'host', 'phone', certFor('pending'), { status: 400, error: 'wrong_id' });
  crt('a device Wink Cloud does not have', 'host', 'stranger', certFor('stranger'), { status: 404, error: 'unknown' });
  crt('a device already signed in', 'host', 'phone', certFor('phone'), { status: 409, error: 'not_pending' });
  crt('a pending device that lapsed', 'host', 'pending', certFor('pending'), { status: 404, error: 'unknown' },
    { devices: state.devices.map((d) => (d.state === 'pending' ? { ...d, expires: NOW - 1 } : d)) });
  crt('role 2', 'host', 'pending', certFor('pending', { role: 2 }), malformed);
  crt('not signed by the host', 'host', 'pending', certFor('pending', { signer: P.phone.signing }), sigBad);
  crt('keys other than the enrolment\'s', 'host', 'pending', certFor('stranger', { deviceKid: P.pending.signing.kid }), { status: 400, error: 'wrong_keys' });

  // POST /invitations.
  const invite = (over = {}) => F.invitation({ host: P.host.signing, hostReceiving: P.host.receiving, channel: CHANNEL,
    secret: T('new invitation secret', 16), expires: NOW + 3600 * 1000, ...over });
  const inv = (name, session, bytes, expect, st) => add('POST /invitations', name, { request: 'POST /invitations', session }, { bytes, state: st }, expect);
  inv('accepted', 'host', invite(), { status: 201 });
  inv('accepted: 24 hours ahead', 'host', invite({ expires: NOW + F.LIMITS.invitationLife }), { status: 201 });
  inv('from a device', 'phone', invite(), { status: 403, error: 'not_host' });
  inv('truncated', 'host', invite().subarray(0, 50), malformed);
  inv('suite 2', 'host', mutate(invite(), (c) => { c[1] = 2; }), { status: 400, error: 'unsupported_suite' });
  inv('another channel', 'host', invite({ channel: OTHER_CHANNEL }), { status: 400, error: 'wrong_channel' });
  inv('role 2', 'host', invite({ role: 2 }), malformed);
  inv('two uses', 'host', invite({ uses: 2 }), malformed);
  inv('keys other than the host\'s', 'host', invite({ host: P.stranger.signing, hostReceiving: P.stranger.receiving }), { status: 400, error: 'wrong_keys' });
  inv('not signed by the host', 'host', invite({ signer: P.phone.signing }), sigBad);
  inv('already expired', 'host', invite({ expires: NOW }), { status: 400, error: 'bad_expiry' });
  inv('more than 24 hours ahead', 'host', invite({ expires: NOW + F.LIMITS.invitationLife + 1 }), { status: 400, error: 'bad_expiry' });
  inv('an id Wink Cloud has', 'host', invite({ secret }), { status: 409, error: 'id_taken' });

  // GET /invitations/<id>: no session; the enrolment's codes, in its order.
  const fetchInv = (name, path, expect, st) => add('GET /invitations/<id>', name, { request: 'GET /invitations/<id>', session: null, path },
    { state: st }, expect);
  fetchInv('accepted: the invitation\'s bytes', hex(invId), { status: 200 });
  fetchInv('an id Wink Cloud does not hold', hex(F.invitationId(T('another secret', 16))), { status: 404, error: 'unknown' });
  fetchInv('an expired invitation Wink Cloud still holds', hex(invId), { status: 410, error: 'expired' },
    { invitations: [{ ...state.invitations[0], expires: NOW }] });
  fetchInv('an invitation already used', hex(invId), { status: 410, error: 'used' },
    { invitations: [{ ...state.invitations[0], used: true }] });

  // POST /files.
  const fil = (name, session, json, expect, st) => add('POST /files', name, { request: 'POST /files', session }, { json, state: st }, expect);
  fil('accepted', 'phone', { size: 5000, recording: false, mediaType: 'screenshot' }, { status: 201 });
  fil('from a revoked device', 'revoked', { size: 5000, recording: false, mediaType: 'screenshot' }, { status: 403, error: 'revoked' });
  fil('from the host', 'host', { size: 5000, recording: false, mediaType: 'screenshot' }, { status: 403, error: 'not_device' });
  fil('no size', 'phone', { recording: false, mediaType: 'screenshot' }, malformed);
  fil('generic attachments disabled', 'phone', { size: 5000, recording: false, mediaType: 'file' }, { status: 400, error: 'invalid_media' });
  fil('video exceeds the sealed byte limit', 'phone', { size: 12_000_001, recording: true, mediaType: 'video', durationMs: 1000 }, { status: 413, error: 'file_too_large' });
  fil('a recording, with the recordings used up', 'phone', { size: 5000, recording: true, mediaType: 'video', durationMs: 1000 },
    { status: 429, error: 'over_cap', cap: 'recordings', retryAt: monthOpens }, { caps: { recordings: monthOpens } });

  return { channel: hex(CHANNEL), otherChannel: hex(OTHER_CHANNEL), state, vectors: v };
}

// ── The readers' vectors: what a host or a device opens, and what it drops ───────────────────────────────

function readerVectors(P, files, sealed) {
  const byName = (n) => sealed.find((x) => x.s.name === n);
  const instruction = byName('instruction from the phone, with a capture');
  const receipt = byName('receipt: received');
  const done = byName('receipt: done');
  const entry = byName('question to two devices');
  const presence = byName('presence: not attended');
  const readers = {
    host: { role: 'host', senders: ['phone', 'page'] },
    phone: { role: 'device', senders: ['host'] },
    page: { role: 'device', senders: ['host'] },
  };
  const base = { now: NOW, seen: [], latestForgotten: null, presenceAt: null };
  const v = [];
  const add = (name, reader, bytes, expect, st) => v.push({ name, reader, ...(st ? { state: st } : {}), envelope: hex(bytes), expect });
  const mutate = (bytes, fn) => { const c = Uint8Array.from(bytes); fn(c); return c; };
  const re = (x, over) => seal(P, { ...x.s, ...over }).out.bytes;

  add('the host opens an instruction', 'host', instruction.out.bytes, { open: 'instruction' });
  add('a device opens a receipt', 'phone', receipt.out.bytes, { open: 'receipt' });
  add('the second recipient opens an entry', 'page', entry.out.bytes, { open: 'entry' });
  add('a device opens a presence, and keeps its `at`', 'phone', presence.out.bytes, { open: 'presence', presenceAt: '2026-12-16T10:15:30Z' });
  // A bundle opens to each of its entries, in order; one that does not agree is dropped.
  const bundle = byName('bundle: two steps and a note, to the phone');
  add('a device opens a bundle of three entries, each its own', 'phone', bundle.out.bytes,
    { open: 'entry', entries: ['20261216T102001Z-a1c0', '20261216T102002Z-a1c1', '20261216T102002Z-a1c2'] });
  const bdoc = JSON.parse(bundle.s.document);
  const rebundle = (x, name, document) => re(x, { name, document: JSON.stringify(document) });
  add('a bundle whose first entry is not the envelope\'s id', 'phone', rebundle(bundle, 'b1',
    { entries: [bdoc.entries[1], bdoc.entries[2]] }), { drop: 'disagrees' });
  add('a bundle whose entries are out of order', 'phone', rebundle(bundle, 'b2',
    { entries: [bdoc.entries[0], bdoc.entries[2], bdoc.entries[1]] }), { drop: 'disagrees' });
  add('a bundle with an entry twice', 'phone', rebundle(bundle, 'b3',
    { entries: [bdoc.entries[0], bdoc.entries[1], bdoc.entries[1]] }), { drop: 'disagrees' });
  add('a bundle with no entries', 'phone', rebundle(bundle, 'b4', { entries: [] }), { drop: 'disagrees' });
  const receiptOf = JSON.parse(byName('receipt: received').s.document);
  add('a bundle with a receipt key beside its entries', 'phone', rebundle(bundle, 'b5', { receipt: receiptOf, entries: bdoc.entries }),
    { drop: 'disagrees' });
  add('a bundled entry whose id is not of the id form', 'phone', rebundle(bundle, 'b6',
    { entries: [bdoc.entries[0], { ...bdoc.entries[1], id: '20261216T102002Z-a1c' }] }), { drop: 'disagrees' });
  add('a bundled entry whose id is in upper-case hexadecimal', 'phone', rebundle(bundle, 'b7',
    { entries: [bdoc.entries[0], { ...bdoc.entries[1], id: '20261216T102002Z-A1C1' }] }), { drop: 'disagrees' });
  // A step travels as its step entry alone, and implies `working` for the id its `about` names, so a
  // step entry without one, or with one not of the id form, is dropped, alone or in a bundle (the whole bundle).
  const stepOf = (about) => ({ ...entryDocument(entry.s.id, 'step', 'Reading the badge\'s layout.'), about });
  add('a device opens a step entry alone, its `about` naming the instruction', 'phone',
    re(entry, { name: 'st1', document: JSON.stringify(stepOf('20261216T101500Z-3f2a')) }), { open: 'entry' });
  add('a step entry with no `about`', 'phone', re(entry, { name: 'st2', document: JSON.stringify(stepOf(undefined)) }),
    { drop: 'disagrees' });
  add('a step entry whose `about` is not of the id form', 'phone',
    re(entry, { name: 'st3', document: JSON.stringify(stepOf('20261216T101500Z')) }), { drop: 'disagrees' });
  add('a bundle with a step entry that has no `about`', 'phone', rebundle(bundle, 'st4',
    { entries: [bdoc.entries[0], { ...bdoc.entries[1], about: undefined }, bdoc.entries[2]] }), { drop: 'disagrees' });
  add('a note entry with no `about` opens (only a step needs one)', 'phone', re(entry, { name: 'st5',
    document: JSON.stringify(entryDocument(entry.s.id, 'note', 'The same badge is on the settings screen.')) }), { open: 'entry' });
  const pdoc = JSON.parse(presence.s.document);
  add('a presence without `handles`', 'phone', re(presence, { name: 'ph1', document: JSON.stringify({ ...pdoc, handles: undefined }) }),
    { drop: 'disagrees' });
  add('a presence whose `handles` lacks voice', 'phone', re(presence, { name: 'ph2',
    document: JSON.stringify({ ...pdoc, handles: { captures: true, recordings: true } }) }), { drop: 'disagrees' });
  add('a presence whose `handles` lacks captures', 'phone', re(presence, { name: 'ph3',
    document: JSON.stringify({ ...pdoc, handles: { recordings: true, voice: false } }) }), { drop: 'disagrees' });
  add('a presence whose `handles` lacks recordings', 'phone', re(presence, { name: 'ph4',
    document: JSON.stringify({ ...pdoc, handles: { captures: true, voice: false } }) }), { drop: 'disagrees' });
  add('a presence whose `handles` has a value that is not a boolean', 'phone', re(presence, { name: 'ph5',
    document: JSON.stringify({ ...pdoc, handles: { captures: true, recordings: 'yes', voice: false } }) }), { drop: 'disagrees' });
  // A presence dated ahead of the device's clock is kept as 10 minutes past it, so it cannot pin the light.
  add('a presence a day ahead of the device\'s clock opens, kept as 10 minutes past that clock', 'phone', presence.out.bytes,
    { open: 'presence', presenceAt: '2026-12-15T10:25:30Z' }, { now: ms('2026-12-15T10:15:30Z') });
  add('after it, the host\'s next presence, back on time, opens', 'phone', re(presence, { name: 'po', id: '20261215T103000Z-00ab',
    document: JSON.stringify({ at: '2026-12-15T10:30:00Z', agent: 'My agent', attended: true,
      handles: { captures: true, recordings: true, voice: true } }) }),
    { open: 'presence', presenceAt: '2026-12-15T10:30:00Z' }, { now: ms('2026-12-15T10:40:00Z'), presenceAt: '2026-12-15T10:25:30Z' });
  add('a time kept a month ahead, from a clock that was ahead, is brought back to 10 minutes past the clock: the next presence opens',
    'phone', presence.out.bytes, { open: 'presence', presenceAt: '2026-12-16T10:10:00Z' },
    { now: ms('2026-12-16T10:00:00Z'), presenceAt: '2027-01-15T10:30:00Z' });
  add('a presence later than the one held opens', 'phone', presence.out.bytes, { open: 'presence' }, { presenceAt: '2026-12-16T10:10:00Z' });
  add('suite 2', 'host', mutate(instruction.out.bytes, (c) => { c[5] = 2; }), { drop: 'unknown_suite' });
  add('malformed', 'host', instruction.out.bytes.subarray(1), { drop: 'malformed' });
  add('another channel', 'host', re(instruction, { name: 'rc', channel: OTHER_CHANNEL }), { drop: 'wrong_channel' });
  add('a sender that is not the pinned host', 'phone', re(entry, { name: 'rs', sender: 'stranger', recipients: ['phone'] }), { drop: 'unknown_sender' });
  add('a device the host has revoked', 'host', re(instruction, { name: 'rr', sender: 'revoked', files: [] }), { drop: 'unknown_sender' });
  add('a device signing as the host', 'phone', re(entry, { name: 'rd', signer: 'page' }), { drop: 'bad_signature' });
  // The readers' window is Wink Cloud's widened by a day at each end: 8 days 10 minutes behind, 24 hours
  // 10 minutes ahead. The instruction's id is 2026-12-16T10:15:00Z; the receipt's 10:15:02.
  add('two honest clocks: the host 5 minutes slow opens an instruction from a device 6 minutes fast (11 minutes ahead)',
    'host', instruction.out.bytes, { open: 'instruction' }, { now: ms('2026-12-16T10:04:00Z') });
  add('two honest clocks: a device 20 minutes slow, its ids corrected after bad_time, opens the host\'s receipt',
    'phone', receipt.out.bytes, { open: 'receipt' }, { now: ms('2026-12-16T09:55:02Z') });
  add('the old end: the host 30 minutes ahead of Wink Cloud opens an instruction Wink Cloud took 7 days old and still holds',
    'host', instruction.out.bytes, { open: 'instruction' }, { now: ms('2026-12-23T10:50:00Z') });
  add('an id 10 minutes and 1 second ahead, which Wink Cloud would refuse, opens', 'host', re(instruction, { name: 'rf',
    id: '20261216T104001Z-0fff', files: [], document: instructionDocument('20261216T104001Z-0fff') }), { open: 'instruction' });
  add('an id at the old edge of the readers\' window (8 days 10 minutes) opens', 'host', instruction.out.bytes, { open: 'instruction' },
    { now: ms('2026-12-24T10:25:00Z') });
  add('an id older than the readers\' window', 'host', instruction.out.bytes, { drop: 'stale' }, { now: ms('2026-12-24T10:25:00Z') + 1 });
  add('an id at the far edge ahead (24 hours 10 minutes) opens', 'host', instruction.out.bytes, { open: 'instruction' },
    { now: ms('2026-12-15T10:05:00Z') });
  add('an id further ahead than the readers\' window: held, not dropped', 'host', instruction.out.bytes, { hold: 'future' },
    { now: ms('2026-12-15T10:05:00Z') - 1 });
  add('an id already acted on', 'host', instruction.out.bytes, { drop: 'seen' }, { seen: [instruction.s.id] });
  // The watermark, the time of the latest id the reader has forgotten. The host acted on ids up to
  // 2026-12-16T10:20:00Z; its clock jumped nine days ahead, it pruned them all, and its clock came back.
  const back = { latestForgotten: ms('2026-12-16T10:20:00Z') };
  add('a clock that jumped 9 days ahead and came back: an id acted on and forgotten is stale', 'host',
    instruction.out.bytes, { drop: 'stale' }, back);
  add('after the same jump and return, an id made after the return opens', 'host', re(instruction, { name: 'wa',
    id: '20261216T102500Z-0aaa', files: [], document: instructionDocument('20261216T102500Z-0aaa') }), { open: 'instruction' }, back);
  add('after the same jump and return, an id before the latest forgotten one, never seen, is stale', 'host', re(instruction,
    { name: 'wb', id: '20261216T101800Z-0bbb', files: [], document: instructionDocument('20261216T101800Z-0bbb') }), { drop: 'stale' }, back);
  add('an id at the watermark is stale', 'host', instruction.out.bytes, { drop: 'stale' }, { latestForgotten: ms('2026-12-16T10:15:00Z') });
  add('an id just after the watermark opens', 'host', instruction.out.bytes, { open: 'instruction' }, { latestForgotten: ms('2026-12-16T10:15:00Z') - 1 });
  add('a reader not among the recipients', 'page', receipt.out.bytes, { drop: 'not_addressed' });
  add('the host given a receipt', 'host', re(receipt, { name: 'rk', sender: 'phone', recipients: ['host'] }), { drop: 'wrong_kind' });
  add('a device given an instruction', 'phone', re(instruction, { name: 'ri', sender: 'host', recipients: ['phone'], files: [] }), { drop: 'wrong_kind' });
  add('a key wrapped for another recipient', 'phone', re(receipt, { name: 'rw', aadKid: 'page' }), { drop: 'cannot_open' });
  const padded = (doc, fn) => { const p = F.padDocument(utf8(doc)); fn?.(p); return p; };
  add('padding that is not zeros', 'phone', re(receipt, { name: 'pz', padded: padded(receipt.s.document, (p) => { p[p.length - 1] = 1; }) }), { drop: 'bad_padding' });
  add('padding longer than needed', 'phone', re(receipt, { name: 'pl', padded: F.padDocument(utf8(receipt.s.document), { total: 512 }) }), { drop: 'bad_padding' });
  add('a document that is not UTF-8', 'phone', re(receipt, { name: 'u8', document: '�', padded: (() => {
    const p = new Uint8Array(256); p.set(S.u32(1), 0); p[4] = 0xff; return p; })() }), { drop: 'bad_document' });
  add('an instruction whose document names another id', 'host', re(instruction, { name: 'di',
    document: instructionDocument('20261216T101500Z-ffff', JSON.parse(instruction.s.document).attachments) }), { drop: 'disagrees' });
  add('an instruction whose document names none of the header\'s files', 'host', re(instruction, { name: 'df',
    document: instructionDocument(instruction.s.id) }), { drop: 'disagrees' });
  add('a receipt whose state disagrees with the header', 'phone', re(done, { name: 'ds', state: 1 }), { drop: 'disagrees' });
  add('a receipt about another instruction', 'phone', re(receipt, { name: 'da', about: '20261216T101400Z-0001' }), { drop: 'disagrees' });
  add('an entry with an about in its header (its thread travels inside only)', 'phone',
    re(entry, { name: 'dt', about: '20261216T101400Z-0001' }), { drop: 'malformed' });
  // An instruction that follows another names it in `about`, as its document does.
  const cancellation = byName('cancellation from the phone, following its task');
  add('the host opens a cancellation whose about is the task it refers to', 'host', cancellation.out.bytes, { open: 'instruction' });
  add('a cancellation whose about is not what it refers to', 'host', re(cancellation, { name: 'ca', about: '20261216T101400Z-0001' }),
    { drop: 'disagrees' });
  add('a message with no about, though it follows its thread', 'host', re(cancellation, { name: 'cm', about: null,
    document: followUpDocument(cancellation.s.id, { kind: 'message', thread: '20261216T101500Z-3f2a', text: 'Also the icon.' }) }),
    { drop: 'disagrees' });
  add('a new task with an about', 'host', re(instruction, { name: 'na', about: '20261216T101400Z-0001' }), { drop: 'disagrees' });
  add('a presence no later than the one held', 'phone', presence.out.bytes, { drop: 'older_presence' }, { presenceAt: '2026-12-16T10:15:30Z' });
  // A receipt whose key for the phone was wrapped with a ct_X of order 8 and ss_X = 0.
  {
    const id = '20261216T101503Z-0bad';
    const doc = utf8(JSON.stringify({ id: instruction.s.id, state: 'received', at: '2026-12-16T10:15:03Z', by: 'My agent' }));
    const cek = T('cek low order');
    const wrap = S.hpkeSealCraftedX(P.phone.receiving.publicKey, ascii(F.INFO.cek), concat(CHANNEL, ascii(id), P.phone.signing.kid),
      cek, T('low order reader mseed'), X25519_ORDER8, new Uint8Array(32));
    const bytes = F.assemble({ kind: 2, state: 1, channel: CHANNEL, id, about: instruction.s.id, from: P.host.signing.kid,
      to: [P.phone.signing.kid], keys: concat(wrap.enc, wrap.ct), padded: F.padDocument(doc), cek, signer: P.host.signing }).bytes;
    add('a key wrapped with a ct_X of low order, which X-Wing draft-11 alone would open', 'phone', bytes, { drop: 'cannot_open' });
  }

  // What a device checks of the invitation it fetches.
  const secret = T('reader invitation secret', 16);
  const expires = NOW + 3600 * 1000;
  const invite = (over = {}) => F.invitation({ host: P.host.signing, hostReceiving: P.host.receiving, channel: CHANNEL,
    secret, expires, ...over });
  const refFor = (hostKid, sec = secret) => F.reference({ channel: CHANNEL, hostKid, secret: sec });
  const invitations = [];
  const inv = (name, reference, bytes, expect, now = NOW) => invitations.push({ name, reference, now, invitation: hex(bytes), expect });
  inv('opens', refFor(P.host.signing.kid), invite(), { open: true });
  inv('a reference in lower case', refFor(P.host.signing.kid).toLowerCase().replace('wink1-', 'WINK1-'), invite(), { drop: 'bad_reference' });
  inv('truncated', refFor(P.host.signing.kid), invite().subarray(0, 6648), { drop: 'malformed' });
  inv('format 2', refFor(P.host.signing.kid), mutate(invite(), (c) => { c[0] = 2; }), { drop: 'malformed' });
  inv('suite 2', refFor(P.host.signing.kid), mutate(invite(), (c) => { c[1] = 2; }), { drop: 'unknown_suite' });
  inv('role 2, signed by the host', refFor(P.host.signing.kid), invite({ role: 2 }), { drop: 'malformed' });
  inv('signed by the host for another channel than the reference\'s', refFor(P.host.signing.kid), invite({ channel: OTHER_CHANNEL }),
    { drop: 'wrong_channel' });
  const small = trivialEd25519(P.host);
  inv('the host\'s Ed25519 half of small order, the reference pinning that key (its signature passes a library alone: S14)',
    refFor(small.kid), invite({ host: small }), { drop: 'bad_key' });
  inv('the host\'s X25519 half of order 8', refFor(P.host.signing.kid), invite({ hostReceiving: withX25519(P.host, X25519_ORDER8) }), { drop: 'bad_key' });
  inv('a host key the reference does not pin', refFor(P.host.signing.kid), invite({ host: P.stranger.signing, hostReceiving: P.stranger.receiving }), { drop: 'wrong_host' });
  inv('not signed by the host', refFor(P.host.signing.kid), invite({ signer: P.stranger.signing }), { drop: 'bad_signature' });
  inv('another secret than the reference\'s', refFor(P.host.signing.kid, T('reader other secret', 16)), invite(), { drop: 'wrong_secret' });
  inv('expired', refFor(P.host.signing.kid), invite(), { drop: 'expired' }, expires);

  // What the host checks of an enrolment before it signs. It made two invitations: one it still holds the
  // secret of, and one an enrolment has already passed for (secret forgotten).
  const hostSecret = T('host enrolment secret', 16);
  const usedSecret = T('host used invitation secret', 16);
  const hostState = { now: NOW, invitations: [
    { id: hex(F.invitationId(hostSecret)), expires: NOW + 3600 * 1000, secret: hex(hostSecret) },
    { id: hex(F.invitationId(usedSecret)), expires: NOW + 3600 * 1000, secret: null },
  ] };
  const enrolFor = (over = {}) => F.enrolment({ channel: CHANNEL, secret: hostSecret, device: P.newcomer.signing,
    deviceReceiving: P.newcomer.receiving, hostReceiving: P.host.receiving, ...over }).bytes;
  const enrolments = [];
  const enr = (name, bytes, expect, st) => enrolments.push({ name, ...(st ? { state: st } : {}), enrolment: hex(bytes), expect });
  enr('passes', enrolFor(), { open: true });
  enr('truncated', enrolFor().subarray(0, 300), { drop: 'malformed' });
  enr('suite 2', mutate(enrolFor(), (c) => { c[1] = 2; }), { drop: 'unknown_suite' });
  enr('for another channel', enrolFor({ channel: OTHER_CHANNEL }), { drop: 'wrong_channel' });
  enr('an invitation the host did not make', enrolFor({ secret: T('host unknown secret', 16) }), { drop: 'unknown_invitation' });
  enr('an expired invitation, which Wink Cloud might still accept', enrolFor(), { drop: 'expired' },
    { invitations: [{ ...hostState.invitations[0], expires: NOW }, hostState.invitations[1]] });
  enr('a second enrolment once the secret is forgotten, which Wink Cloud might accept', enrolFor({ secret: usedSecret }), { drop: 'used' });
  enr('a wrong proof (Wink Cloud saw the tag, never the secret)', enrolFor({ proof: T('host wrong proof', 32) }), { drop: 'bad_proof' });
  enr('the device\'s X25519 half of order 8', enrolFor({ deviceReceiving: withX25519(P.newcomer, X25519_ORDER8) }), { drop: 'bad_key' });
  enr('signed by another key than the one it brings', enrolFor({ signer: P.stranger.signing }), { drop: 'bad_signature' });
  // The label, opened last: it must open, and once its zeros at the end are dropped, be UTF-8 with no zero.
  const label64 = (head) => { const b = new Uint8Array(64); b.set(head); return b; };
  enr('a label sealed to another key', enrolFor({ hostReceiving: P.stranger.receiving, label: 'Safari' }), { drop: 'bad_label' });
  enr('a label with a zero byte before its end', enrolFor({ labelBytes: label64(utf8('Safari\u0000on the iPhone')) }),
    { drop: 'bad_label' });
  enr('a label that is not UTF-8', enrolFor({ labelBytes: label64([0x53, 0x61, 0xff, 0x66]) }), { drop: 'bad_label' });
  enr('an empty label (64 zero bytes): passes', enrolFor({ labelBytes: new Uint8Array(64) }), { open: true });

  // A task's light with the host connected, from the receipts and step entries a device holds about it, in the
  // order it got them (a step entry is a `working` receipt; nothing lowers what was said before).
  const TASK = '20261216T101500Z-3f2a', OTHER = '20261216T101600Z-77c1';
  const r = (state, about = TASK) => ({ receipt: state, about }), st = (about = TASK) => ({ step: 'Reading the badge\'s layout.', about });
  const lights = [
    ['nothing yet: pending, no light of its own', [], 'pending'],
    ['received', [r('received')], 'yellow'],
    ['received, then a step', [r('received'), st()], 'green'],
    ['a step with no receipt: received and worked on', [st()], 'green'],
    ['a step, then a received: the received changes nothing', [st(), r('received')], 'green'],
    ['a `working` receipt with no step (handed to an agent)', [r('received'), r('working')], 'green'],
    ['a step, then done: finished, no light of its own', [st(), r('done')], 'finished'],
    ['done, then a step: the step changes nothing', [r('done'), st()], 'finished'],
    ['a step, then failed: finished, no light of its own', [st(), r('failed')], 'finished'],
    ['received, and a step about another task', [r('received'), st(OTHER)], 'yellow'],
  ].map(([name, held, expect]) => ({ name, task: TASK, held, expect }));
  // The order a device draws a conversation in.
  const ROOT = TASK, MSG = '20261216T101800Z-5e5e', NEXT = '20261216T101900Z-6f6f';
  const ent = (n, kind, text, about, at) => ({ id: `20261216T1020${String(n).padStart(2, '0')}Z-e0${String(n).padStart(2, '0')}`,
    thread: ROOT, at: `2026-12-16T10:${at}Z`, by: 'My agent', kind, text, about });
  const rc = (about, state, at, said) => ({ id: about, state, at: `2026-12-16T10:${at}Z`, by: 'My agent',
    ...(state === 'done' ? { reply: said } : state === 'failed' ? { reason: said } : {}) });
  const tests = 'Running the tests.';
  const conversations = [
    ['a step said of two of its instructions at once: drawn once',
      [ent(1, 'step', tests, ROOT, '20:00'), ent(2, 'step', tests, MSG, '20:00')], [], ['e01']],
    ['the same step said twice of the same instruction: drawn twice',
      [ent(1, 'step', tests, ROOT, '20:00'), ent(2, 'step', tests, ROOT, '25:00')], [], ['e01', 'e02']],
    ['a step said of two instructions, twice: drawn twice',
      [ent(1, 'step', tests, ROOT, '20:00'), ent(2, 'step', tests, MSG, '20:00'), ent(3, 'step', tests, ROOT, '25:00'),
        ent(4, 'step', tests, MSG, '25:00')], [], ['e01', 'e03']],
    ['the same words said of two instructions minutes apart: drawn twice',
      [ent(1, 'step', tests, ROOT, '20:00'), ent(2, 'step', tests, MSG, '25:00')], [], ['e01', 'e02']],
    ['a step said of two instructions, then of the first again in the same second: drawn twice',
      [ent(1, 'step', tests, ROOT, '20:00'), ent(2, 'step', tests, MSG, '20:00'), ent(3, 'step', tests, ROOT, '20:00')], [], ['e01', 'e03']],
    ['a step said of two instructions with a note between, all in one second: drawn three times',
      [ent(1, 'step', tests, ROOT, '20:00'), ent(2, 'note', 'One test is slow.', null, '20:00'), ent(3, 'step', tests, MSG, '20:00')],
      [], ['e01', 'e02', 'e03']],
    ['the same step with a note between: drawn twice',
      [ent(1, 'step', tests, ROOT, '20:00'), ent(2, 'note', 'One test is slow.', null, '21:00'), ent(3, 'step', tests, MSG, '22:00')],
      [], ['e01', 'e02', 'e03']],
    ['the answer at the second of the last step: after it',
      [ent(1, 'step', tests, ROOT, '20:00')], [rc(ROOT, 'done', '20:00', 'Fixed.')], ['e01', `answer:${ROOT}`]],
    ['a follow-up\'s answer before a later step of its root',
      [ent(1, 'step', tests, MSG, '20:00'), ent(2, 'step', 'Writing the fix.', ROOT, '20:01')], [rc(MSG, 'done', '20:00', 'It is the cache.')],
      ['e01', `answer:${MSG}`, 'e02']],
    ['a follow-up\'s reason from its failed receipt, at the receipt\'s time',
      [ent(1, 'step', tests, NEXT, '20:00'), ent(2, 'note', 'Back to the badge.', null, '20:10')],
      [rc(NEXT, 'failed', '20:05', 'The file is not in this project.')], ['e01', `answer:${NEXT}`, 'e02']],
    ['a receipt whose answer a reply entry gives: drawn once, as the entry',
      [ent(1, 'reply', 'Fixed.', ROOT, '20:00')], [rc(ROOT, 'done', '20:00', 'Fixed.')], ['e01']],
  ].map(([name, entries, receipts, drawn]) => ({ name, entries, receipts,
    drawn: drawn.map((d) => (d.startsWith('answer:') ? d : entries.find((x) => x.id.endsWith(`-e0${d.slice(1)}`)).id)) }));
  return { channel: hex(CHANNEL), state: base, readers, vectors: v, invitations, hostState, enrolments, lights, conversations };
}

// ── Check ─────────────────────────────────────────────────────────────────────────────────────────────────

async function check(dir) {
  const read = (n) => JSON.parse(readFileSync(join(dir, `${n}.json`), 'utf8'));
  const results = [];
  const expect = (what, ok) => { results.push({ what, ok: !!ok }); if (!ok) console.error(`FAIL ${what}`); };
  // A value that does not even parse or open is a failure of that check, not the end of the run.
  const attempt = (what, fn) => { try { return fn(); } catch (err) { expect(`${what}: ${err.message}`, false); } };

  // 0. The drafts' own known answers, through this tool's code.
  const kats = JSON.parse(readFileSync(join(here, 'kats.json'), 'utf8'));
  for (const [i, k] of kats.xwing.entries()) attempt(`X-Wing KAT ${i}`, () => {
    const key = S.receivingKey(unhex(k.seed));
    const w = S.hpkeSeal(key.publicKey, new Uint8Array(0), new Uint8Array(0), new Uint8Array(0), unhex(k.eseed));
    expect(`X-Wing KAT ${i} (${kats.xwing_draft}): public key, ciphertext, shared secret`,
      hex(key.publicKey) === k.pk && hex(w.enc) === k.ct && hex(w.sharedSecret) === k.ss);
  });
  for (const t of kats.composite.tests) attempt(`composite KAT ${t.tcId}`, () => {
    const sk = unhex(t.sk);
    const key = S.signingKey(sk.subarray(0, 32), sk.subarray(32));
    const m = unhex(kats.composite.m);
    expect(`composite KAT ${t.tcId} (${kats.composite_source}): public key from the private key`, hex(key.publicKey) === t.pk);
    expect(`composite KAT ${t.tcId}: s verifies (empty context)`, S.verify(key.publicKey, new Uint8Array(0), m, unhex(t.s)));
    expect(`composite KAT ${t.tcId}: sWithContext verifies`, S.verify(key.publicKey, unhex(kats.composite.ctx), m, unhex(t.sWithContext)));
    expect(`composite KAT ${t.tcId}: s refused under another context`, !S.verify(key.publicKey, unhex(kats.composite.ctx), m, unhex(t.s)));
  });

  // 1. The files are what this tool makes, byte for byte.
  const tmp = join(dir, '..', `.check-${process.pid}`);
  try {
    const names = generate(tmp);
    const changed = thawed(dir);
    expect('the vector files match SHA256SUMS, and it is the one frozen', changed.length === 0);
    for (const n of names) {
      expect(`${n}.json regenerates byte for byte`, readFileSync(join(dir, `${n}.json`), 'utf8') === readFileSync(join(tmp, `${n}.json`), 'utf8'));
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }

  const keys = read('keys');
  const P = Object.fromEntries(keys.vectors.map((k) => [k.name, { signing: unhex(k.signingPublicKey),
    kid: unhex(k.kid), receiving: unhex(k.receivingPublicKey), xwingSeed: unhex(k.xwingSeed) }]));

  // 2. Opening every envelope as its recipients do, and the checks a reader makes.
  for (const v of read('envelopes').vectors) attempt(`«${v.name}»`, () => {
    const e = F.parseEnvelope(unhex(v.envelope));
    expect(`${v.name}: signature by ${v.sender}`, S.verify(P[v.sender].signing, F.LABELS.envelope, e.signed, e.signature));
    expect(`${v.name}: header and body as given`, hex(e.header) === v.header && hex(e.body) === v.body);
    e.to.forEach((k, i) => {
      const r = v.recipients[i];
      const cek = S.hpkeOpen(P[r.name].xwingSeed, e.keys[i].enc, ascii(F.INFO.cek), concat(e.channel, ascii(e.id), k), e.keys[i].wrapped);
      const doc = fromUtf8(F.unpadDocument(S.aesOpen(cek, new Uint8Array(12), e.header, e.body)));
      expect(`${v.name}: ${r.name} opens it`, doc === v.document);
    });
  });

  // 3. Files.
  for (const v of read('files').vectors) {
    const plain = Uint8Array.from({ length: v.plaintextSize }, (_, i) => i % 251);
    const sealed = S.sealFile(unhex(v.key), plain);
    expect(`file ${v.name}: hash and size`, hex(sealed.sha256) === v.sha256 && sealed.ciphertext.length === v.ciphertextSize);
    expect(`file ${v.name}: opens`, S.equal(S.openFile(unhex(v.key), sealed.ciphertext), plain));
  }

  // 4. Pairing.
  attempt('pairing', () => {
    const pv = Object.fromEntries(read('pairing').vectors.map((x) => [x.name, x]));
    const inv = F.parseInvitation(unhex(pv.invitation.bytes));
    expect('invitation: signed by the host', S.verify(inv.hostSigning, F.LABELS.invitation, inv.signed, inv.signature));
    const ref = F.parseReference(pv.invitation.reference);
    expect('invitation: the reference pins the host', S.equal(S.kid(inv.hostSigning), ref.hostKid) && S.equal(ref.hostKid, P.host.kid));
    expect('invitation: its id is the secret\'s', hex(F.invitationId(ref.secret)) === hex(inv.id));
    expect('invitation: it holds the hash of the cloud tag', S.equal(S.sha256(F.cloudTag(ref.secret)), inv.tagHash));
    const enr = F.parseEnrolment(unhex(pv.enrolment.bytes));
    expect('enrolment: signed by the new device', S.verify(enr.signing, F.LABELS.enrol, enr.signed, enr.signature));
    expect('enrolment: Wink Cloud checks the tag', S.equal(S.sha256(enr.tag), inv.tagHash));
    const proof = S.hmac(S.sha256, ref.secret, concat(ascii(F.PROOF_LABEL), S.u8(0), enr.channel, enr.invitation, enr.signing, enr.receiving));
    expect('enrolment: the host checks the proof', S.equal(proof, enr.proof));
    const label = S.hpkeOpen(P.host.xwingSeed, enr.label.subarray(0, S.SIZES.enc), ascii(F.INFO.label), concat(enr.channel, enr.device), enr.label.subarray(S.SIZES.enc));
    expect('enrolment: the host reads the label, padded to 64 bytes', label.length === 64 && F.unpadLabel(label) === pv.enrolment.label
      && enr.label.length === F.SEALED_LABEL);
    const cert = F.parseCertificate(unhex(pv.certificate.bytes));
    expect('certificate: signed by the host', S.verify(P.host.signing, F.LABELS.certificate, cert.signed, cert.signature));
    expect('certificate: the enrolled keys', S.equal(cert.signing, enr.signing) && S.equal(cert.receiving, enr.receiving) && S.equal(cert.device, enr.device));
    const sp = F.parseSessionProof(unhex(pv['session proof'].bytes));
    expect('session proof: signed by the phone, for Wink Cloud\'s origin', S.verify(P.phone.signing, F.LABELS.session, sp.signed, sp.signature)
      && sp.origin === pv['session proof'].origin);
    const cr = unhex(pv['channel request'].bytes);
    expect('channel request: signed by the host', S.verify(cr.subarray(2, 2 + S.SIZES.signingPublicKey), F.LABELS.channel,
      cr.subarray(0, cr.length - S.SIZES.signature), cr.subarray(cr.length - S.SIZES.signature)));
    expect('reference: a lower-case or padded reference is refused', [pv.invitation.reference.toLowerCase(), `${pv.invitation.reference}=`]
      .every((x) => { try { F.parseReference(x); return false; } catch { return true; } }));
  });
  for (const o of read('pairing').origins) {
    for (const [build, want] of [['release', o.origin], ['development', o.development]]) {
      let got = null;
      try { got = F.canonicalOrigin(o.address, { development: build === 'development' }); } catch (err) { if (!(err instanceof F.Malformed)) throw err; }
      expect(`origin «${o.name}», a ${build} build: ${want ?? 'refused'}`, got === want);
    }
  }

  // 5. Signatures alone.
  const prim = read('primitives');
  for (const s of prim.signatures) {
    const pk = s.signingPublicKey ? unhex(s.signingPublicKey) : P[s.signer].signing;
    expect(`signature ${s.name}: ${s.valid ? 'valid' : 'refused'}`,
      S.verify(pk, s.labelHex ? unhex(s.label) : s.label, unhex(s.data), unhex(s.signature)) === s.valid);
  }
  const seedOf = Object.fromEntries(keys.vectors.map((k) => [k.name, unhex(k.xwingSeed)]));
  for (const h of prim.hpkeRefusals) {
    let opened = false;
    try { opened = S.equal(S.hpkeOpen(seedOf[h.recipient], unhex(h.enc), unhex(h.info), unhex(h.aad), unhex(h.ct)), unhex(h.plaintext)); } catch { opened = false; }
    expect(`HPKE «${h.name}»: ${h.valid ? 'opens' : 'refused'}`, opened === h.valid);
  }
  for (const k of prim.sealRefusals) {
    let sealed = true;
    try { S.hpkeSeal(unhex(k.receivingPublicKey), new Uint8Array(0), new Uint8Array(0), new Uint8Array(1), T('seal refusal', 64)); } catch { sealed = false; }
    expect(`seal to «${k.name}»: refused`, !sealed && S.receivingKeyProblem(unhex(k.receivingPublicKey)) !== null);
  }

  // 6. The readers' answers.
  const rd = read('readers');
  const seeds = Object.fromEntries(keys.vectors.map((k) => [k.name, unhex(k.xwingSeed)]));
  for (const v of rd.vectors) attempt(`reader «${v.name}»`, () => {
    const st = { ...rd.state, ...(v.state ?? {}) };
    const r = rd.readers[v.reader];
    const got = openAs({ kid: hex(P[v.reader].kid), role: r.role, channel: unhex(rd.channel), now: st.now,
      xwingSeed: seeds[v.reader], senders: Object.fromEntries(r.senders.map((n) => [hex(P[n].kid), P[n].signing])),
      seen: st.seen, latestForgotten: st.latestForgotten, presenceAt: st.presenceAt }, unhex(v.envelope));
    const ok = v.expect.open ? got.open && got.kind === v.expect.open && (v.expect.presenceAt === undefined || got.presenceAt === v.expect.presenceAt)
      && JSON.stringify(got.entries) === JSON.stringify(v.expect.entries)
      : v.expect.hold ? got.hold === v.expect.hold : got.drop === v.expect.drop;
    const said = v.expect.open ? `opens (${v.expect.open})` : v.expect.hold ? `holds (${v.expect.hold})` : `drops (${v.expect.drop})`;
    expect(`reader ${v.reader}: «${v.name}»: ${said}`, ok);
    if (!ok) console.error('  got', JSON.stringify(got));
  });

  for (const v of rd.invitations) attempt(`invitation «${v.name}»`, () => {
    const got = readInvitation(v.reference, unhex(v.invitation), v.now);
    const ok = v.expect.open ? got.open === true : got.drop === v.expect.drop;
    expect(`device reading an invitation: «${v.name}»: ${v.expect.open ? 'opens' : `drops (${v.expect.drop})`}`, ok);
    if (!ok) console.error('  got', JSON.stringify(got));
  });

  for (const v of rd.conversations) attempt(`conversation «${v.name}»`, () => {
    const got = drawnConversation(v.entries, v.receipts);
    const ok = JSON.stringify(got) === JSON.stringify(v.drawn);
    expect(`a conversation drawn: «${v.name}»`, ok);
    if (!ok) console.error('  got', JSON.stringify(got));
  });

  for (const v of rd.lights) attempt(`light «${v.name}»`, () => {
    const got = taskLight(v.held, v.task);
    expect(`a task's light: «${v.name}»: ${v.expect}`, got === v.expect);
    if (got !== v.expect) console.error('  got', got);
  });

  for (const v of rd.enrolments) attempt(`host enrolment «${v.name}»`, () => {
    const st = { ...rd.hostState, ...(v.state ?? {}) };
    const host = { channel: unhex(rd.channel), now: st.now, xwingSeed: seeds.host,
      invitations: Object.fromEntries(st.invitations.map((x) =>
      [x.id, { expires: x.expires, secret: x.secret && unhex(x.secret) }])) };
    const got = hostChecksEnrolment(host, unhex(v.enrolment));
    const ok = v.expect.open ? got.open === true : got.drop === v.expect.drop;
    expect(`host checking an enrolment: «${v.name}»: ${v.expect.open ? 'passes' : `drops (${v.expect.drop})`}`, ok);
    if (!ok) console.error('  got', JSON.stringify(got));
  });

  // 7. The same values through other implementations.
  try { for (const r of await crossCheck(dir)) expect(r.what, r.ok); } catch (err) { expect(`cross-check: ${err.message}`, false); }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`${results.length - failed} of ${results.length} checks passed`);

  // 8. The independent check, counted on its own.
  const ind = await independentCheck(dir);
  for (const f of ind.failures) console.error(`FAIL (independent) ${f}`);
  console.log(`${ind.pass} of ${ind.pass + ind.failures.length} independent checks passed`);
  return failed === 0 && ind.failures.length === 0;
}

// ── Main ──────────────────────────────────────────────────────────────────────────────────────────────────

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? resolve(args[i + 1]) : DEFAULT_DIR; };
  if (cmd === 'generate') {
    const dir = opt('--out');
    // Keep the frozen manifest independent of regeneration. A fresh export needs the same
    // reference, but regenerating JSON must never replace a manifest that is already there.
    if (dir !== DEFAULT_DIR && !existsSync(join(dir, 'SHA256SUMS'))) {
      mkdirSync(dir, { recursive: true });
      copyFileSync(join(DEFAULT_DIR, 'SHA256SUMS'), join(dir, 'SHA256SUMS'), constants.COPYFILE_EXCL);
    }
    console.log(`wrote ${generate(dir).map((n) => `${n}.json`).join(', ')} to ${dir}`);
  } else if (cmd === 'check') {
    process.exit((await check(opt('--dir'))) ? 0 : 1);
  } else {
    console.error('usage: node vectors.mjs generate [--out <dir>] | check [--dir <dir>]');
    process.exit(2);
  }
}
