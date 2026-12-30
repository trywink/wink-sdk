#!/usr/bin/env node
// A second reading of the test vectors, written from the tables of docs/SEALED-FORMAT.md alone, on Node's own
// cryptography (OpenSSL). It imports nothing of this folder: the writer's layout (formats.mjs) is not trusted to check
// itself. It covers every vector file.
//
//   node independent-check.mjs [<dir of docs/vectors/sealed-1>]

import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, domainToASCII } from 'node:url';

const H = (s) => Buffer.from(s, 'hex');
const A = (s) => Buffer.from(s, 'utf8');
const cat = (...b) => Buffer.concat(b.map((x) => Buffer.from(x)));
const subtle = globalThis.crypto.subtle;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();

// X-Wing, from the 32-byte seed expanded by SHAKE256 to 96 bytes (d ‖ z for ML-KEM-768, then X25519's scalar).
const DER = { x25519sk: '302e020100300506032b656e04220420', x25519pk: '302a300506032b656e032100',
  ed25519sk: '302e020100300506032b657004220420', ed25519pk: '302a300506032b6570032100' };
const key = (prefix, raw, type) => (type === 'pkcs8' ? crypto.createPrivateKey : crypto.createPublicKey)({ key: cat(H(prefix), raw), format: 'der', type });
async function xwing(seed) {
  const x = crypto.createHash('shake256', { outputLength: 96 }).update(seed).digest();
  const kem = await subtle.importKey('raw-seed', x.subarray(0, 64), { name: 'ML-KEM-768' }, true, ['decapsulateBits']);
  const pkM = Buffer.from(await subtle.exportKey('raw-public', await subtle.getPublicKey(kem, ['encapsulateBits'])));
  const xsk = key(DER.x25519sk, x.subarray(64), 'pkcs8');
  const pkX = Buffer.from(crypto.createPublicKey(xsk).export({ format: 'jwk' }).x, 'base64url');
  return {
    pk: cat(pkM, pkX),
    async decap(enc) {
      if (enc.length !== 1120) throw new Error('enc length');
      const ssM = Buffer.from(await subtle.decapsulateBits({ name: 'ML-KEM-768' }, kem, enc.subarray(0, 1088)));
      const ctX = enc.subarray(1088);
      const ssX = crypto.diffieHellman({ privateKey: xsk, publicKey: key(DER.x25519pk, ctX, 'spki') });
      return crypto.createHash('sha3-256').update(cat(ssM, ssX, ctX, pkX, H('5c2e2f2f5e5c'))).digest();
    },
  };
}
// RFC 9180 base mode with suite_id "HPKE" ‖ 0x647A ‖ 0x0001 ‖ 0x0002.
const SID = cat(A('HPKE'), H('647a00010002'));
const hm = (k, m) => crypto.createHmac('sha256', k).update(m).digest();
const lx = (salt, label, ikm) => hm(salt, cat(A('HPKE-v1'), SID, A(label), ikm));
const le = (prk, label, info, L) => {
  const i0 = cat(Buffer.from([L >> 8, L & 255]), A('HPKE-v1'), SID, A(label), info);
  let t = Buffer.alloc(0), out = Buffer.alloc(0);
  for (let i = 1; out.length < L; i++) { t = hm(prk, cat(t, i0, [i])); out = cat(out, t); }
  return out.subarray(0, L);
};
function gcmOpen(k, n, aad, ct) {
  const d = crypto.createDecipheriv('aes-256-gcm', k, n); d.setAAD(aad); d.setAuthTag(ct.subarray(ct.length - 16));
  return cat(d.update(ct.subarray(0, ct.length - 16)), d.final());
}
async function unwrap(x, info, aad, wrapped) { // enc ‖ AES-256-GCM(key, base_nonce, aad, pt)
  if (xLowOrder(wrapped.subarray(1088, 1120))) throw new Error('ct_X of low order');
  const ss = await x.decap(wrapped.subarray(0, 1120));
  const e = Buffer.alloc(0);
  const ctx = cat([0], lx(e, 'psk_id_hash', e), lx(e, 'info_hash', info));
  const secret = lx(ss, 'secret', e);
  return gcmOpen(le(secret, 'key', ctx, 32), le(secret, 'base_nonce', ctx, 12), aad, wrapped.subarray(1120));
}
// Ed25519 points with BigInt, to check a key's Ed25519 half (canonical, not of small order, torsion-free) without any
// library's own view of it.
const EP = (1n << 255n) - 19n, EL = (1n << 252n) + 27742317777372353535851937790883648493n;
const md = (a) => ((a % EP) + EP) % EP;
const pw = (b, e) => { let r = 1n; b = md(b); for (; e > 0n; e >>= 1n, b = md(b * b)) if (e & 1n) r = md(r * b); return r; };
const ED = md(-121665n * pw(121666n, EP - 2n));
const SQRTM1 = pw(2n, (EP - 1n) / 4n);
const leInt = (b) => [...b].reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);
function edDecode(b) { // null unless canonical: y < p, a square root exists, and not x = 0 with the sign bit set
  const sign = b[31] >> 7; const y = leInt(b) & ((1n << 255n) - 1n);
  if (y >= EP) return null;
  const u = md(y * y - 1n), v = md(ED * y * y + 1n);
  let x = md(u * pw(v, 3n) * pw(u * pw(v, 7n), (EP - 5n) / 8n));
  if (md(v * x * x) !== u) { if (md(v * x * x) === md(-u)) x = md(x * SQRTM1); else return null; }
  if (x === 0n && sign) return null;
  if (Number(x & 1n) !== sign) x = md(-x);
  return [x, y, 1n, md(x * y)];
}
function edAdd([X1, Y1, Z1, T1], [X2, Y2, Z2, T2]) {
  const a = md((Y1 - X1) * (Y2 - X2)), b = md((Y1 + X1) * (Y2 + X2)), c = md(2n * ED * T1 * T2), d = md(2n * Z1 * Z2);
  const e = b - a, f = d - c, g = d + c, h = b + a;
  return [md(e * f), md(g * h), md(f * g), md(e * h)];
}
function edMul(P, n) { let R = [0n, 1n, 1n, 0n]; for (; n > 0n; n >>= 1n, P = edAdd(P, P)) if (n & 1n) R = edAdd(R, P); return R; }
const edIsIdentity = ([X, Y, Z]) => X === 0n && Y === Z;
function edKeyProblem(b) {
  const A = edDecode(b);
  if (!A) return 'not canonical';
  if (edIsIdentity(edMul(A, 8n))) return 'small order';
  if (!edIsIdentity(edMul(A, EL))) return 'not torsion-free';
  return null;
}
const X_LOW = [0n, 1n, EP - 1n, 325606250916557431795983626356110631294008115727848805560023387167927233504n,
  39382357235489614581723060781553021112529911719440698176882885853963445705823n];
