// The vectors' values through implementations other than this tool's own (noble):
//   - Node's own cryptography (OpenSSL): ML-DSA-65 and ML-KEM-768 from their seeds, Ed25519, X25519, SHAKE256,
//     SHA3-256, SHA-512, HMAC, AES-256-GCM. X-Wing's combiner, the composite signature's message and HPKE's key
//     schedule are put together here over them.
//   - hpke-js (@hpke/core with @hpke/hybridkem-x-wing, its own ML-KEM): HPKE with X-Wing, sealed again with the same
//     randomness and opened.

import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CipherSuite, HkdfSha256, Aes256Gcm } from '@hpke/core';
import { XWing } from '@hpke/hybridkem-x-wing';

const subtle = globalThis.crypto.subtle;
const unhex = (s) => Buffer.from(s, 'hex');
const ascii = (s) => Buffer.from(s, 'latin1');
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

const PKCS8 = { ed25519: '302e020100300506032b657004220420', x25519: '302e020100300506032b656e04220420' };
const SPKI = { ed25519: '302a300506032b6570032100', x25519: '302a300506032b656e032100' };
const priv = (alg, seed) => crypto.createPrivateKey({ key: Buffer.concat([unhex(PKCS8[alg]), seed]), format: 'der', type: 'pkcs8' });
const pub = (alg, raw) => crypto.createPublicKey({ key: Buffer.concat([unhex(SPKI[alg]), raw]), format: 'der', type: 'spki' });
const rawPublic = (key) => Buffer.from(crypto.createPublicKey(key).export({ format: 'jwk' }).x, 'base64url');

async function mldsaPublic(seed) {
  const k = await subtle.importKey('raw-seed', seed, { name: 'ML-DSA-65' }, true, ['sign']);
  return Buffer.from(await subtle.exportKey('raw-public', await subtle.getPublicKey(k, ['verify'])));
}
async function mlkemFromSeed(dz) {
  const k = await subtle.importKey('raw-seed', dz, { name: 'ML-KEM-768' }, true, ['decapsulateBits']);
  return { key: k, public: Buffer.from(await subtle.exportKey('raw-public', await subtle.getPublicKey(k, ['encapsulateBits']))) };
}

// X-Wing with OpenSSL's halves: the seed expanded by SHAKE256 to 96 bytes (ML-KEM's d || z, then X25519's secret).
async function xwingOpenSSL(seed) {
  const x = crypto.createHash('shake256', { outputLength: 96 }).update(seed).digest();
  const kem = await mlkemFromSeed(x.subarray(0, 64));
  const xsk = priv('x25519', x.subarray(64, 96));
  const xpk = rawPublic(xsk);
  return {
    publicKey: Buffer.concat([kem.public, xpk]),
    async decapsulate(ct) {
      const ssM = Buffer.from(await subtle.decapsulateBits({ name: 'ML-KEM-768' }, kem.key, ct.subarray(0, 1088)));
      const ctX = ct.subarray(1088);
      const ssX = crypto.diffieHellman({ privateKey: xsk, publicKey: pub('x25519', ctX) });
      return crypto.createHash('sha3-256').update(Buffer.concat([ssM, ssX, ctX, xpk, Buffer.from([0x5c, 0x2e, 0x2f, 0x2f, 0x5e, 0x5c])])).digest();
    },
  };
}