const xLowOrder = (b) => X_LOW.includes((leInt(b) & ((1n << 255n) - 1n)) % EP);
function mlkemModulusOk(ek) {
  for (let i = 0; i < 1152; i += 3) if ((ek[i] | ((ek[i + 1] & 15) << 8)) >= 3329 || ((ek[i + 1] >> 4) | (ek[i + 2] << 4)) >= 3329) return false;
  return true;
}
const signingProblem = (pk) => (pk.length !== 1984 ? 'length' : edKeyProblem(pk.subarray(1952)));
const receivingProblem = (pk) => (pk.length !== 1216 ? 'length' : !mlkemModulusOk(pk) ? 'ml-kem modulus' : xLowOrder(pk.subarray(1184)) ? 'x25519 low order' : null);

// The composite signature, both halves.
const PREFIX = A('CompositeAlgorithmSignatures2025'), LBL = A('COMPSIG-MLDSA65-Ed25519-SHA512');
async function verify(pk, ctx, data, sig) {
  if (pk.length !== 1984 || sig.length !== 3373 || ctx.length > 255) return false;
  const A = edDecode(pk.subarray(1952));
  if (!A || edIsIdentity(edMul(A, 8n))) return false; // A canonical and not of small order, whatever OpenSSL says
  return libraryVerify(pk, ctx, data, sig);
}
async function libraryVerify(pk, ctx, data, sig) {
  const m = cat(PREFIX, LBL, [ctx.length], ctx, crypto.createHash('sha512').update(data).digest());
  try {
    const mk = await subtle.importKey('raw-public', pk.subarray(0, 1952), { name: 'ML-DSA-65' }, false, ['verify']);
    const a = await subtle.verify({ name: 'ML-DSA-65', context: LBL }, mk, sig.subarray(0, 3309), m);
    const b = crypto.verify(null, m, key(DER.ed25519pk, pk.subarray(1952), 'spki'), sig.subarray(3309));
    return a && b;
  } catch { return false; }
}
const kid = (pk) => sha256(pk).subarray(0, 16);
const ID = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}$/;
// The origin of a configured address (RFC 6454, section 6.2), read by hand: lower-case scheme, host by IDNA to its
// A-label, an IPv6 literal as RFC 5952 writes it, the port only when not the scheme's default; null when refused.
function originOf(address, development = false) {
  if (/[\0- \x7f\\]/.test(address)) return null; // spaces, control characters, backslashes: one spelling only
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/.exec(address);
  if (!m) return null;
  const scheme = m[1].toLowerCase(); const dflt = { https: 443, http: 80 }[scheme];
  if (!dflt || m[2].includes('@')) return null;
  let host, port;
  const v6 = /^\[([0-9A-Fa-f:]+)\](?::(\d*))?$/.exec(m[2]);
  if (v6) {
    const text = ipv6(v6[1]); // hexadecimal digits and colons only: a dotted part is refused above
    if (text === null) return null;
    host = `[${text}]`; port = v6[2];
    if (/^\[::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}\]$/.test(host)) return null; // IPv4-mapped, on the address in its one form
  } else {
    if (m[2].startsWith('[')) return null;
    const i = m[2].lastIndexOf(':');
    const written = i < 0 ? m[2] : m[2].slice(0, i);
    // ASCII letters, digits, '-', '_' and '.', and characters outside ASCII; no trailing dot
    if ([...written].some((c) => c.charCodeAt(0) < 128 && !/[A-Za-z0-9._-]/.test(c)) || written.endsWith('.')) return null;
    const labels = written.split('.');
    const ascii = [...written].every((c) => c.charCodeAt(0) < 128);
    { // an IPv4 address to a parser (its last label a number) only as four decimal octets, no leading zeros
      const last = labels[labels.length - 1];
      const numeric = /^[0-9]+$/.test(last) || /^0x[0-9a-f]*$/i.test(last);
      const octet = (x) => /^(0|[1-9][0-9]{0,2})$/.test(x) && Number(x) <= 255;
      if (numeric && !(labels.length === 4 && labels.every(octet))) return null;
    }
    host = domainToASCII(written); port = i < 0 ? undefined : m[2].slice(i + 1);
    if (!host) return null;
    if (!ascii) { // a host outside ASCII: kept label for label, a label outside ASCII only as its xn-- form
      const parsed = host.split('.');
      if (parsed.length !== labels.length) return null;
      for (let k = 0; k < labels.length; k++) {
        const own = labels[k].toLowerCase();
        if ([...own].every((c) => c.charCodeAt(0) < 128) ? own !== parsed[k] : !parsed[k].startsWith('xn--')) return null;
      }
    }
  }
  if (port !== undefined && !/^[0-9]*$/.test(port)) return null; // a port of ASCII digits only (not `+80`)
  port = port ? Number(port) : dflt;
  if (!Number.isInteger(port) || port > 65535) return null;
  const loopback = host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
  const q = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  const lan = q ? (+q[1] === 10 || (+q[1] === 172 && +q[2] >= 16 && +q[2] <= 31) || (+q[1] === 192 && +q[2] === 168) || (+q[1] === 169 && +q[2] === 254))
    : host.startsWith('[') ? (parseInt(host.slice(1).split(':')[0], 16) & 0xfe00) === 0xfc00 && host.slice(1).split(':')[0].length === 4
      : /^[^.].*\.local$/.test(host);
  if (scheme === 'http' && !loopback && !(development && lan)) return null;
  return `${scheme}://${host}${port === dflt ? '' : `:${port}`}`;
}
function ipv6(s) {
  const [head, tail] = s.includes('::') ? s.split('::') : [s, null];
  const h = head ? head.split(':') : []; const t = tail ? tail.split(':') : [];
  if (s.split('::').length > 2 || (tail !== null && h.length + t.length > 7)) return null;
  const all = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (all.length !== 8 || !all.every((x) => /^[0-9a-f]{1,4}$/i.test(x))) return null;
  const g = all.map((x) => parseInt(x, 16).toString(16));
  let best = -1, len = 0;
  for (let i = 0; i < 8;) {
    if (g[i] !== '0') { i++; continue; }
    let j = i; while (j < 8 && g[j] === '0') j++;
    if (j - i >= 2 && j - i > len) { best = i; len = j - i; }
    i = j;
  }
  return best < 0 ? g.join(':') : `${g.slice(0, best).join(':')}::${g.slice(best + len).join(':')}`;
}

function idTime(s) {
  const t = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(9, 11), +s.slice(11, 13), +s.slice(13, 15));
  return new Date(t).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z' === s.slice(0, 16) ? t : NaN;
}

// The envelope's table, read field by field; and its layout rules, as an error code (null: none).
function parse(b) {
  let o = 0; const take = (n) => { if (o + n > b.length) throw new Error('short'); const r = b.subarray(o, o + n); o += n; return r; };
  const e = {};
  e.magic = take(4).toString('latin1'); e.format = take(1)[0]; e.suite = take(1)[0];
  if (e.magic !== 'wink') return { error: 'malformed' };
  if (e.format !== 1) return { error: 'unsupported_format' };
  if (e.suite !== 1) return { error: 'unsupported_suite' };
  e.kind = take(1)[0]; e.state = take(1)[0];
  e.channel = take(16); e.idRaw = take(21); e.id = e.idRaw.toString('latin1'); e.aboutRaw = take(21); e.from = take(16);
  const r = take(1)[0]; e.to = []; for (let i = 0; i < r; i++) e.to.push(take(16));
  const f = take(1)[0]; e.files = []; for (let i = 0; i < f; i++) e.files.push({ id: take(16), size: Number(take(8).readBigUInt64BE()), flags: take(1)[0] });
  e.keys = []; for (let i = 0; i < r; i++) e.keys.push(take(1168));
  e.L = take(4).readUInt32BE(); e.headerLen = o; e.header = b.subarray(0, o);
  if (e.L > 65552) return { error: 'too_large' };
  if (e.L < 272 || (e.L - 16) % 256 !== 0) return { error: 'malformed' };
  e.body = take(e.L); e.sig = take(3373); e.left = b.length - o;
  return e;
}
function layout(b) {
  if (b.length > 131072) return 'too_large';
  let e;
  try { e = parse(b); } catch { return 'malformed'; }
  if (e.error) return e.error;
  const zero = (x) => x.every((y) => y === 0);
  const idOk = (raw) => ID.test(raw.toString('latin1')) && !Number.isNaN(idTime(raw.toString('latin1')));
  const hasAbout = !zero(e.aboutRaw);
  const bad = e.left !== 0 || e.kind < 1 || e.kind > 4 || e.to.length < 1 || e.to.length > 32 || e.files.length > 32
    || !idOk(e.idRaw) || (hasAbout && !idOk(e.aboutRaw)) || (e.kind === 2 ? !hasAbout : e.kind !== 1 && hasAbout)
    || (e.kind === 2 ? !(e.state === 1 || e.state === 2) : e.state !== 0) || (e.kind !== 1 && e.files.length > 0)
    || e.files.some((x) => x.flags > 1)
    || new Set(e.to.map((x) => x.toString('hex'))).size !== e.to.length
    || new Set(e.files.map((x) => x.id.toString('hex'))).size !== e.files.length;
  return bad ? 'malformed' : null;
}