const SUITE_ID = Buffer.from('48504b45647a00010002', 'hex'); // "HPKE" || 0x647a || 0x0001 || 0x0002
const hmac = (k, m) => crypto.createHmac('sha256', k.length ? k : Buffer.alloc(0)).update(m).digest();
const lExtract = (salt, label, ikm) => hmac(salt, Buffer.concat([ascii('HPKE-v1'), SUITE_ID, ascii(label), ikm]));
function lExpand(prk, label, info, L) {
  const full = Buffer.concat([Buffer.from([L >> 8, L & 255]), ascii('HPKE-v1'), SUITE_ID, ascii(label), info]);
  let t = Buffer.alloc(0), out = Buffer.alloc(0);
  for (let i = 1; out.length < L; i++) { t = hmac(prk, Buffer.concat([t, full, Buffer.from([i])])); out = Buffer.concat([out, t]); }
  return out.subarray(0, L);
}
function openSSLKeySchedule(ss, info) {
  const e = Buffer.alloc(0);
  const ctx = Buffer.concat([Buffer.from([0]), lExtract(e, 'psk_id_hash', e), lExtract(e, 'info_hash', info)]);
  const secret = lExtract(ss, 'secret', e);
  return { key: lExpand(secret, 'key', ctx, 32), nonce: lExpand(secret, 'base_nonce', ctx, 12) };
}
function gcmOpen(key, nonce, aad, ct) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  d.setAAD(aad); d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
}

const COMPOSITE_LABEL = ascii('COMPSIG-MLDSA65-Ed25519-SHA512');
// OpenSSL alone, with no check of its own on the Ed25519 key.
export async function verifyOpenSSL(signingPublicKey, label, data, sig) {
  const ctx = typeof label === 'string' ? ascii(label) : Buffer.from(label);
  if (ctx.length > 255) return false;
  try { return await verifyOpenSSLRaw(signingPublicKey, ctx, data, sig); } catch { return false; }
}
async function verifyOpenSSLRaw(signingPublicKey, ctx, data, sig) {
  const m = Buffer.concat([ascii('CompositeAlgorithmSignatures2025'), COMPOSITE_LABEL, Buffer.from([ctx.length]), ctx,
    crypto.createHash('sha512').update(data).digest()]);
  const mk = await subtle.importKey('raw-public', signingPublicKey.subarray(0, 1952), { name: 'ML-DSA-65' }, false, ['verify']);
  const a = await subtle.verify({ name: 'ML-DSA-65', context: COMPOSITE_LABEL }, mk, sig.subarray(0, 3309), m);
  const b = crypto.verify(null, m, pub('ed25519', signingPublicKey.subarray(1952)), sig.subarray(3309));
  return a && b;
}

const hpkeSuite = new CipherSuite({ kem: new XWing(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });

export async function crossCheck(dir) {
  const read = (n) => JSON.parse(readFileSync(join(dir, `${n}.json`), 'utf8'));
  const out = [];
  const expect = (what, ok) => out.push({ what: `cross-check: ${what}`, ok: !!ok });

  // The drafts' known answers, through OpenSSL.
  const kats = JSON.parse(readFileSync(new URL('./kats.json', import.meta.url), 'utf8'));
  for (const [i, k] of kats.xwing.entries()) {
    const x = await xwingOpenSSL(unhex(k.seed));
    expect(`X-Wing KAT ${i}: public key and decapsulation (OpenSSL)`, same(x.publicKey, unhex(k.pk)) && same(await x.decapsulate(unhex(k.ct)), unhex(k.ss)));
  }
  for (const t of kats.composite.tests) {
    const sk = unhex(t.sk);
    const pk = Buffer.concat([await mldsaPublic(sk.subarray(0, 32)), rawPublic(priv('ed25519', sk.subarray(32)))]);
    expect(`composite KAT ${t.tcId}: public key (OpenSSL)`, same(pk, unhex(t.pk)));
    expect(`composite KAT ${t.tcId}: s and sWithContext verify (OpenSSL)`,
      (await verifyOpenSSL(pk, Buffer.alloc(0), unhex(kats.composite.m), unhex(t.s)))
      && (await verifyOpenSSL(pk, unhex(kats.composite.ctx), unhex(kats.composite.m), unhex(t.sWithContext))));
  }

  const keys = read('keys');
  const P = {};
  for (const k of keys.vectors) {
    const signing = unhex(k.signingPublicKey);
    expect(`${k.name}: ML-DSA-65 public key from its seed (OpenSSL)`, same(await mldsaPublic(unhex(k.mldsaSeed)), signing.subarray(0, 1952)));
    expect(`${k.name}: Ed25519 public key from its seed (OpenSSL)`, same(rawPublic(priv('ed25519', unhex(k.ed25519Seed))), signing.subarray(1952)));
    expect(`${k.name}: key id`, same(crypto.createHash('sha256').update(signing).digest().subarray(0, 16), unhex(k.kid)));
    const x = await xwingOpenSSL(unhex(k.xwingSeed));
    expect(`${k.name}: X-Wing public key from its seed (OpenSSL)`, same(x.publicKey, unhex(k.receivingPublicKey)));
    const hp = await hpkeSuite.kem.generateKeyPairDerand(new Uint8Array(unhex(k.xwingSeed)));
    expect(`${k.name}: X-Wing public key from its seed (hpke-js)`, same(new Uint8Array(await hpkeSuite.kem.serializePublicKey(hp.publicKey)), unhex(k.receivingPublicKey)));
    P[k.name] = { signing, x, hp, receiving: unhex(k.receivingPublicKey) };
  }

  const wrap = async (what, r, info, aad, pt, eseed, enc, ct) => {
    const ss = await P[r].x.decapsulate(enc);
    const ks = openSSLKeySchedule(ss, info);
    expect(`${what}: opened with OpenSSL`, same(gcmOpen(ks.key, ks.nonce, aad, ct), pt));
    const sender = await hpkeSuite.createSenderContext({ recipientPublicKey: await hpkeSuite.kem.deserializePublicKey(P[r].receiving), info, ekm: new Uint8Array(eseed) });
    const ct2 = Buffer.from(await sender.seal(new Uint8Array(pt), new Uint8Array(aad)));
    expect(`${what}: sealed again by hpke-js, same bytes`, same(Buffer.from(sender.enc), enc) && same(ct2, ct));
    const recipient = await hpkeSuite.createRecipientContext({ recipientKey: P[r].hp.privateKey, enc, info });
    expect(`${what}: opened by hpke-js`, same(Buffer.from(await recipient.open(new Uint8Array(ct), new Uint8Array(aad))), pt));
  };

  for (const h of read('primitives').hpke) {
    await wrap(`HPKE «${h.name}»`, h.recipient, unhex(h.info), unhex(h.aad), unhex(h.plaintext), unhex(h.eseed), unhex(h.enc), unhex(h.ct));
    const ss = await P[h.recipient].x.decapsulate(unhex(h.enc));
    const ks = openSSLKeySchedule(ss, unhex(h.info));
    expect(`HPKE «${h.name}»: shared secret, key and nonce`, same(ss, unhex(h.sharedSecret)) && same(ks.key, unhex(h.key)) && same(ks.nonce, unhex(h.baseNonce)));
  }
  for (const s of read('primitives').signatures) {
    const pk = s.signingPublicKey ? unhex(s.signingPublicKey) : P[s.signer].signing;
    expect(`signature «${s.name}» (OpenSSL)`, (await verifyOpenSSL(pk, s.labelHex ? unhex(s.label) : s.label, unhex(s.data), unhex(s.signature))) === s.valid);
  }
  // A low-order ct_X: OpenSSL's X25519 and hpke-js each refuse it by themselves; the one with an ordinary
  // ct_X opens in both.
  for (const h of read('primitives').hpkeRefusals) {
    let a = false, b = false;
    try {
      const ss = await P[h.recipient].x.decapsulate(unhex(h.enc));
      const ks = openSSLKeySchedule(ss, unhex(h.info));
      a = same(gcmOpen(ks.key, ks.nonce, unhex(h.aad), unhex(h.ct)), unhex(h.plaintext));
    } catch { a = false; }
    try {
      const r = await hpkeSuite.createRecipientContext({ recipientKey: P[h.recipient].hp.privateKey, enc: unhex(h.enc), info: unhex(h.info) });
      b = same(Buffer.from(await r.open(new Uint8Array(unhex(h.ct)), new Uint8Array(unhex(h.aad)))), unhex(h.plaintext));
    } catch { b = false; }
    expect(`HPKE «${h.name}»: ${h.valid ? 'opens' : 'refused'} (OpenSSL, hpke-js)`, a === h.valid && b === h.valid);
  }
  for (const k of read('primitives').sealRefusals) {
    let sealed = true;
    try {
      const pk = await hpkeSuite.kem.deserializePublicKey(new Uint8Array(unhex(k.receivingPublicKey)));
      await hpkeSuite.createSenderContext({ recipientPublicKey: pk, info: new Uint8Array(0) });
    } catch { sealed = false; }
    expect(`seal to «${k.name}»: refused (hpke-js)`, !sealed);
  }

  const channel = unhex(read('envelopes').channel);
  for (const v of read('envelopes').vectors) {
    const env = unhex(v.envelope);
    const sig = env.subarray(env.length - 3373);
    expect(`«${v.name}»: signature (OpenSSL)`, await verifyOpenSSL(P[v.sender].signing, 'wink/sealed/1 envelope', env.subarray(0, env.length - 3373), sig));
    for (const r of v.recipients) {
      const aad = Buffer.concat([channel, ascii(v.id), unhex(r.kid)]);
      await wrap(`«${v.name}» for ${r.name}`, r.name, ascii('wink/sealed/1 cek'), aad, unhex(v.cek), unhex(r.eseed), unhex(r.enc), unhex(r.wrapped));
    }
    const padded = gcmOpen(unhex(v.cek), Buffer.alloc(12), unhex(v.header), unhex(v.body));
    const n = padded.readUInt32BE(0);
    expect(`«${v.name}»: body opened with OpenSSL`, same(padded, unhex(v.padded)) && padded.subarray(4, 4 + n).toString('utf8') === v.document);
  }

  for (const f of read('files').vectors) {
    const plain = Buffer.from(Uint8Array.from({ length: f.plaintextSize }, (_, i) => i % 251));
    let ok = true;
    for (const c of f.chunks) {
      const p = plain.subarray(c.index * (1 << 20), Math.min((c.index + 1) * (1 << 20), plain.length));
      const e = crypto.createCipheriv('aes-256-gcm', unhex(f.key), unhex(c.nonce));
      const ct = Buffer.concat([e.update(p), e.final(), e.getAuthTag()]);
      ok &&= ct.length === c.size && same(ct.subarray(0, 32), unhex(c.head)) && same(ct.subarray(Math.max(0, ct.length - 32)), unhex(c.tail));
    }
    expect(`file «${f.name}»: chunks sealed with OpenSSL`, ok);
  }

  for (const v of read('pairing').vectors) {
    const b = unhex(v.bytes);
    const label = { 'channel request': 'channel', invitation: 'invitation', enrolment: 'enrol', certificate: 'certificate', 'session proof': 'session' }[v.name];
    expect(`${v.name}: signature (OpenSSL)`, await verifyOpenSSL(P[v.signer].signing, `wink/sealed/1 ${label}`, b.subarray(0, b.length - 3373), b.subarray(b.length - 3373)));
  }
  const enr = read('pairing').vectors.find((v) => v.name === 'enrolment');
  if (enr) {
    const b = unhex(enr.bytes);
    const at = 2 + 16 + 16 + 16 + 1984 + 1216 + 32;
    const sealedLabel = b.subarray(at, at + 1200);
    const devKid = crypto.createHash('sha256').update(b.subarray(50, 50 + 1984)).digest().subarray(0, 16);
    await wrap('enrolment\'s label', 'host', ascii('wink/sealed/1 label'), Buffer.concat([channel, devKid]),
      unhex(enr.labelPadded), unhex(enr.labelEseed), sealedLabel.subarray(0, 1120), sealedLabel.subarray(1120));
  }
  return out;
}