export async function independentCheck(dir, other) {
  const read = (n) => JSON.parse(readFileSync(join(dir, `${n}.json`), 'utf8'));
  let pass = 0; const failures = [];
  const ok = (what, cond) => { if (cond) pass++; else failures.push(what); };
  const keys = Object.fromEntries(read('keys').vectors.map((k) => [k.name, k]));
  const X = {}; for (const [n, k] of Object.entries(keys)) X[n] = await xwing(H(k.xwingSeed));
  const ch = H(read('keys').channel);
  const KIND = { instruction: 1, receipt: 2, entry: 3, presence: 4 };
  const RSTATE = { received: 1, working: 1, done: 2, failed: 2 };

  for (const k of Object.values(keys)) {
    ok(`${k.name}: X-Wing public key from its seed`, X[k.name].pk.equals(H(k.receivingPublicKey)));
    ok(`${k.name}: key id`, kid(H(k.signingPublicKey)).equals(H(k.kid)));
  }

  // 1. Envelopes, read from the bytes alone.
  for (const v of read('envelopes').vectors) {
    const b = H(v.envelope); const e = parse(b); const n = v.name;
    ok(`${n}: layout rules hold`, layout(b) === null);
    ok(`${n}: magic, format 1, suite 1, kind`, e.magic === 'wink' && e.format === 1 && e.suite === 1 && e.kind === KIND[v.kind]);
    ok(`${n}: state`, e.state === (v.kind === 'receipt' ? v.state : 0));
    ok(`${n}: channel and id`, e.channel.equals(ch) && e.id === v.id && ID.test(e.id));
    ok(`${n}: about`, v.about ? e.aboutRaw.toString('latin1') === v.about : e.aboutRaw.equals(Buffer.alloc(21)));
    ok(`${n}: from is the sender's kid`, e.from.equals(kid(H(keys[v.sender].signingPublicKey))));
    ok(`${n}: header is 88 + 1184·r + 25·f`, e.headerLen === 88 + 1184 * e.to.length + 25 * e.files.length);
    ok(`${n}: nothing left over`, e.left === 0 && b.length === e.headerLen + e.L + 3373);
    ok(`${n}: signature over offset 0 to the end of the body`, await verify(H(keys[v.sender].signingPublicKey), A('wink/sealed/1 envelope'), b.subarray(0, e.headerLen + e.L), e.sig));
    for (let i = 0; i < e.to.length; i++) {
      const name = Object.keys(keys).find((k) => H(keys[k].kid).equals(e.to[i]));
      const cek = await unwrap(X[name], A('wink/sealed/1 cek'), cat(e.channel, e.idRaw, e.to[i]), e.keys[i]);
      const padded = gcmOpen(cek, Buffer.alloc(12), e.header, e.body);
      const len = padded.readUInt32BE(0);
      const padOk = padded.length === Math.max(256, Math.ceil((4 + len) / 256) * 256) && padded.subarray(4 + len).every((x) => x === 0);
      ok(`${n}: ${name} opens the body; padding minimal and zero`, padOk && padded.subarray(4, 4 + len).toString('utf8') === v.document);
    }
  }

  // 2. Files: chunk i under the nonce 7 zeros ‖ u32(i) ‖ u8(last), no aad; SHA-256 of the ciphertext.
  for (const f of read('files').vectors) {
    const plain = Buffer.from(Uint8Array.from({ length: f.plaintextSize }, (_, i) => i % 251));
    const count = Math.max(1, Math.ceil(plain.length / 1048576));
    const parts = [];
    for (let i = 0; i < count; i++) {
      const nonce = cat(Buffer.alloc(7), [i >>> 24, (i >>> 16) & 255, (i >>> 8) & 255, i & 255], [i === count - 1 ? 1 : 0]);
      const c = crypto.createCipheriv('aes-256-gcm', H(f.key), nonce);
      parts.push(cat(c.update(plain.subarray(i * 1048576, (i + 1) * 1048576)), c.final(), c.getAuthTag()));
    }
    const ct = cat(...parts);
    ok(`file ${f.name}: size and SHA-256`, ct.length === f.ciphertextSize && sha256(ct).toString('hex') === f.sha256);
    if (f.ciphertext) ok(`file ${f.name}: ciphertext`, ct.toString('hex') === f.ciphertext);
  }

  // 3. Pairing.
  const pv = Object.fromEntries(read('pairing').vectors.map((x) => [x.name, x]));
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const ref = pv.invitation.reference;
  ok('reference: WINK1- and 83 characters', ref.startsWith('WINK1-') && ref.length === 83 && /^[A-Z2-7]+$/.test(ref.slice(6)));
  let bits = 0, val = 0n; const rb = [];
  for (const c of ref.slice(6)) { val = (val << 5n) | BigInt(B32.indexOf(c)); bits += 5; if (bits >= 8) { rb.push(Number((val >> BigInt(bits - 8)) & 255n)); bits -= 8; } }
  ok('reference: the 1 bit left over is zero', (val & ((1n << BigInt(bits)) - 1n)) === 0n);
  const refb = Buffer.from(rb);
  ok('reference: 48 bytes, channel ‖ host kid ‖ secret', refb.length === 48 && refb.subarray(0, 16).equals(ch) && refb.subarray(16, 32).equals(H(keys.host.kid)));
  const secret = refb.subarray(32);
  const invId = sha256(cat(A('wink/sealed/1 invitation id'), [0], secret)).subarray(0, 16);
  const tag = hm(secret, A('wink/sealed/1 cloud tag')).subarray(0, 16);
  const inv = H(pv.invitation.bytes);
  ok('invitation: 4 + 16 + 16 + 8 + 32 + 1984 + 1216 + 3373 bytes', inv.length === 6649);
  ok('invitation: format, suite, role, uses, channel, id', inv[0] === 1 && inv[1] === 1 && inv[2] === 1 && inv[3] === 1 && inv.subarray(4, 20).equals(ch) && inv.subarray(20, 36).equals(invId));
  ok('invitation: expires (ms)', Number(inv.subarray(36, 44).readBigUInt64BE()) === pv.invitation.expires);
  ok('invitation: SHA-256 of the cloud tag', inv.subarray(44, 76).equals(sha256(tag)));
  const hostSig = inv.subarray(76, 76 + 1984);
  ok('invitation: the host key, pinned by the reference kid', kid(hostSig).equals(refb.subarray(16, 32)) && inv.subarray(76 + 1984, 76 + 3200).equals(H(keys.host.receivingPublicKey)));
  ok('invitation: signature', await verify(hostSig, A('wink/sealed/1 invitation'), inv.subarray(0, 76 + 3200), inv.subarray(76 + 3200)));

  const en = H(pv.enrolment.bytes); let o = 0; const t = (n) => en.subarray(o, (o += n));
  const ef = { format: t(1)[0], suite: t(1)[0], channel: t(16), inv: t(16), tag: t(16), sp: t(1984), rp: t(1216), proof: t(32) };
  ef.label = t(1200); const signedEnd = o; ef.sig = t(3373); // the label sealed at its fixed 64 bytes
  ok('enrolment: layout, nothing left over', ef.format === 1 && ef.suite === 1 && ef.channel.equals(ch) && ef.inv.equals(invId) && o === en.length && en.length === 7855);
  ok('enrolment: the tag Wink Cloud checks', ef.tag.equals(tag) && sha256(ef.tag).equals(inv.subarray(44, 76)));
  ok('enrolment: device keys are the page\'s', ef.sp.equals(H(keys.page.signingPublicKey)) && ef.rp.equals(H(keys.page.receivingPublicKey)));
  ok('enrolment: proof', hm(secret, cat(A('wink/sealed/1 enrol proof'), [0], ch, invId, ef.sp, ef.rp)).equals(ef.proof));
  ok('enrolment: signature by the new key', await verify(ef.sp, A('wink/sealed/1 enrol'), en.subarray(0, signedEnd), ef.sig));
  const lab = await unwrap(X.host, A('wink/sealed/1 label'), cat(ch, kid(ef.sp)), ef.label);
  let end = lab.length; while (end > 0 && lab[end - 1] === 0) end--;
  ok('enrolment: label opens to 64 bytes, the given text then zeros', lab.length === 64 && lab.subarray(0, end).toString('utf8') === pv.enrolment.label);

  const ce = H(pv.certificate.bytes);
  ok('certificate: layout', ce.length === 3 + 16 + 16 + 8 + 3200 + 3373 && ce[0] === 1 && ce[1] === 1 && ce[2] === 1 && ce.subarray(3, 19).equals(ch)
    && ce.subarray(19, 35).equals(kid(ef.sp)) && Number(ce.subarray(35, 43).readBigUInt64BE()) === pv.certificate.issued
    && ce.subarray(43, 43 + 1984).equals(ef.sp) && ce.subarray(43 + 1984, 43 + 3200).equals(ef.rp));
  ok('certificate: signature by the host', await verify(H(keys.host.signingPublicKey), A('wink/sealed/1 certificate'), ce.subarray(0, 43 + 3200), ce.subarray(43 + 3200)));

  const se = H(pv['session proof'].bytes); const ol = se[34]; const origin = se.subarray(35, 35 + ol).toString('latin1');
  const cl = se[35 + ol]; const chal = se.subarray(36 + ol, 36 + ol + cl);
  ok('session proof: layout', se[0] === 1 && se[1] === 1 && se.subarray(2, 18).equals(ch) && se.subarray(18, 34).equals(H(keys.phone.kid))
    && origin === pv['session proof'].origin && cl >= 16 && chal.toString('hex') === pv['session proof'].challenge && se.length === 36 + ol + cl + 3373);
  ok('session proof: signature', await verify(H(keys.phone.signingPublicKey), A('wink/sealed/1 session'), se.subarray(0, 36 + ol + cl), se.subarray(36 + ol + cl)));

  const cr = H(pv['channel request'].bytes);
  ok('channel request: layout and signature', cr.length === 2 + 3200 + 3373 && cr[0] === 1 && cr[1] === 1 && cr.subarray(2, 1986).equals(H(keys.host.signingPublicKey))
    && await verify(cr.subarray(2, 1986), A('wink/sealed/1 channel'), cr.subarray(0, 3202), cr.subarray(3202)));

  // 4. Signatures alone (OpenSSL's Ed25519 refuses S ≥ L, as suite 1 asks).
  const prim = read('primitives');
  for (const s of prim.signatures) {
    const pk = H(s.signingPublicKey ?? keys[s.signer].signingPublicKey);
    ok(`signature ${s.name}`, (await verify(pk, s.labelHex ? H(s.label) : A(s.label), H(s.data), H(s.signature))) === s.valid);
  }
  for (const h of prim.hpkeRefusals) {
    let opened = false;
    try { opened = (await unwrap(X[h.recipient], H(h.info), H(h.aad), cat(H(h.enc), H(h.ct)))).equals(H(h.plaintext)); } catch { opened = false; }
    ok(`HPKE «${h.name}»`, opened === h.valid);
  }
  for (const k of prim.sealRefusals) ok(`seal to «${k.name}»: the key is refused`, receivingProblem(H(k.receivingPublicKey)) !== null);
  for (const k of Object.values(keys)) {
    ok(`${k.name}: its keys pass the checks of a public key`, signingProblem(H(k.signingPublicKey)) === null && receivingProblem(H(k.receivingPublicKey)) === null);
  }
  // The keys in every channel request and enrolment vector, refused exactly where the vector says bad_key.
  for (const v of read('refusals').vectors.filter((x) => x.request === 'POST /v2/channels' || x.request === 'POST /devices')) {
    const b = H(v.body); const at = v.request === 'POST /v2/channels' ? 2 : 50;
    if (b.length < at + 3200 || b[0] !== 1 || b[1] !== 1) continue;
    const bad = signingProblem(b.subarray(at, at + 1984)) !== null || receivingProblem(b.subarray(at + 1984, at + 3200)) !== null;
    ok(`keys of «${v.request}: ${v.name}»: ${v.expect.error === 'bad_key' ? 'refused' : 'pass'}`, bad === (v.expect.error === 'bad_key'));
  }

  // 5. Wink Cloud's checks of the size, the format, the suite and the layout, on every POST /envelopes vector: the same
  //    answer, or none when Wink Cloud answers from a later check.
  const LAYOUT = new Set(['malformed', 'unsupported_format', 'unsupported_suite', 'too_large']);
  for (const v of read('refusals').vectors.filter((x) => x.request === 'POST /envelopes' && x.session)) {
    const b = cat(H(v.body), Buffer.alloc(v.zeros ?? 0));
    const want = LAYOUT.has(v.expect.error) ? v.expect.error : null;
    ok(`cloud layout «${v.name}»: ${want ?? 'passes the checks of its layout'}`, layout(b) === want);
  }

  // 6. The readers' rules (docs/SEALED-FORMAT.md#opening), in their order.
  const rd = read('readers');
  for (const v of rd.vectors) {
    const st = { ...rd.state, ...(v.state ?? {}) };
    const r = rd.readers[v.reader];
    const got = await openAs({ name: v.reader, role: r.role, senders: r.senders, ...st }, H(v.envelope), v.expect);
    const want = v.expect.open ? `open ${v.expect.open}` : v.expect.hold ? `hold ${v.expect.hold}` : v.expect.drop;
    ok(`reader ${v.reader} «${v.name}»: ${want}`, got === want);
  }
  async function openAs(rdr, b, want = {}) {
    const l = layout(b);
    if (l === 'unsupported_suite') return 'unknown_suite';
    if (l) return 'malformed';
    const e = parse(b);
    if (!e.channel.equals(H(rd.channel))) return 'wrong_channel';
    const sender = rdr.senders.find((n) => H(keys[n].kid).equals(e.from));
    if (!sender) return 'unknown_sender';
    if (!(await verify(H(keys[sender].signingPublicKey), A('wink/sealed/1 envelope'), b.subarray(0, e.headerLen + e.L), e.sig))) return 'bad_signature';
    const time = idTime(e.id); // the readers' window: 8 days 10 minutes behind, 24 hours 10 minutes ahead
    if (time < rdr.now - (8 * 86400 + 600) * 1000 || (rdr.latestForgotten != null && time <= rdr.latestForgotten)) return 'stale';
    if (time > rdr.now + (86400 + 600) * 1000) return 'hold future';
    if (rdr.seen.includes(e.id)) return 'seen';
    const i = e.to.findIndex((x) => x.equals(H(keys[rdr.name].kid)));
    if (i < 0) return 'not_addressed';
    if ((rdr.role === 'host') !== (e.kind === 1)) return 'wrong_kind';
    let padded;
    try {
      const cek = await unwrap(X[rdr.name], A('wink/sealed/1 cek'), cat(e.channel, e.idRaw, e.to[i]), e.keys[i]);
      padded = gcmOpen(cek, Buffer.alloc(12), e.header, e.body);
    } catch { return 'cannot_open'; }
    const len = padded.readUInt32BE(0);
    if (4 + len > padded.length || padded.length !== Math.max(256, Math.ceil((4 + len) / 256) * 256)
      || !padded.subarray(4 + len).every((x) => x === 0)) return 'bad_padding';
    let d;
    try { d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(padded.subarray(4, 4 + len))); } catch { return 'bad_document'; }
    const about = e.aboutRaw.toString('latin1');
    if (e.kind === 1) {
      const fs = (d.attachments ?? []).map((a) => a.file);
      if (d.id !== e.id || fs.length !== e.files.length || !fs.every((x, j) => x && H(x.id).equals(e.files[j].id) && x.size === e.files[j].size)) return 'disagrees';
      // The header's about is what a correction or a cancellation refers to, a message's thread, or zero.
      const follows = { correction: d.refersTo, cancellation: d.refersTo, message: d.thread }[d.kind];
      const want = d.kind in { correction: 1, cancellation: 1, message: 1 } ? follows : null;
      if ((e.aboutRaw.every((x) => x === 0) ? null : about) !== want) return 'disagrees';
    }
    // A bundle carries one or more whole entries, ids in the id form and each after the one before.
    const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
    const bundled = obj(d) && Object.prototype.hasOwnProperty.call(d, 'entries');
    const inOrder = (list) => Array.isArray(list) && list.length >= 1 && list.every((x, j) => obj(x) && typeof x.id === 'string'
      && ID.test(x.id) && (j === 0 || x.id > list[j - 1].id));
    if (e.kind === 2 && (d.id !== about || RSTATE[d.state] !== e.state)) return 'disagrees';
    if (e.kind === 3 && (bundled ? Object.prototype.hasOwnProperty.call(d, 'receipt') || !inOrder(d.entries) || d.entries[0].id !== e.id
      : d.id !== e.id)) return 'disagrees';
    // Every step entry, alone or bundled, names in `about` (the id form) what it implies `working` for.
    if (e.kind === 3 && (bundled ? d.entries : [d]).some((x) => obj(x) && x.kind === 'step' && !(typeof x.about === 'string' && ID.test(x.about)))) return 'disagrees';
    if (e.kind === 4 && (typeof d.at !== 'string' || Number.isNaN(Date.parse(d.at)) || typeof d.attended !== 'boolean'
      || !obj(d.handles) || !['captures', 'recordings', 'voice'].every((k) => typeof d.handles[k] === 'boolean'))) return 'disagrees';
    if (bundled && want.entries !== undefined && d.entries.map((x) => x.id).join() !== want.entries.join()) return 'entries differ';
    if (e.kind === 4 && rdr.presenceAt && !(Date.parse(d.at) > Math.min(Date.parse(rdr.presenceAt), rdr.now + 600 * 1000))) return 'older_presence';
    if (e.kind === 4 && want.presenceAt !== undefined) {
      const kept = new Date(Math.min(Date.parse(d.at), rdr.now + 600 * 1000)).toISOString().replace('.000Z', 'Z');
      if (kept !== want.presenceAt) return `presence kept as ${kept}`;
    }
    return `open ${['', 'instruction', 'receipt', 'entry', 'presence'][e.kind]}`;
  }

  // 7. What a device checks of an invitation, in order.
  for (const v of rd.invitations) {
    const want = v.expect.open ? 'open' : v.expect.drop;
    ok(`invitation «${v.name}»: ${want}`, (await readInvitation(v)) === want);
  }
  async function readInvitation(v) {
    const r = v.reference;
    if (!/^WINK1-[A-Z2-7]{77}$/.test(r)) return 'bad_reference';
    let bits = 0, val = 0n; const rb = [];
    for (const c of r.slice(6)) { val = (val << 5n) | BigInt(B32.indexOf(c)); bits += 5; if (bits >= 8) { rb.push(Number((val >> BigInt(bits - 8)) & 255n)); bits -= 8; } }
    const ref = Buffer.from(rb); const sec = ref.subarray(32);
    const b = H(v.invitation);
    if (b.length !== 6649) return 'malformed';
    if (b[0] !== 1) return 'malformed';
    if (b[1] !== 1) return 'unknown_suite';
    if (b[2] !== 1 || b[3] !== 1) return 'malformed';
    if (!b.subarray(4, 20).equals(ref.subarray(0, 16))) return 'wrong_channel';
    const hs = b.subarray(76, 2060), hr = b.subarray(2060, 3276);
    if (!kid(hs).equals(ref.subarray(16, 32))) return 'wrong_host';
    if (signingProblem(hs) || receivingProblem(hr)) return 'bad_key';
    if (!(await verify(hs, A('wink/sealed/1 invitation'), b.subarray(0, 3276), b.subarray(3276)))) return 'bad_signature';
    const id = sha256(cat(A('wink/sealed/1 invitation id'), [0], sec)).subarray(0, 16);
    const tg = hm(sec, A('wink/sealed/1 cloud tag')).subarray(0, 16);
    if (!b.subarray(20, 36).equals(id) || !b.subarray(44, 76).equals(sha256(tg))) return 'wrong_secret';
    if (v.now >= Number(b.subarray(36, 44).readBigUInt64BE())) return 'expired';
    return 'open';
  }

  // 8. A task's light: its state is the highest said of it, a step being `working`, and of two finals the later; green
  //    while working, yellow while only received, no light before or after.
  for (const v of rd.lights) {
    const said = v.held.filter((x) => x.about === v.task).map((x) => (x.step !== undefined ? 'working' : x.receipt));
    const finals = said.filter((x) => x === 'done' || x === 'failed');
    const light = !said.length ? 'pending' : finals.length ? 'finished' : said.includes('working') ? 'green' : 'yellow';
    ok(`light «${v.name}»: ${v.expect}`, light === v.expect);
  }

  // 9. A conversation as a device draws it: every entry and every receipt's answer no entry gives, sorted by (second,
  //    entries before answers, id); then a step whose text and `at` are the last drawn step's, with nothing drawn since
  //    and about an instruction not yet in that run, is folded into it.
  for (const v of rd.conversations) {
    const given = new Set(v.entries.filter((e) => ['reply', 'reason'].includes(e.kind)).map((e) => e.about));
    const rows = [
      ...v.entries.map((e) => ({ t: Date.parse(e.at), o: 0, k: e.id, e })),
      ...v.receipts.filter((r) => ((r.state === 'done' && 'reply' in r) || (r.state === 'failed' && 'reason' in r)) && !given.has(r.id))
        .map((r) => ({ t: Date.parse(r.at), o: 1, k: r.id, a: `answer:${r.id}` })),
    ].sort((x, y) => x.t - y.t || x.o - y.o || (x.k < y.k ? -1 : x.k > y.k ? 1 : 0));
    const drawn = [];
    let text = null, seen = [];
    for (const x of rows) {
      if (x.e && x.e.kind === 'step' && `${x.e.at} ${x.e.text}` === text && !seen.includes(x.e.about)) { seen.push(x.e.about); continue; }
      [text, seen] = x.e && x.e.kind === 'step' ? [`${x.e.at} ${x.e.text}`, [x.e.about]] : [null, []];
      drawn.push(x.a ?? x.e.id);
    }
    ok(`conversation «${v.name}»`, JSON.stringify(drawn) === JSON.stringify(v.drawn));
  }

  // 10. What the host checks of an enrolment, in order, from the enrolment's table.
  for (const v of rd.enrolments) {
    const st = { ...rd.hostState, ...(v.state ?? {}) };
    const want = v.expect.open ? 'open' : v.expect.drop;
    ok(`host enrolment «${v.name}»: ${want}`, (await hostEnrolment(st, H(v.enrolment))) === want);
  }
  async function hostEnrolment(st, b) {
    if (b.length < 2 || b[0] !== 1) return 'malformed';
    if (b[1] !== 1) return 'unknown_suite';
    if (b.length !== 3282 + 1200 + 3373) return 'malformed';
    const n = 1200, at = 3282;
    if (!b.subarray(2, 18).equals(H(rd.channel))) return 'wrong_channel';
    const inv = st.invitations.find((x) => H(x.id).equals(b.subarray(18, 34)));
    if (!inv) return 'unknown_invitation';
    if (st.now >= inv.expires) return 'expired';
    if (!inv.secret) return 'used';
    const sp = b.subarray(50, 2034), rp = b.subarray(2034, 3250);
    if (!hm(H(inv.secret), cat(A('wink/sealed/1 enrol proof'), [0], b.subarray(2, 34), sp, rp)).equals(b.subarray(3250, 3282))) return 'bad_proof';
    if (signingProblem(sp) || receivingProblem(rp)) return 'bad_key';
    if (!(await verify(sp, A('wink/sealed/1 enrol'), b.subarray(0, at + n), b.subarray(at + n)))) return 'bad_signature';
    let lab; // the label opens; without its zeros at the end, it is UTF-8 with no zero inside
    try {
      lab = await unwrap(X.host, A('wink/sealed/1 label'), cat(b.subarray(2, 18), kid(sp)), b.subarray(at, at + n));
    } catch { return 'bad_label'; }
    let end = lab.length; while (end > 0 && lab[end - 1] === 0) end--;
    const text = lab.subarray(0, end);
    if (lab.length !== 64 || text.includes(0)) return 'bad_label';
    try { new TextDecoder('utf-8', { fatal: true }).decode(text); } catch { return 'bad_label'; }
    return 'open';
  }

  // 11. The origin a party signs: the table of configured addresses, and the origin of every session proof Wink Cloud
  //     judges.
  for (const o of read('pairing').origins) {
    ok(`origin «${o.name}», a release build: ${o.origin ?? 'refused'}`, originOf(o.address) === o.origin);
    ok(`origin «${o.name}», a development build: ${o.development ?? 'refused'}`, originOf(o.address, true) === o.development);
  }
  const rfs = read('refusals');
  for (const v of rfs.vectors.filter((x) => x.request === 'POST /session')) {
    const served = { ...rfs.state, ...(v.state ?? {}) }.origins;
    if (['rate_limited', 'malformed', 'unsupported_format', 'unsupported_suite', 'wrong_channel'].includes(v.expect.error)) continue;
    const se = cat(H(v.body), Buffer.alloc(v.zeros ?? 0)); const o = se.subarray(35, 35 + se[34]).toString('latin1');
    ok(`session «${v.name}»: its origin ${v.expect.error === 'wrong_origin' ? 'is not' : 'is'} one Wink Cloud serves, byte for byte`,
      served.every((x) => originOf(x, true) === x) && served.includes(o) === (v.expect.error !== 'wrong_origin'));
  }

  // 12. A file of suite 1 values made elsewhere, through the same code, when given.
  if (other) {
    const B = JSON.parse(readFileSync(other, 'utf8'));
    const bx = await xwing(H(B.inputs.host_kem_seed));
    ok('other: host X-Wing public key from its seed', bx.pk.equals(H(B.derived.host_kem_pk)));
    const mk = await subtle.importKey('raw-seed', H(B.inputs.host_mldsa_seed), { name: 'ML-DSA-65' }, true, ['sign']);
    const mpk = Buffer.from(await subtle.exportKey('raw-public', await subtle.getPublicKey(mk, ['verify'])));
    const epk = Buffer.from(crypto.createPublicKey(key(DER.ed25519sk, H(B.inputs.host_ed25519_seed), 'pkcs8')).export({ format: 'jwk' }).x, 'base64url');
    ok('other: host signing public key from its seeds', cat(mpk, epk).equals(H(B.derived.host_sig_pk)));
    for (const [name, x] of Object.entries({ derandomized: B.derandomized_example, ...B.per_implementation })) {
      const pt = await unwrap(bx, H(B.inputs.hpke_info), H(B.inputs.hpke_aad), cat(H(x.enc), H(x.ct)));
      ok(`other ${name}: HPKE opens`, pt.equals(H(B.inputs.hpke_pt)));
      ok(`other ${name}: composite signature verifies`, await verify(H(B.derived.host_sig_pk), H(B.inputs.sig_ctx), H(B.inputs.sig_msg), H(x.sig)));
    }
  }
  return { pass, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url));
  const [dir = resolve(here, '../../docs/vectors/sealed-1'), other] = process.argv.slice(2);
  const { pass, failures } = await independentCheck(resolve(dir), other && resolve(other));
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(`${pass} of ${pass + failures.length} independent checks passed`);
  process.exit(failures.length ? 1 : 0);
}
